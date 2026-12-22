/**
 * AmiiboLink read-write "direct push" store.
 *
 * This is a second, independent BLE channel (device app: AmiiboLink, advertises "amiibolink").
 * It replaces only the device's current AmiiboLink read-write slot (`/amiibolink/99.bin`).
 * Fixed-card files (`/Fixed/*.bin`), `_temp_spin.bin` and bindings are never read or modified here.
 */
import { reactive } from 'vue';
import type { Amiibo, DirectDumpSource } from '../types';
import type { AmiibolinkDeviceInfo } from '../services/ble/amiibolink';
import {
  AmiibolinkBleClient,
  DemoAmiibolinkClient,
  type DirectLinkClient,
  type DirectLinkKind,
} from '../services/ble/amiibolinkClient';
import { SerialMutex } from '../services/ble/mutex';
import { getWebBluetoothUnsupportedReason, isAmiibolinkDeviceName, requestSmartDevice } from '../services/ble/webBluetoothAdapter';
import { generateAmiiboDump } from '../services/amiibo/keyGenerator';
import { hexToUint32, parseAmiiboKey } from '../services/amiibo/normalize';
import {
  getCachedDumpMeta,
  loadCachedDump,
  removeCachedDump,
  saveCachedDump,
  type CachedDumpMeta,
} from '../services/amiibo/dumpCache';
import { getZhName } from '../services/rewards';
import { connectRealWithDevice, deviceState, disconnectDevice } from './device';
import { getKeyMaterial, keyRetailState } from './keyRetail';
import { pushToast } from './toasts';

export type DirectStatus = 'disconnected' | 'connecting' | 'connected';

export interface DirectPushRecord {
  key: string;
  zhName: string;
  name: string;
  uid: string;
  size: number;
  freshUid: boolean;
  demo: boolean;
  at: number;
}

export interface DirectPushOptions {
  /** Re-sign a brand-new random UID on this push (requires loaded 160B key). */
  freshUid?: boolean;
  /** Cache source label for newly generated dumps. */
  source?: DirectDumpSource;
}

export interface DirectPushOutcome {
  ok: boolean;
  message: string;
}

export const directState = reactive({
  status: 'disconnected' as DirectStatus,
  kind: null as DirectLinkKind | null,
  info: null as AmiibolinkDeviceInfo | null,
  busy: false,
  busyLabel: '',
  progress: null as { sent: number; total: number } | null,
  lastPushed: null as DirectPushRecord | null,
  /** Bumped whenever a cached dump is added/changed through this store. */
  revision: 0,
});

let client: DirectLinkClient | null = null;
let intentionalDisconnect = false;
const opMutex = new SerialMutex();

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function log(line: string): void {
  console.debug(`[direct] ${line}`);
}

function describeDirectError(err: unknown): string {
  const raw = err instanceof DOMException ? (err.message || err.name) : errorMessage(err);
  if (err instanceof DOMException) {
    if (err.name === 'NotFoundError') return '已取消选择蓝牙设备';
    if (err.name === 'SecurityError') return '浏览器出于安全策略拒绝了蓝牙访问';
    if (err.name === 'NetworkError') return '蓝牙连接失败或设备已断开';
  }
  if (raw.includes('GATT Server is disconnected') || raw.includes('Cannot retrieve services')) {
    return `${raw}；设备可能刚切换应用 / 休眠或离开范围 —— 请在 OLED 上重新进入 AmiiboLink 并保持亮屏后再连接`;
  }
  return raw;
}

function wireClientHooks(target: DirectLinkClient): void {
  target.hooks = {
    onLog: (line) => log(line),
    onDisconnected: (reason) => {
      if (client !== target) return;
      client = null;
      resetDirectState();
      if (!intentionalDisconnect) {
        pushToast('warning', 'AmiiboLink 直刷已断开', `${reason || '连接中断'}；请重新连接。`, 7000);
      }
    },
  };
}

function resetDirectState(): void {
  directState.status = 'disconnected';
  directState.kind = null;
  directState.info = null;
  directState.busy = false;
  directState.busyLabel = '';
  directState.progress = null;
}

/**
 * Whichever channel the user connects wins: if the file-transfer / demo connection is
 * still open, silently drop it first. The device runs a single app at a time, so holding
 * both channels is pointless — but we never block the user from clicking.
 *
 * NOTE: must be called WITHOUT await before requestDevice() so the user gesture survives.
 */
function releaseVfsIfActive(): void {
  if (deviceState.status === 'disconnected') return;
  const kind = deviceState.adapterKind === 'demo' ? 'Demo 设备连接' : '文件传输连接';
  void disconnectDevice();
  pushToast('info', `已自动断开${kind}`, '设备同一时间只运行一个应用：现在切换到 AmiiboLink 直刷。');
}

export async function connectDirect(): Promise<boolean> {
  if (directState.status === 'connected') return true;
  if (directState.status === 'connecting') return false;
  const unsupported = getWebBluetoothUnsupportedReason();
  if (unsupported) {
    pushToast(
      'warning',
      '当前环境无法使用 Web Bluetooth',
      unsupported === 'insecure-context'
        ? 'AmiiboLink 直刷需要 HTTPS 或 localhost 安全上下文，请使用桌面 Chrome / Edge 打开，或切换到 Demo 模式体验。'
        : '当前浏览器不支持 Web Bluetooth，请使用桌面 Chrome / Edge，或切换到 Demo 模式体验。',
      9000,
    );
    return false;
  }
  releaseVfsIfActive();

  // Smart picker: accepts both "Pixl.js" (file-transfer app) and "amiibolink".
  // Must be the first await — requestDevice runs inside the click gesture.
  let device: BluetoothDevice;
  try {
    device = await requestSmartDevice();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      pushToast('info', '已取消选择蓝牙设备');
    } else {
      pushToast('error', 'AmiiboLink 连接失败', describeDirectError(err), 9500);
    }
    return false;
  }

  if (!isAmiibolinkDeviceName(device.name)) {
    // Device is running the file-transfer app: connect that channel instead of failing.
    pushToast(
      'info',
      '设备当前在「文件传输」应用',
      '已改连文件传输通道；想直刷请把 OLED 切到 AmiiboLink 应用后再点。',
      8000,
    );
    await connectRealWithDevice(device);
    return false;
  }

  return connectDirectWithDevice(device);
}

/** Opens an AmiiboLink direct-push session with an already-selected BluetoothDevice. */
export async function connectDirectWithDevice(device: BluetoothDevice): Promise<boolean> {
  if (directState.status === 'connected') return true;
  if (directState.status === 'connecting') return false;

  directState.status = 'connecting';
  directState.kind = 'ble';
  directState.progress = null;
  const next = new AmiibolinkBleClient();
  wireClientHooks(next);
  client = next;

  try {
    const info = await next.connect(device);
    if (client !== next) return false;
    directState.status = 'connected';
    directState.kind = 'ble';
    directState.info = info;
    const modeLabel = info.mode === 3 ? '读写模式' : info.mode ? `模式 ${info.mode}` : '未知模式';
    pushToast(
      'success',
      'AmiiboLink 直刷已连接',
      `协议 V${info.protocol} · 固件 ${info.firmware} · 当前 ${modeLabel}；直刷时会自动切换到读写模式。`,
      7000,
    );
    return true;
  } catch (err) {
    if (client === next) {
      client = null;
      resetDirectState();
    }
    pushToast('error', 'AmiiboLink 连接失败', describeDirectError(err), 9500);
    return false;
  }
}

export async function connectDirectDemo(): Promise<boolean> {
  if (directState.status === 'connected') return true;
  if (directState.status === 'connecting') return false;
  releaseVfsIfActive();
  directState.status = 'connecting';
  directState.kind = 'demo';
  directState.progress = null;
  const next = new DemoAmiibolinkClient();
  wireClientHooks(next);
  client = next;
  try {
    const info = await next.connect();
    if (client !== next) return false;
    directState.status = 'connected';
    directState.kind = 'demo';
    directState.info = info;
    pushToast('info', 'Demo AmiiboLink 已连接', '模拟 V1 协议 · 读写模式；用于无硬件体验直刷流程。');
    return true;
  } catch (err) {
    if (client === next) {
      client = null;
      resetDirectState();
    }
    pushToast('error', 'Demo AmiiboLink 连接失败', describeDirectError(err));
    return false;
  }
}

export async function disconnectDirect(): Promise<void> {
  const current = client;
  if (!current) {
    resetDirectState();
    return;
  }
  intentionalDisconnect = true;
  try {
    await current.disconnect();
  } catch (err) {
    log(`断开直刷连接时出错：${describeDirectError(err)}`);
  }
  if (client === current) client = null;
  resetDirectState();
  intentionalDisconnect = false;
  pushToast('info', '已断开 AmiiboLink 直刷', '设备仍停在 AmiiboLink 应用；可随时重新连接。');
}

/* ------------------------------ dump cache ------------------------------- */

export async function readCachedDump(key: string): Promise<Uint8Array | null> {
  return loadCachedDump(key);
}

export async function cacheDirectDump(
  key: string,
  bytes: Uint8Array,
  source: DirectDumpSource,
): Promise<boolean> {
  const ok = await saveCachedDump(key, bytes, source);
  if (ok) directState.revision += 1;
  return ok;
}

export async function readCachedDumpMeta(key: string): Promise<CachedDumpMeta | null> {
  return getCachedDumpMeta(key);
}

export async function clearCachedDump(key: string): Promise<void> {
  await removeCachedDump(key);
  directState.revision += 1;
}

/* -------------------------------- direct push ---------------------------- */

function withDirectBusy<T>(label: string, task: () => Promise<T>): Promise<T> {
  directState.busy = true;
  directState.busyLabel = label;
  directState.progress = null;
  return task().finally(() => {
    directState.busy = false;
    directState.busyLabel = '';
    directState.progress = null;
  });
}

/**
 * Pushes the selected card's 540B dump into the device's AmiiboLink read-write slot.
 * Data source order:
 *   1. freshUid && key loaded -> sign a brand-new dump & cache it
 *   2. cached 540B dump from IndexedDB (bind/upload/generate/inventory)
 *   3. key loaded -> sign & cache
 * Never touches Fixed/, _temp_spin.bin, bindings or scan counts.
 */
export async function pushCardDirect(card: Amiibo, options: DirectPushOptions = {}): Promise<DirectPushOutcome> {
  const active = client;
  if (!active || directState.status !== 'connected') {
    const message = '尚未连接 AmiiboLink 直刷';
    pushToast('warning', message, '请先让 Pixl.js 进入 AmiiboLink 应用并连接（或使用 Demo 模拟直刷）。');
    return { ok: false, message };
  }
  if (directState.busy) {
    return { ok: false, message: '正在执行其他直刷操作' };
  }

  return opMutex.run(() =>
    withDirectBusy('正在直刷到 Pixl.js…', async (): Promise<DirectPushOutcome> => {
      const current = client;
      if (!current || directState.status !== 'connected') {
        return { ok: false, message: 'AmiiboLink 连接已断开' };
      }
      try {
        const parsed = parseAmiiboKey(card.key);
        if (!parsed) throw new Error(`非法 amiibo 主键：${card.key}`);

        const keyMaterial = keyRetailState.loaded ? getKeyMaterial() : null;
        const hasKey = Boolean(keyMaterial && keyMaterial.byteLength === 160);
        const signNewDump = async (): Promise<Uint8Array> => {
          const generated = await generateAmiiboDump({
            head: hexToUint32(parsed.head),
            tail: hexToUint32(parsed.tail),
            ...(parsed.variant ? { variant: hexToUint32(parsed.variant) } : {}),
            keyRetail: new Uint8Array(keyMaterial as ArrayBuffer),
          });
          await saveCachedDump(card.key, generated.bytes, options.source ?? 'generated');
          directState.revision += 1;
          return generated.bytes;
        };

        let bytes: Uint8Array | null = null;
        let fresh = false;

        if (options.freshUid) {
          if (!hasKey) {
            const message = '未加载有效 160B key_retail.bin，无法重新签发新 UID';
            pushToast('warning', message, '请先在设置或使用弹窗中导入 / 从设备读取密钥。');
            return { ok: false, message };
          }
          directState.busyLabel = '正在本地签发全新 UID…';
          bytes = await signNewDump();
          fresh = true;
        } else {
          bytes = await loadCachedDump(card.key);
        }

        if (!bytes) {
          if (!hasKey) {
            const message =
              '尚未缓存该卡的 540B .bin，且未加载 key_retail.bin。可在弹窗点「从设备自动认领这张卡」（这张卡已在设备上时），或导入 .bin 备份 / 160B 密钥本地签发。';
            pushToast('warning', '无法直刷：缺少卡数据', message, 9500);
            return { ok: false, message };
          }
          directState.busyLabel = '正在本地签发 540B 新卡…';
          bytes = await signNewDump();
        }

        directState.busyLabel = directState.kind === 'demo' ? '正在 Demo 模拟直刷…' : '正在直刷到 AmiiboLink…';
        await current.writeDump(bytes, (sent, total) => {
          directState.progress = { sent, total };
        });

        const uid = Array.from(bytes.slice(0, 7), (b) => b.toString(16).padStart(2, '0')).join(':');
        const display = getZhName(card);
        directState.lastPushed = {
          key: card.key,
          zhName: display,
          name: card.name,
          uid,
          size: bytes.length,
          freshUid: fresh,
          demo: directState.kind === 'demo',
          at: Date.now(),
        };
        if (card.variant) {
          pushToast('warning', 'V3 卡片直刷提示', '含 variant 的 Amiibo V3 卡片请先实机测试兼容性。', 7000);
        }
        pushToast(
          'success',
          `已直刷 ${display}`,
          `UID ${uid} · ${bytes.length}B · ${directState.kind === 'demo' ? 'Demo 模拟读写槽' : '设备读写槽 /amiibolink/99.bin'}${fresh ? ' · 全新 UID' : ''}；现在把 Switch 贴近 Pixl.js 即可读取。`,
          8500,
        );
        return { ok: true, message: 'ok' };
      } catch (err) {
        const message = describeDirectError(err);
        if (client === current && directState.status === 'connected') {
          pushToast('error', '直刷失败', `${message}。设备上原有内容未主动删除；请检查 OLED 是否仍在 AmiiboLink 应用。`, 9500);
        }
        return { ok: false, message };
      }
    }),
  );
}

/** Only for demo/testing: exposes the latest demo slot contents. */
export function getDemoPushedDump(): Uint8Array | null {
  return client instanceof DemoAmiibolinkClient ? client.lastDump?.slice() ?? null : null;
}
