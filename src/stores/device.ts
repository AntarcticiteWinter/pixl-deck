import { reactive } from 'vue';
import type { Amiibo, BindingRecord, DeviceMode } from '../types';
import type { AdapterKind, DeviceAdapter, DeviceInfo, DriveInfo, RemoteEntry } from '../services/ble/types';
import { SerialMutex } from '../services/ble/mutex';
import { DemoAdapter } from '../services/ble/demoAdapter';
import {
  getWebBluetoothUnsupportedReason,
  requestSmartDevice,
  WebBluetoothAdapter,
} from '../services/ble/webBluetoothAdapter';
import {
  buildFixedBackupZip,
  checkFixedFileExists,
  DeviceLibraryError,
  FileExistsError,
  findEntryCaseInsensitive,
  fixedDirPath,
  fixedFilePath,
  driveRoot,
  isFirmwareBelow,
  listDeviceBinCandidates,
  listFixedFiles,
  pickDrive,
  readFixedFile,
  reconcileFixed,
  scanDeviceInventory,
  tempFilePath,
  uploadFixedBin,
  UploadVerifyError,
  writeTempBin,
  type CheckFixedResult,
  type DeviceBinCandidate,
  type FixedFileInfo,
  type DeviceInventoryEntry,
  type TempWriteResult,
  type UploadFixedResult,
} from '../services/ble/library';
import { describeStatus, VfsCommandError, COMMON_NTAG215_SIZES } from '../services/ble/protocol';
import {
  planBatchWrite,
  runBatchFixedWrite,
  toBatchInput,
  type BatchItemResult,
  type BatchRunResult,
} from '../services/ble/batch';
import { hexToUint32, parseAmiiboKey } from '../services/amiibo/normalize';
import { generateAmiiboDump, type GeneratedAmiiboDump } from '../services/amiibo/keyGenerator';
import { saveCachedDump, dumpMatchesCard } from '../services/amiibo/dumpCache';
import { addBindingRecord, progressState, removeBindingRecord, syncBindingRecords } from './progress';
import { getKeyMaterial, hasKeyMaterial, importKeyRetailBytes, keyRetailState } from './keyRetail';
import { settings } from './settings';
import { pushToast } from './toasts';
import { consumeAutoClaim } from './autoClaim';
import { getKvValue, putKvValue } from '../services/db';
import { downloadBlob, timestampForFile } from '../utils/download';

export const KEY_FILE_NAME = 'key_retail.bin';

/* ------------------------- inventory memoization -------------------------- */

const INVENTORY_SEEN_KEY = 'inventory-seen-v1';
/** `${path}|${size}` -> card key. Skips BLE file re-reads on every connect after the first. */
const inventorySeenFiles = new Map<string, string>();
let inventorySeenLoaded = false;

async function ensureInventorySeenLoaded(): Promise<void> {
  if (inventorySeenLoaded) return;
  inventorySeenLoaded = true;
  const raw = await getKvValue<Record<string, string>>(INVENTORY_SEEN_KEY);
  if (raw) {
    for (const [memoKey, cardKey] of Object.entries(raw)) {
      inventorySeenFiles.set(memoKey, cardKey);
    }
  }
}

function persistInventorySeen(): void {
  void putKvValue(INVENTORY_SEEN_KEY, Object.fromEntries(inventorySeenFiles));
}

export interface KeyFileInfo {
  checked: boolean;
  exists: boolean;
  name: string;
  size: number;
}

export interface GeneratedStamp {
  uid: string;
  bcc0: number;
  bcc1: number;
  at: number;
  cardKey: string;
  mode: 'fixed' | 'temp';
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface FixedPresence {
  exists: boolean;
  checkedAt: number;
  size?: number;
  name?: string;
}

export interface ProgressInfo {
  label: string;
  done: number;
  total: number;
}

export type BinSource =
  | { kind: 'local'; file: File }
  | { kind: 'device'; path: string; name: string; size?: number };

export type BindOutcome =
  | { ok: true; result: UploadFixedResult }
  | { ok: false; reason: 'exists'; message: string }
  | { ok: false; reason: 'error'; message: string };

export type TempOutcome =
  | { ok: true; result: TempWriteResult }
  | { ok: false; reason: 'error'; message: string };

export type GenerateFixedOutcome =
  | { ok: true; result: UploadFixedResult; generated: GeneratedAmiiboDump }
  | { ok: false; reason: 'exists'; message: string }
  | { ok: false; reason: 'error'; message: string };

export type GenerateTempOutcome =
  | { ok: true; result: TempWriteResult; generated: GeneratedAmiiboDump }
  | { ok: false; reason: 'error'; message: string };

export interface DeviceKeyReadResult {
  ok: boolean;
  message: string;
}

export type BatchRunOutcome =
  | { ok: true; result: BatchRunResult }
  | { ok: false; message: string; blocked?: boolean };

/** Reactive progress for the batch-generate-and-write modal. */
export const batchState = reactive({
  running: false,
  done: false,
  total: 0,
  completed: 0,
  written: 0,
  skipped: 0,
  failed: 0,
  remaining: 0,
  currentKey: '',
  currentName: '',
  items: [] as BatchItemResult[],
  stopped: false,
  aborted: false,
  abortMessage: '',
  startedAt: 0,
  finishedAt: 0,
});

let batchCancelRequested = false;

export const deviceState = reactive({
  mode: 'fixed' as DeviceMode,
  status: 'disconnected' as ConnectionStatus,
  adapterKind: null as AdapterKind | null,
  deviceName: '',
  info: null as DeviceInfo | null,
  drives: [] as DriveInfo[],
  drive: null as DriveInfo | null,
  fixedDirExists: false,
  busy: false,
  busyLabel: '',
  progress: null as ProgressInfo | null,
  warning: '',
  logs: [] as string[],
  lastReconcileAt: 0,
  fixedPresence: {} as Record<string, FixedPresence>,
  lastUploadResult: null as (UploadFixedResult & { at: number }) | null,
  lastTempResult: null as (TempWriteResult & { at: number; cardKey: string }) | null,
  backupFiles: [] as FixedFileInfo[],
  /** Root-directory key_retail.bin presence (0x16 listing only — bytes are never read automatically). */
  keyFile: { checked: false, exists: false, name: '', size: 0 } as KeyFileInfo,
  lastGenerated: null as GeneratedStamp | null,
  /** Cards found anywhere on the device after connect (/Fixed, /amiibo/data, /amiibolink, ...). */
  deviceCards: {} as Record<string, DeviceInventoryEntry>,
  inventoryAt: 0,
});

let adapter: DeviceAdapter | null = null;
const opMutex = new SerialMutex();
let intentionalDisconnect = false;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function describeError(err: unknown): string {
  if (err instanceof FileExistsError) return err.message;
  if (err instanceof VfsCommandError) return `${err.message}（${describeStatus(err.status)}）`;
  if (err instanceof DOMException) {
    if (err.name === 'NotFoundError') return '已取消选择设备';
    if (err.name === 'SecurityError') return '浏览器出于安全策略拒绝了蓝牙访问';
    if (err.name === 'NetworkError') return '蓝牙连接失败或设备已断开';
    return err.message || err.name;
  }
  const raw = errorText(err);
  if (raw.includes('VERSION_INFO') && raw.includes('超时')) {
    return `${raw}；请确认 Pixl.js OLED 当前停在「文件传输」应用 —— AmiiboLink 模式下该命令无响应，会一直超时`;
  }
  if (raw.includes('GATT Server is disconnected')) {
    return `${raw}；设备可能已切换应用 / 休眠或离开范围，请在 OLED 上确认仍在目标应用后重试`;
  }
  return raw;
}

function log(line: string): void {
  const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  deviceState.logs.push(`${stamp} ${line}`);
  if (deviceState.logs.length > 80) deviceState.logs.splice(0, deviceState.logs.length - 80);
}

function wireAdapterEvents(target: DeviceAdapter): void {
  target.hooks = {
    onLog: (line) => log(line),
    onDisconnected: (reason) => {
      // Ignore stale callbacks from an adapter we already replaced.
      if (adapter !== target) return;
      adapter = null;
      handleConnectionLost(reason);
    },
  };
}

function handleConnectionLost(reason: string): void {
  const wasIntentional = intentionalDisconnect;
  intentionalDisconnect = false;
  // Make sure any in-flight batch stops starting new cards after a disconnect.
  batchCancelRequested = true;
  const previousLabel = deviceState.busyLabel;
  deviceState.status = 'disconnected';
  deviceState.adapterKind = null;
  deviceState.info = null;
  deviceState.drives = [];
  deviceState.drive = null;
  deviceState.fixedDirExists = false;
  deviceState.busy = false;
  deviceState.busyLabel = '';
  deviceState.progress = null;
  deviceState.fixedPresence = {};
  deviceState.backupFiles = [];
  deviceState.keyFile = { checked: false, exists: false, name: '', size: 0 };
  deviceState.deviceCards = {};
  deviceState.inventoryAt = 0;
  if (wasIntentional) {
    pushToast('info', '已断开 Pixl.js', '指令队列与连接状态已复位。');
  } else {
    pushToast(
      'warning',
      '设备连接已断开',
      `${reason || '连接中断'}${previousLabel ? `（中断时正在：${previousLabel}）` : ''}。指令队列已复位，请重新连接并核对设备文件。`,
      8000,
    );
  }
}

function resetTransportState(): void {
  deviceState.status = 'disconnected';
  deviceState.adapterKind = null;
  deviceState.deviceName = '';
  deviceState.info = null;
  deviceState.drives = [];
  deviceState.drive = null;
  deviceState.fixedDirExists = false;
  deviceState.busy = false;
  deviceState.busyLabel = '';
  deviceState.progress = null;
  deviceState.warning = '';
  deviceState.lastReconcileAt = 0;
  deviceState.fixedPresence = {};
  deviceState.backupFiles = [];
  deviceState.keyFile = { checked: false, exists: false, name: '', size: 0 };
  deviceState.deviceCards = {};
  deviceState.inventoryAt = 0;
}

function requireAdapter(): DeviceAdapter {
  if (!adapter || !adapter.connected) throw new Error('设备未连接');
  return adapter;
}

function requireDrive(): DriveInfo {
  if (!deviceState.drive) throw new Error('尚未选择可用磁盘');
  return deviceState.drive;
}

async function withBusy<T>(label: string, task: () => Promise<T>): Promise<T> {
  deviceState.busy = true;
  deviceState.busyLabel = label;
  deviceState.progress = null;
  try {
    return await task();
  } finally {
    deviceState.busy = false;
    deviceState.busyLabel = '';
    deviceState.progress = null;
  }
}

function assertVariantFirmwareSupport(card: Pick<Amiibo, 'variant'>): void {
  if (!card.variant) return;
  const version = deviceState.info?.version;
  if (version && isFirmwareBelow(version, '2.16.0')) {
    throw new DeviceLibraryError(
      `当前固件 ${version} 低于 2.16.0，不支持带 variant 的 Amiibo V3 卡片，请先升级 Pixl.js 固件后再绑定/写入。`,
    );
  }
}

/**
 * One-shot auto-claim executor: reads `Fixed/<key>.bin` from the freshly connected device
 * and caches it for AmiiboLink direct push. Read-only on the device. Runs inside the
 * connect mutex right after the inventory scan, when a card modal armed the claim.
 */
async function runAutoClaimLocked(a: DeviceAdapter, driveLabel: string, key: string): Promise<void> {
  try {
    const bytes = await withBusy(`正在自动认领 ${key}.bin…`, () => readFixedFile(a, driveLabel, `${key}.bin`));
    if (bytes.length !== 540 || !dumpMatchesCard(bytes, key)) {
      pushToast(
        'warning',
        '自动认领未完成',
        `设备内 ${key}.bin（${bytes.length}B）不是这张卡的有效 540B 数据，已跳过。`,
        9000,
      );
      return;
    }
    const ok = await saveCachedDump(key, bytes, 'device');
    if (ok) {
      pushToast(
        'success',
        '已自动认领该卡',
        `${key} 的 540B 数据已缓存（同一 UID）。把 OLED 切到 AmiiboLink 应用后，点「立即直刷」即可（蓝牙会自动切换通道）。`,
        10000,
      );
    } else {
      pushToast('error', '自动认领失败', '已读取设备数据但写入浏览器缓存失败，请检查存储权限或剩余空间。', 9000);
    }
  } catch (err) {
    pushToast(
      'warning',
      '设备里没有这张卡',
      `自动认领未找到 ${key}.bin：${describeError(err)}。若设备上没有这张卡，请在卡片弹窗导入 .bin 备份，或加载 key_retail.bin 本地签发。`,
      11000,
    );
  }
}

async function postConnectSetup(a: DeviceAdapter, displayName: string): Promise<void> {
  const info = await a.getVersion();
  if (adapter !== a) return;
  deviceState.info = info;
  deviceState.deviceName = displayName;
  deviceState.drive = null;
  deviceState.drives = await a.listDrives();
  if (adapter !== a) return;
  const drive = pickDrive(deviceState.drives);
  deviceState.drive = drive;
  deviceState.status = 'connected';
  deviceState.adapterKind = a.kind;
  deviceState.warning = '';
  deviceState.fixedPresence = {};
  deviceState.backupFiles = [];
  log(`固件 ${info.version || '未知'} · 磁盘 ${drive.label}: (${drive.name}) · 分片上限 ${info.maxChunkSize}B`);

  try {
    const reconciled = await reconcileFixed(a, drive.label, { ...progressState.bindings });
    if (adapter !== a) return;
    // Binding state is updated ONLY on an explicit 0x16 success (listed === true).
    // A missing Fixed directory or a failed listing keeps previous bindings untouched.
    if (reconciled.listed) {
      await syncBindingRecords(reconciled.records);
      syncFixedCards(reconciled.records, drive.label);
    }
    deviceState.fixedDirExists = reconciled.listed;
    deviceState.lastReconcileAt = Date.now();
  } catch (err) {
    deviceState.warning = `Fixed 目录对账失败：${describeError(err)}`;
    pushToast('warning', '固定卡状态对账失败', deviceState.warning, 8000);
  }

  try {
    await probeKeyFileLocked(a, drive.label);
  } catch (err) {
    log(`检查 key_retail.bin 失败：${describeError(err)}`);
    deviceState.keyFile = { checked: true, exists: false, name: '', size: 0 };
  }

  // Default-on convenience: auto-read the 160B master key once per session (real device only,
  // skipped when already loaded; user can turn it off via settings.keyRetailAutoRead).
  if (
    a.kind !== 'demo' &&
    settings.keyRetailAutoRead &&
    deviceState.keyFile.exists &&
    !hasKeyMaterial()
  ) {
    try {
      const keyPath = `${drive.label}:/${deviceState.keyFile.name}`;
      const bytes = await a.readFile(keyPath);
      if (adapter !== a) return;
      const result = await importKeyRetailBytes(bytes, `Pixl.js ${keyPath}（连接时自动读取）`, settings.keyRetailPersist);
      if (result.ok) {
        log(`key_retail.bin 已自动读取（160B，仅本机${settings.keyRetailPersist ? ' + IndexedDB' : '内存'}，不上传网络）`);
      } else {
        log(`自动读取 key_retail.bin 校验未通过：${result.message}`);
      }
    } catch (err) {
      log(`自动读取 key_retail.bin 失败（可稍后手动读取）：${describeError(err)}`);
    }
  }

  // Inventory: learn which cards the device already holds. /Fixed is parsed from
  // <key>.bin names (no reads); numbered slot files (/amiibo/data/00.bin, /amiibolink/...)
  // are read once to parse their plaintext ID and are cached for direct push.
  // A persistent path|size -> key memo skips re-reading files already seen, so every
  // connect after the first is much faster.
  await ensureInventorySeenLoaded();
  try {
    deviceState.busy = true;
    deviceState.busyLabel = '正在识别设备已有卡片…';
    deviceState.progress = null;
    const inventory = await scanDeviceInventory(a, drive.label, {
      seenFiles: inventorySeenFiles,
      onProgress: (done, total, current) => {
        deviceState.progress = { label: current ? `识别 ${current}` : '设备卡片库存', done, total };
      },
      onDump: async (key, bytes) => {
        // Background inventory only fills missing caches; never overwrite a locally signed/uploaded dump.
        await saveCachedDump(key, bytes, 'device', { overwrite: false });
      },
    });
    if (adapter !== a) return;
    persistInventorySeen();
    for (const [key, binding] of Object.entries(progressState.bindings)) {
      if (!inventory.cards[key]) {
        inventory.cards[key] = {
          key,
          path: fixedFilePath(drive.label, key),
          name: binding.fileName,
          size: binding.size,
          dir: '/Fixed',
        };
      }
    }
    deviceState.deviceCards = inventory.cards;
    deviceState.inventoryAt = Date.now();
    log(`设备卡片库存：${Object.keys(inventory.cards).length} 张（读取 ${inventory.readCount} 个槽位文件）`);
  } catch (err) {
    log(`设备卡片库存扫描失败：${describeError(err)}`);
  } finally {
    deviceState.busy = false;
    deviceState.busyLabel = '';
    deviceState.progress = null;
  }

  // One-shot auto-claim: a card modal armed this key; read it now and cache for direct push.
  const pendingClaim = consumeAutoClaim();
  if (pendingClaim) {
    await runAutoClaimLocked(a, drive.label, pendingClaim);
    if (adapter !== a) return;
  }

  const via = a.kind === 'demo' ? 'Demo 模式' : '蓝牙';
  const owned = Object.keys(deviceState.deviceCards).length;
  pushToast(
    'success',
    `已连接 ${displayName}`,
    `${via} · 固件 ${info.version || '未知'} · 盘符 ${drive.label}: · 分片 ${info.maxChunkSize}B · 设备已有 ${owned} 张卡${deviceState.keyFile.exists ? ' · 检测到 key_retail.bin' : ''}`,
  );
}

/** Mirrors verified Fixed bindings into the broader device inventory map. */
function syncFixedCards(records: BindingRecord[], driveLabel: string): void {
  for (const record of records) {
    deviceState.deviceCards[record.key] = {
      key: record.key,
      path: fixedFilePath(driveLabel, record.key),
      name: record.fileName,
      size: record.size,
      dir: '/Fixed',
    };
  }
}

/** Marks a card as present on the device (e.g. after reading/claiming a .bin file). */
export function rememberDeviceCard(entry: DeviceInventoryEntry): void {
  deviceState.deviceCards[entry.key] = entry;
}

/**
 * 0x16-only check of ${DRIVE}/key_retail.bin (case-insensitive). Never reads bytes:
 * actual 0x14 read requires an explicit user click (readDeviceKey).
 */
async function probeKeyFileLocked(a: DeviceAdapter, driveLabel: string): Promise<void> {
  try {
    const entries = await a.listDir(driveRoot(driveLabel));
    const entry = findEntryCaseInsensitive(entries, KEY_FILE_NAME);
    const isFile = Boolean(entry && entry.type === 'file');
    deviceState.keyFile = {
      checked: true,
      exists: isFile,
      name: isFile && entry ? entry.name : '',
      size: isFile && entry ? entry.size : 0,
    };
  } catch (err) {
    log(`检查 key_retail.bin 失败：${describeError(err)}`);
    deviceState.keyFile = { checked: true, exists: false, name: '', size: 0 };
  }
}

/**
 * Reads ${DRIVE}/key_retail.bin via 0x14 and keeps it in browser memory
 * (optionally IndexedDB if the user opted in). Also runs automatically once per
 * session right after a real-device connect unless settings.keyRetailAutoRead is off;
 * this button re-reads on demand.
 */
export async function readDeviceKey(): Promise<DeviceKeyReadResult> {
  if (!adapter || deviceState.status !== 'connected') {
    const message = '请先连接 Pixl.js 或切换到 Demo 模式';
    pushToast('warning', '尚未连接设备', message);
    return { ok: false, message };
  }
  try {
    return await opMutex.run(() =>
      withBusy('正在从 Pixl.js 读取密钥…', async (): Promise<DeviceKeyReadResult> => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        const rootEntries = await a.listDir(driveRoot(d.label));
        const entry = findEntryCaseInsensitive(rootEntries, KEY_FILE_NAME);
        if (!entry || entry.type !== 'file') {
          deviceState.keyFile = { checked: true, exists: false, name: '', size: 0 };
          const message = `${d.label}:/ 根目录未找到 ${KEY_FILE_NAME}`;
          pushToast('warning', '设备上未找到密钥文件', message);
          return { ok: false, message };
        }
        deviceState.keyFile = { checked: true, exists: true, name: entry.name, size: entry.size };
        if (entry.size !== 160) {
          const message =
            entry.size === 540
              ? '设备上的该文件为 540 字节，可能误选了 540B 卡片 .bin 文件；key_retail.bin 必须为 160 字节（两组 80B 主密钥）'
              : `key_retail.bin 必须为 160 字节（两组 80B 主密钥），设备上该文件为 ${entry.size} 字节`;
          pushToast('error', '密钥文件长度不符', message, 8500);
          return { ok: false, message };
        }
        const path = `${d.label}:/${entry.name}`;
        // 0x14 read — only after explicit user click.
        const bytes = await a.readFile(path);
        const result = await importKeyRetailBytes(bytes, `Pixl.js ${path}`, settings.keyRetailPersist);
        if (!result.ok) {
          pushToast('error', '密钥校验失败', result.message, 8500);
          return result;
        }
        pushToast(
          'success',
          '已从 Pixl.js 读取密钥（仅本机）',
          `160B 已载入${keyRetailState.persisted ? '并写入本机 IndexedDB' : '，仅保存在浏览器内存'}；不会上传网络。`,
          6500,
        );
        log(`key_retail.bin 已从 ${path} 读取（160B，仅本机${keyRetailState.persisted ? ' + IndexedDB' : '内存'}）`);
        return result;
      }),
    );
  } catch (err) {
    const message = describeError(err);
    pushToast('error', '读取设备密钥失败', message, 8500);
    return { ok: false, message };
  }
}

/** Reads any device file (0x12 r → 0x14 → 0x13) under the operation mutex. */
export async function readDeviceFile(path: string): Promise<Uint8Array | null> {
  if (!adapter || deviceState.status !== 'connected') {
    pushToast('warning', '尚未连接设备', '请先连接 Pixl.js 或切换到 Demo 模式。');
    return null;
  }
  if (deviceState.busy) return null;
  try {
    return await opMutex.run(() =>
      withBusy(`正在读取 ${path}…`, async () => {
        const a = requireAdapter();
        return a.readFile(path);
      }),
    );
  } catch (err) {
    pushToast('error', '读取设备文件失败', describeError(err), 8500);
    return null;
  }
}

export async function connectReal(): Promise<void> {
  if (deviceState.status !== 'disconnected') return;
  const unsupported = getWebBluetoothUnsupportedReason();
  if (unsupported) {
    const detail =
      unsupported === 'insecure-context'
        ? 'Web Bluetooth 需要 HTTPS 或 localhost 安全上下文。请使用桌面版 Chrome / Edge 打开，或切换到 Demo 模式完整体验。'
        : '当前浏览器不支持 Web Bluetooth（Safari、Firefox、iOS 均不支持）。请使用桌面版 Chrome / Edge，或切换到 Demo 模式完整体验。';
    pushToast('warning', '当前环境无法使用 Web Bluetooth', detail, 9000);
    return;
  }

  // Smart picker: lists the device whether the OLED runs 文件传输 ("Pixl.js") or
  // AmiiboLink ("amiibolink"); the caller (TopBar) routes by advertised name.
  let device: BluetoothDevice;
  try {
    device = await requestSmartDevice();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') {
      pushToast('info', '已取消选择蓝牙设备');
    } else {
      pushToast('error', '蓝牙连接失败', describeError(err), 8000);
    }
    return;
  }
  await connectRealWithDevice(device);
}

/** Opens a file-transfer session with an already-selected BluetoothDevice (no requestDevice). */
export async function connectRealWithDevice(device: BluetoothDevice): Promise<void> {
  if (deviceState.status !== 'disconnected') return;
  deviceState.status = 'connecting';
  deviceState.adapterKind = 'ble';
  deviceState.warning = '';
  const next = new WebBluetoothAdapter(device);
  wireAdapterEvents(next);
  adapter = next;

  try {
    await next.connect();
    if (adapter !== next) return;
    log(`已连接 ${device.name || 'BLE 设备'}`);
    await opMutex.run(() => postConnectSetup(next, device.name || 'Pixl.js'));
  } catch (err) {
    if (adapter === next) {
      adapter = null;
      try {
        await next.disconnect();
      } catch {
        /* ignore */
      }
      resetTransportState();
    }
    pushToast('error', '蓝牙连接失败', describeError(err), 8000);
  }
}

export async function connectDemo(): Promise<void> {
  if (deviceState.status !== 'disconnected') return;
  deviceState.status = 'connecting';
  deviceState.adapterKind = 'demo';
  deviceState.warning = '';
  const next = new DemoAdapter();
  wireAdapterEvents(next);
  adapter = next;
  try {
    await opMutex.run(async () => {
      await next.connect();
      if (adapter !== next) return;
      await postConnectSetup(next, 'Pixl.js (Demo)');
    });
  } catch (err) {
    if (adapter === next) {
      adapter = null;
      resetTransportState();
    }
    pushToast('error', 'Demo 设备连接失败', describeError(err));
  }
}

export async function disconnectDevice(): Promise<void> {
  const current = adapter;
  if (!current) {
    resetTransportState();
    return;
  }
  intentionalDisconnect = true;
  try {
    await current.disconnect();
  } catch (err) {
    log(`断开连接时出错：${describeError(err)}`);
  }
  // Adapter normally fires onDisconnected synchronously; clean up if it did not.
  if (adapter === current) {
    adapter = null;
    handleConnectionLost('已断开连接');
  }
}

export function setMode(mode: DeviceMode): void {
  if (deviceState.mode === mode) return;
  deviceState.mode = mode;
  if (mode === 'temp') {
    pushToast(
      'info',
      '已切换到临时新卡模式',
      '仅操作根目录 _temp_spin.bin，绝不触碰 Fixed 目录。切换前请确认 Switch 已完成写入、Pixl.js 已回写落盘。',
      6000,
    );
  } else {
    pushToast(
      'info',
      '已切换到固定卡模式',
      '切换卡片或断开前，请等待 Switch 完成写入且 Pixl.js 回写落盘，避免《斯普拉遁》《大乱斗》等作品丢失进度。',
      6000,
    );
  }
}

/* ------------------------------ reconcile -------------------------------- */

export async function reconcileNow(): Promise<void> {
  if (deviceState.busy) return;
  try {
    await opMutex.run(() =>
      withBusy('正在对账 Fixed 目录…', async () => {
        const a = requireAdapter();
        const d = requireDrive();
        const reconciled = await reconcileFixed(a, d.label, { ...progressState.bindings });
        deviceState.lastReconcileAt = Date.now();
        if (!reconciled.listed) {
          // 0x16 did not return a real listing: keep local bindings and all progress untouched.
          deviceState.fixedDirExists = false;
          pushToast(
            'info',
            '未取得 Fixed 目录列表',
            '设备上尚无 Fixed 目录或 0x16 未成功返回；本地绑定态与刷卡进度保持不变，首次绑定时会自动创建目录。',
            6500,
          );
          return;
        }
        // Only unbinds files that disappeared; counts / daily records / favorites are never deleted.
        await syncBindingRecords(reconciled.records);
        syncFixedCards(reconciled.records, d.label);
        deviceState.fixedDirExists = true;
        deviceState.fixedPresence = {};
        deviceState.warning = '';
        pushToast('success', '已同步固定卡状态', `Fixed 中共 ${reconciled.records.length} 张已绑定的 amiibo 卡片；本地刷卡次数与收藏保持完整`);
      }),
    );
  } catch (err) {
    pushToast('error', '对账失败', describeError(err), 8000);
  }
}

async function refreshDrivesLocked(a: DeviceAdapter): Promise<DriveInfo> {
  const drives = await a.listDrives();
  deviceState.drives = drives;
  const drive = pickDrive(drives);
  deviceState.drive = drive;
  return drive;
}

/** Fresh 0x16 case-insensitive existence check. Keeps binding state in sync with the device. */
export async function checkFixedFile(card: Pick<Amiibo, 'key'>): Promise<CheckFixedResult | null> {
  if (!adapter || deviceState.status !== 'connected') return null;
  try {
    return await opMutex.run(() =>
      withBusy('正在核对固定卡文件…', async () => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        const res = await checkFixedFileExists(a, d.label, card.key);
        if (!res.listed) {
          // No real 0x16 listing (e.g. Fixed directory absent): do not mutate binding state.
          deviceState.fixedDirExists = false;
          return res;
        }
        deviceState.fixedPresence[card.key] = {
          exists: res.exists,
          checkedAt: Date.now(),
          ...(res.entry ? { size: res.entry.size, name: res.entry.name } : {}),
        };
        deviceState.fixedDirExists = res.dirExists;
        if (res.exists) {
          deviceState.deviceCards[card.key] = {
            key: card.key,
            path: fixedFilePath(d.label, card.key),
            name: res.entry?.name ?? `${card.key}.bin`,
            size: res.entry?.size ?? 0,
            dir: '/Fixed',
          };
        } else if (deviceState.deviceCards[card.key]?.dir === '/Fixed') {
          delete deviceState.deviceCards[card.key];
        }
        // Mirror changes so local bindings never drift from the device.
        if (res.exists && !progressState.bindings[card.key]) {
          const reconciled = await reconcileFixed(a, d.label, { ...progressState.bindings });
          if (reconciled.listed) {
            await syncBindingRecords(reconciled.records);
            syncFixedCards(reconciled.records, d.label);
            deviceState.fixedDirExists = reconciled.dirExists;
          }
        } else if (!res.exists && progressState.bindings[card.key]) {
          // Unbind only: scan progress (count / daily / favorites) stays in its own store untouched.
          await removeBindingRecord(card.key);
        }
        return res;
      }),
    );
  } catch (err) {
    pushToast('error', '核对固定卡失败', describeError(err), 8000);
    return null;
  }
}

/* ------------------------------ fixed binding ----------------------------- */

async function readSourceBytes(a: DeviceAdapter, source: BinSource): Promise<{ bytes: Uint8Array; label: string }> {
  if (source.kind === 'local') {
    if (source.file.size === 0) throw new DeviceLibraryError('所选 .bin 文件为空');
    return { bytes: new Uint8Array(await source.file.arrayBuffer()), label: source.file.name };
  }
  const bytes = await a.readFile(source.path);
  if (bytes.length === 0) throw new DeviceLibraryError('设备上的 .bin 文件为空');
  return { bytes, label: source.path };
}

function warnIfUncommonDumpSize(bytes: Uint8Array, label: string): void {
  const known = COMMON_NTAG215_SIZES as readonly number[];
  if (!known.includes(bytes.length)) {
    pushToast(
      'warning',
      '文件大小不是常见 NTAG215 dump',
      `${label} 为 ${bytes.length}B（常见规格 532 / 540 / 572B）。仍会继续尝试写入，如 Switch 报错请更换合法 dump。`,
      6500,
    );
  }
}

export async function bindFixedCard(card: Amiibo, source: BinSource): Promise<BindOutcome> {
  if (!adapter || deviceState.status !== 'connected') {
    const message = '请先连接 Pixl.js 或切换到 Demo 模式';
    pushToast('warning', '尚未连接设备', message);
    return { ok: false, reason: 'error', message };
  }
  try {
    return await opMutex.run(() =>
      withBusy('正在写入固定卡…', async (): Promise<BindOutcome> => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        assertVariantFirmwareSupport(card);
        const { bytes, label } = await readSourceBytes(a, source);
        warnIfUncommonDumpSize(bytes, label);
        try {
          const result = await uploadFixedBin(a, d.label, card.key, bytes, {
            onProgress: (written, total) => {
              deviceState.progress = { label: '写入 .bin', done: written, total };
            },
          });
          await addBindingRecord(result.binding);
          deviceState.fixedDirExists = true;
          deviceState.fixedPresence[card.key] = {
            exists: true,
            checkedAt: Date.now(),
            size: result.binding.size,
            name: result.binding.fileName,
          };
          deviceState.deviceCards[card.key] = {
            key: card.key,
            path: fixedFilePath(d.label, card.key),
            name: result.binding.fileName,
            size: result.binding.size,
            dir: '/Fixed',
          };
          await saveCachedDump(card.key, bytes, source.kind === 'local' ? 'uploaded' : 'device');
          deviceState.lastUploadResult = { ...result, at: Date.now() };
          deviceState.warning = '';
          const details: string[] = [`${fixedFilePath(d.label, card.key)}（${result.binding.size}B）`];
          if (result.sizeNote) details.push(result.sizeNote);
          pushToast('success', '固定卡已绑定', details.join(' · '), 6000);
          if (result.metaWarning) pushToast('warning', '元信息写入警告（不影响绑定）', result.metaWarning, 8000);
          return { ok: true, result };
        } catch (err) {
          if (err instanceof FileExistsError) {
            deviceState.fixedPresence[card.key] = {
              exists: true,
              checkedAt: Date.now(),
              size: err.existingSize,
              name: err.existingName,
            };
            const reconciled = await reconcileFixed(a, d.label, { ...progressState.bindings }).catch(() => null);
            if (reconciled?.listed) {
              await syncBindingRecords(reconciled.records);
              syncFixedCards(reconciled.records, d.label);
              deviceState.fixedDirExists = reconciled.dirExists;
            }
            pushToast(
              'warning',
              '固定卡已存在，已禁止覆盖',
              `${err.path}（${err.existingSize}B）受到保护。未修改任何字节；请直接使用该卡片，并在 OLED 上切换到对应路径、确认 Auto Randomize 已关闭。`,
              9000,
            );
            return { ok: false, reason: 'exists', message: err.message };
          }
          if (err instanceof UploadVerifyError || err instanceof DeviceLibraryError || err instanceof VfsCommandError) {
            pushToast('error', '固定卡绑定失败', describeError(err), 8500);
            return { ok: false, reason: 'error', message: err.message };
          }
          const message = describeError(err);
          pushToast('error', '固定卡绑定失败', message, 8500);
          return { ok: false, reason: 'error', message };
        }
      }),
    );
  } catch (err) {
    const message = describeError(err);
    pushToast('error', '操作失败', message, 8500);
    return { ok: false, reason: 'error', message };
  }
}

/* ----------------------------- temp new card ------------------------------ */

export async function writeTempCard(card: Amiibo, source: BinSource): Promise<TempOutcome> {
  if (!adapter || deviceState.status !== 'connected') {
    const message = '请先连接 Pixl.js 或切换到 Demo 模式';
    pushToast('warning', '尚未连接设备', message);
    return { ok: false, reason: 'error', message };
  }
  try {
    return await opMutex.run(() =>
      withBusy('正在写入临时新卡…', async (): Promise<TempOutcome> => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        assertVariantFirmwareSupport(card);
        const { bytes, label } = await readSourceBytes(a, source);
        warnIfUncommonDumpSize(bytes, label);
        try {
          const result = await writeTempBin(a, d.label, bytes, (written, total) => {
            deviceState.progress = { label: '写入 _temp_spin.bin', done: written, total };
          });
          deviceState.lastTempResult = { ...result, at: Date.now(), cardKey: card.key };
          const details = [`${result.path}（${result.size}B）`];
          if (result.sizeNote) details.push(result.sizeNote);
          details.push('不会触碰 Fixed 目录；使用后请等待 Switch 写入完成、Pixl.js 回写落盘后再切卡。');
          pushToast('success', '临时新卡已写入', details.join(' · '), 7000);
          pushToast(
            'info',
            '临时新卡使用提示',
            '《塞尔达》突破每日限制：请在 Pixl.js OLED 上开启 Auto Rand.（自动随机 UUID）；《斯普拉遁》《大乱斗》等写进度游戏请优先使用固定卡模式。',
            8000,
          );
          return { ok: true, result };
        } catch (err) {
          pushToast('error', '临时新卡写入失败', describeError(err), 8500);
          return { ok: false, reason: 'error', message: describeError(err) };
        }
      }),
    );
  } catch (err) {
    const message = describeError(err);
    pushToast('error', '临时新卡写入失败', message, 8500);
    return { ok: false, reason: 'error', message };
  }
}

/* -------------------------------- backups --------------------------------- */

/**
 * Reads a fixed card's 540B dump straight from device `${DRIVE}/Fixed/<key>.bin`.
 * Read-only: the device file is never modified. Callers decide how to cache the bytes
 * (e.g. `cacheDirectDump`) so AmiiboLink direct push can reuse the exact same UID/data.
 */
export async function readFixedDumpBytes(key: string): Promise<Uint8Array> {
  if (!adapter || deviceState.status !== 'connected') throw new Error('设备未连接');
  return opMutex.run(() =>
    withBusy(`正在读取设备内 ${key}.bin…`, async () => {
      const a = requireAdapter();
      const d = deviceState.drive ?? (await refreshDrivesLocked(a));
      return readFixedFile(a, d.label, `${key}.bin`);
    }),
  );
}

export async function downloadFixedCard(fileName: string): Promise<void> {
  if (!adapter || deviceState.status !== 'connected') {
    pushToast('warning', '尚未连接设备', '请先连接 Pixl.js 或切换到 Demo 模式');
    return;
  }
  try {
    await opMutex.run(() =>
      withBusy(`正在读取 ${fileName}…`, async () => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        const bytes = await readFixedFile(a, d.label, fileName);
        downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), fileName);
        pushToast('success', '已导出单卡备份', `${fileName}（${bytes.length}B）`);
      }),
    );
  } catch (err) {
    pushToast('error', '导出失败', describeError(err), 8000);
  }
}

export async function refreshBackupFiles(): Promise<void> {
  if (!adapter || deviceState.status !== 'connected') return;
  try {
    await opMutex.run(async () => {
      const a = requireAdapter();
      const d = deviceState.drive ?? (await refreshDrivesLocked(a));
      deviceState.backupFiles = await listFixedFiles(a, d.label);
    });
  } catch (err) {
    pushToast('error', '读取 Fixed 文件列表失败', describeError(err), 8000);
  }
}

export async function exportBackupZip(): Promise<void> {
  if (!adapter || deviceState.status !== 'connected') {
    pushToast('warning', '尚未连接设备', '请先连接 Pixl.js 或切换到 Demo 模式');
    return;
  }
  if (deviceState.busy) return;
  try {
    await opMutex.run(() =>
      withBusy('正在打包 Fixed 备份…', async () => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        const result = await buildFixedBackupZip(a, d.label, (done, total, name) => {
          deviceState.progress = { label: `读取 ${name}`, done, total };
        });
        const fileName = `pixldeck-fixed-backup-${timestampForFile()}.zip`;
        downloadBlob(result.blob, fileName);
        pushToast('success', `已导出备份 ${fileName}`, `包含 ${result.count} 个文件${result.failed.length ? `；${result.failed.length} 个读取失败` : ''}`);
        if (result.failed.length) {
          pushToast('warning', '部分文件未能加入备份', result.failed.map((f) => `${f.name}: ${f.error}`).join('；'), 9000);
        }
      }),
    );
  } catch (err) {
    pushToast('error', '打包备份失败', describeError(err), 8000);
  }
}

/* -------------------------- device .bin candidates ------------------------ */

export async function scanDeviceBins(prefixes?: string[]): Promise<DeviceBinCandidate[]> {
  if (!adapter || deviceState.status !== 'connected') return [];
  try {
    return await opMutex.run(() => withBusy('正在扫描设备上的 .bin…', async () => {
      const a = requireAdapter();
      const d = deviceState.drive ?? (await refreshDrivesLocked(a));
      return prefixes ? listDeviceBinCandidates(a, d.label, prefixes) : listDeviceBinCandidates(a, d.label);
    }));
  } catch (err) {
    pushToast('error', '扫描设备文件失败', describeError(err), 8000);
    return [];
  }
}

/* --------------------------- local key generation ------------------------- */

function requireKeyMaterial(): ArrayBuffer | null {
  const key = getKeyMaterial();
  if (!key || key.byteLength !== 160) {
    pushToast('warning', '尚未加载 key_retail.bin', '请先从 Pixl.js 自动读取，或在设置 / 绑定弹窗中手动导入合法获取的 160B key_retail.bin。');
    return null;
  }
  return key;
}

/**
 * Fixed mode: generate a fresh-UID NTAG215 dump locally and permanently write it to
 * ${DRIVE}/Fixed/<key>.bin via uploadFixedBin (0x16 existence check, 0x15, 0x13, 0x16 verify, optional 0x1A).
 * If the fixed file already exists, NOTHING is generated or written — it is never overwritten.
 */
export async function generateFixedFromKey(card: Amiibo): Promise<GenerateFixedOutcome> {
  if (!adapter || deviceState.status !== 'connected') {
    const message = '请先连接 Pixl.js 或切换到 Demo 模式';
    pushToast('warning', '尚未连接设备', message);
    return { ok: false, reason: 'error', message };
  }
  const keyBuffer = requireKeyMaterial();
  if (!keyBuffer) return { ok: false, reason: 'error', message: '尚未加载 key_retail.bin' };

  try {
    return await opMutex.run(() =>
      withBusy('正在生成并写入固定卡…', async (): Promise<GenerateFixedOutcome> => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        assertVariantFirmwareSupport(card);
        const parsed = parseAmiiboKey(card.key);
        if (!parsed) throw new DeviceLibraryError(`非法 amiibo 主键：${card.key}`);

        // HARD anti-overwrite gate BEFORE any key generation or write instruction.
        const presence = await checkFixedFileExists(a, d.label, card.key);
        if (presence.listed && presence.exists) {
          const entryName = presence.entry?.name ?? `${card.key}.bin`;
          const entrySize = presence.entry?.size ?? 0;
          deviceState.fixedPresence[card.key] = { exists: true, checkedAt: Date.now(), size: entrySize, name: entryName };
          deviceState.fixedDirExists = true;
          deviceState.deviceCards[card.key] = {
            key: card.key,
            path: fixedFilePath(d.label, card.key),
            name: entryName,
            size: entrySize,
            dir: '/Fixed',
          };
          const reconciled = await reconcileFixed(a, d.label, { ...progressState.bindings }).catch(() => null);
          if (reconciled?.listed) {
            await syncBindingRecords(reconciled.records);
            syncFixedCards(reconciled.records, d.label);
            deviceState.fixedDirExists = reconciled.dirExists;
          }
          pushToast(
            'warning',
            '固定卡已存在，已禁止覆盖',
            `${fixedDirPath(d.label)}/${entryName}（${entrySize}B）受到保护。未生成也未修改任何字节；请直接使用该卡片。`,
            9000,
          );
          return { ok: false, reason: 'exists', message: '固定卡已存在，已禁止覆盖' };
        }

        deviceState.busyLabel = '正在本地签发新卡…';
        const generated = await generateAmiiboDump({
          head: hexToUint32(parsed.head),
          tail: hexToUint32(parsed.tail),
          ...(parsed.variant ? { variant: hexToUint32(parsed.variant) } : {}),
          keyRetail: new Uint8Array(keyBuffer),
        });

        deviceState.busyLabel = '正在写入固定卡…';
        const result = await uploadFixedBin(a, d.label, card.key, generated.bytes, {
          onProgress: (written, total) => {
            deviceState.progress = { label: '写入生成的 .bin', done: written, total };
          },
        });
        await addBindingRecord(result.binding);
        deviceState.fixedDirExists = true;
        deviceState.fixedPresence[card.key] = {
          exists: true,
          checkedAt: Date.now(),
          size: result.binding.size,
          name: result.binding.fileName,
        };
        deviceState.deviceCards[card.key] = {
          key: card.key,
          path: fixedFilePath(d.label, card.key),
          name: result.binding.fileName,
          size: result.binding.size,
          dir: '/Fixed',
        };
        await saveCachedDump(card.key, generated.bytes, 'generated');
        deviceState.lastUploadResult = { ...result, at: Date.now() };
        deviceState.lastGenerated = {
          uid: generated.uid,
          bcc0: generated.bcc0,
          bcc1: generated.bcc1,
          at: Date.now(),
          cardKey: card.key,
          mode: 'fixed',
        };
        deviceState.warning = '';

        const details = [
          `${fixedFilePath(d.label, card.key)}（${result.binding.size}B）`,
          `UID ${generated.uid} · BCC0 0x${generated.bcc0.toString(16).padStart(2, '0')} · BCC1 0x${generated.bcc1.toString(16).padStart(2, '0')}`,
        ];
        if (result.sizeNote) details.push(result.sizeNote);
        if (card.variant) details.push('V3 卡片生成请先实机测试兼容性');
        pushToast('success', '已生成并永久写入 Fixed', details.join(' · '), 8000);
        if (result.metaWarning) pushToast('warning', '元信息写入警告（不影响绑定）', result.metaWarning, 8000);
        return { ok: true, result, generated };
      }),
    );
  } catch (err) {
    const message = describeError(err);
    pushToast('error', '生成并写入固定卡失败', message, 8500);
    return { ok: false, reason: 'error', message };
  }
}

/**
 * Temp mode: generate a brand new random-UID dump and overwrite ONLY ${DRIVE}/_temp_spin.bin.
 * Never touches Fixed/ and never writes bindings.
 */
export async function generateTempFromKey(card: Amiibo): Promise<GenerateTempOutcome> {
  if (!adapter || deviceState.status !== 'connected') {
    const message = '请先连接 Pixl.js 或切换到 Demo 模式';
    pushToast('warning', '尚未连接设备', message);
    return { ok: false, reason: 'error', message };
  }
  const keyBuffer = requireKeyMaterial();
  if (!keyBuffer) return { ok: false, reason: 'error', message: '尚未加载 key_retail.bin' };

  try {
    return await opMutex.run(() =>
      withBusy('正在生成临时新卡…', async (): Promise<GenerateTempOutcome> => {
        const a = requireAdapter();
        const d = deviceState.drive ?? (await refreshDrivesLocked(a));
        assertVariantFirmwareSupport(card);
        const parsed = parseAmiiboKey(card.key);
        if (!parsed) throw new DeviceLibraryError(`非法 amiibo 主键：${card.key}`);

        deviceState.busyLabel = '正在本地签发新卡…';
        const generated = await generateAmiiboDump({
          head: hexToUint32(parsed.head),
          tail: hexToUint32(parsed.tail),
          ...(parsed.variant ? { variant: hexToUint32(parsed.variant) } : {}),
          keyRetail: new Uint8Array(keyBuffer),
        });
        if (tempFilePath(d.label).toLowerCase().includes('/fixed/')) {
          throw new DeviceLibraryError('安全拦截：临时模式禁止触碰 Fixed 目录');
        }

        deviceState.busyLabel = '正在写入 _temp_spin.bin…';
        const result = await writeTempBin(a, d.label, generated.bytes, (written, total) => {
          deviceState.progress = { label: '写入 _temp_spin.bin', done: written, total };
        });
        deviceState.lastTempResult = { ...result, at: Date.now(), cardKey: card.key };
        await saveCachedDump(card.key, generated.bytes, 'generated');
        deviceState.lastGenerated = {
          uid: generated.uid,
          bcc0: generated.bcc0,
          bcc1: generated.bcc1,
          at: Date.now(),
          cardKey: card.key,
          mode: 'temp',
        };

        const details = [
          `${result.path}（${result.size}B）`,
          `全新 UID ${generated.uid} · BCC0 0x${generated.bcc0.toString(16).padStart(2, '0')} · BCC1 0x${generated.bcc1.toString(16).padStart(2, '0')}`,
        ];
        if (result.sizeNote) details.push(result.sizeNote);
        if (card.variant) details.push('V3 卡片生成请先实机测试兼容性');
        details.push('仅写 _temp_spin.bin，未触碰 Fixed 目录。');
        pushToast('success', '已生成全新 UID 临时新卡', details.join(' · '), 8000);
        return { ok: true, result, generated };
      }),
    );
  } catch (err) {
    const message = describeError(err);
    pushToast('error', '生成临时新卡失败', message, 8500);
    return { ok: false, reason: 'error', message };
  }
}

/* ----------------------- batch generate + write Fixed --------------------- */

export function resetBatchView(): void {
  if (batchState.running) return;
  Object.assign(batchState, {
    running: false,
    done: false,
    total: 0,
    completed: 0,
    written: 0,
    skipped: 0,
    failed: 0,
    remaining: 0,
    currentKey: '',
    currentName: '',
    items: [],
    stopped: false,
    aborted: false,
    abortMessage: '',
    startedAt: 0,
    finishedAt: 0,
  });
}

export function requestBatchStop(): void {
  if (!batchState.running) return;
  batchCancelRequested = true;
  deviceState.busyLabel = '正在安全停止（完成当前卡片并关闭文件句柄）…';
}

function updateBatchCounts(): void {
  batchState.written = batchState.items.filter((i) => i.status === 'written').length;
  batchState.skipped = batchState.items.filter((i) => i.status === 'skipped-exists' || i.status === 'skipped-v3').length;
  batchState.failed = batchState.items.filter((i) => i.status === 'failed').length;
  batchState.remaining = batchState.items.filter((i) => i.status === 'pending' || i.status === 'not-run').length;
}

/**
 * Batch mode: generate a fresh-UID dump per card and write them one-by-one into Fixed/.
 * Runs under the same SerialMutex as single operations; every card still goes through
 * uploadFixedBin's case-insensitive 0x16 anti-overwrite gate (existing files are skipped).
 * Safe stop is checked only between cards, so the current card finishes and closes (0x13).
 */
export async function runBatchWriteFixed(cards: Amiibo[], opts: { skipV3: boolean }): Promise<BatchRunOutcome> {
  if (!adapter || deviceState.status !== 'connected') {
    const message = '请先连接 Pixl.js 或切换到 Demo 模式';
    pushToast('warning', '尚未连接设备', message);
    return { ok: false, message };
  }
  if (deviceState.busy) {
    return { ok: false, message: '设备正在执行其他操作，请稍候再试' };
  }
  const keyBuffer = requireKeyMaterial();
  if (!keyBuffer) return { ok: false, message: '尚未加载有效 key_retail.bin' };
  if (cards.length === 0) return { ok: false, message: '没有已选择的卡片' };

  batchCancelRequested = false;
  Object.assign(batchState, {
    running: true,
    done: false,
    total: cards.length,
    completed: 0,
    written: 0,
    skipped: 0,
    failed: 0,
    remaining: cards.length,
    currentKey: '',
    currentName: '',
    items: cards.map((card) => ({ ...toBatchInput(card), status: 'pending' as const })),
    stopped: false,
    aborted: false,
    abortMessage: '',
    startedAt: Date.now(),
    finishedAt: 0,
  });

  try {
    return await opMutex.run(() =>
      withBusy('正在批量生成并写入 Fixed…', async (): Promise<BatchRunOutcome> => {
        const a = requireAdapter();
        // Refresh 0x10 drive info for a fresh free_bytes reading.
        const drives = await a.listDrives();
        deviceState.drives = drives;
        const d = pickDrive(drives);
        deviceState.drive = d;

        const plan = planBatchWrite({
          cards: cards.map(toBatchInput),
          skipV3: opts.skipV3,
          knownBoundKeys: Object.keys(progressState.bindings),
          freeBytes: d.freeBytes,
        });
        if (!plan.ok) {
          const message = plan.error ?? '设备剩余空间不足';
          Object.assign(batchState, {
            running: false,
            done: true,
            aborted: true,
            abortMessage: message,
            items: batchState.items.map((i) => ({ ...i, status: 'not-run' as const, message: '空间预检未通过，未开始写入' })),
            remaining: cards.length,
            finishedAt: Date.now(),
          });
          updateBatchCounts();
          pushToast('error', '空间预检未通过，批量已阻止', message, 9500);
          return { ok: false, message, blocked: true };
        }

        const run = await runBatchFixedWrite(a, d.label, cards.map(toBatchInput), {
          keyRetail: new Uint8Array(keyBuffer),
          skipV3: opts.skipV3,
          shouldStop: () => batchCancelRequested,
          onStartItem: (card) => {
            batchState.currentKey = card.key;
            batchState.currentName = card.name;
            deviceState.busyLabel = `批量写入 ${Math.min(batchState.completed + 1, batchState.total)}/${batchState.total}：${card.name}`;
            deviceState.progress = { label: card.key, done: 0, total: 540 };
          },
          onChunkProgress: (written, total) => {
            deviceState.progress = { label: batchState.currentName, done: written, total };
          },
          onCardDumpReady: async (key, bytes) => {
            await saveCachedDump(key, bytes, 'generated');
            deviceState.deviceCards[key] = {
              key,
              path: fixedFilePath(d.label, key),
              name: `${key}.bin`,
              size: bytes.length,
              dir: '/Fixed',
            };
          },
          onItemDone: (item, index) => {
            batchState.items[index] = { ...item };
            batchState.completed = index + 1;
            updateBatchCounts();
          },
          onWritten: async (_item, binding) => {
            await addBindingRecord(binding);
            deviceState.fixedDirExists = true;
            deviceState.fixedPresence[binding.key] = {
              exists: true,
              checkedAt: Date.now(),
              size: binding.size,
              name: binding.fileName,
            };
          },
        });

        // Always reconcile afterwards (also after safe stop / abort) so bindings mirror the device.
        try {
          const reconciled = await reconcileFixed(a, d.label, { ...progressState.bindings });
          if (reconciled.listed) {
            await syncBindingRecords(reconciled.records);
            syncFixedCards(reconciled.records, d.label);
            deviceState.fixedDirExists = true;
            deviceState.lastReconcileAt = Date.now();
          }
        } catch (err) {
          log(`批量写入后对账失败：${describeError(err)}`);
        }

        const processed = run.written + run.skipped + run.failed;
        Object.assign(batchState, {
          running: false,
          done: true,
          total: run.total,
          completed: processed,
          items: run.items.map((i) => ({ ...i })),
          written: run.written,
          skipped: run.skipped,
          failed: run.failed,
          remaining: run.remaining,
          currentKey: '',
          currentName: '',
          stopped: run.stopped,
          aborted: run.aborted,
          abortMessage: run.abortMessage ?? '',
          finishedAt: Date.now(),
        });

        if (run.aborted) {
          pushToast(
            'error',
            '批量写入已中止',
            `已写入的 ${run.written} 张已保留在设备中，下次重新点击即可自动跳过续传。失败原因：${run.abortMessage ?? '未知错误'}`,
            9500,
          );
        } else if (run.stopped) {
          pushToast(
            'info',
            '已安全停止批量写入',
            `已写入 ${run.written} 张并保留在设备中，剩余 ${run.remaining} 张未执行；当前卡片已正常关闭文件句柄，可稍后继续（会自动跳过已存在卡片）。`,
            8000,
          );
        } else {
          pushToast(
            run.failed > 0 ? 'warning' : 'success',
            '批量写入完成',
            `成功 ${run.written} 张 · 跳过 ${run.skipped} 张（已存在 ${run.skippedExists} / V3 ${run.skippedV3}） · 失败 ${run.failed} 张`,
            7500,
          );
        }
        return { ok: true, result: run };
      }),
    );
  } catch (err) {
    const message = describeError(err);
    Object.assign(batchState, {
      running: false,
      done: true,
      aborted: true,
      abortMessage: message,
      finishedAt: Date.now(),
    });
    updateBatchCounts();
    pushToast(
      'error',
      '批量写入失败',
      `${message}。已写入的 ${batchState.written} 张已保留在设备中，下次重新点击即可自动跳过续传。`,
      9500,
    );
    return { ok: false, message };
  }
}

export function tempPathHint(): string {
  return deviceState.drive ? tempFilePath(deviceState.drive.label) : 'E:/_temp_spin.bin';
}

export function fixedPathHint(key: string): string {
  return deviceState.drive ? fixedFilePath(deviceState.drive.label, key) : `E:/Fixed/${key}.bin`;
}

export type { RemoteEntry };
