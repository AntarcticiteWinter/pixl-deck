/**
 * Web Bluetooth transport for Pixl.js AmiiboLink emulation mode + an in-memory Demo
 * implementation. No firmware code is copied; protocol framing lives in amiibolink.ts.
 */
import {
  AMIIBOLINK_DEVICE_NAME_PREFIX,
  AmiibolinkTimeoutError,
  AmiibolinkTransportError,
  AmiibolinkWriter,
  type AmiibolinkDeviceInfo,
  totalVersionReplyLengthV1,
} from './amiibolink';
import { NUS_RX_CHAR_UUID, NUS_SERVICE_UUID, NUS_TX_CHAR_UUID } from './protocol';
import { SerialMutex } from './mutex';

export interface DirectLinkHooks {
  onLog?: (line: string) => void;
  onDisconnected?: (reason: string) => void;
}

export type DirectLinkKind = 'ble' | 'demo';

export interface DirectLinkClient {
  readonly kind: DirectLinkKind;
  readonly connected: boolean;
  readonly info: AmiibolinkDeviceInfo | null;
  hooks: DirectLinkHooks;
  /** Must invoke navigator.bluetooth.requestDevice synchronously before any await (BLE impl). */
  connect(existing?: BluetoothDevice): Promise<AmiibolinkDeviceInfo>;
  disconnect(): Promise<void>;
  writeDump(dump: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void>;
}

interface FlexibleWriteCharacteristic {
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
}

type TxCharacteristic = BluetoothRemoteGATTCharacteristic & FlexibleWriteCharacteristic;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const ROUND_TRIP_TIMEOUT_MS = 5_000;
const V2_REPLY_BYTES = 36; // sizeof(link_data_t) = 4 + 32 (device always sends the full struct)

interface PendingRoundTrip {
  resolve: (raw: Uint8Array) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class AmiibolinkBleClient implements DirectLinkClient {
  readonly kind = 'ble' as const;
  hooks: DirectLinkHooks = {};

  private device: BluetoothDevice | null = null;
  private tx: TxCharacteristic | null = null;
  private rx: BluetoothRemoteGATTCharacteristic | null = null;
  private connectedFlag = false;
  private intentionalDisconnect = false;

  private writer: AmiibolinkWriter | null = null;
  private deviceInfo: AmiibolinkDeviceInfo | null = null;

  private pending: PendingRoundTrip | null = null;
  private rxBuf = new Uint8Array(0);
  /** 'sniff' until the first version reply classifies V1 (2-byte cmds) vs V2 (36-byte struct). */
  private replyMode: 'sniff' | 'v1' | 'v2' = 'sniff';
  private readonly exchangeMutex = new SerialMutex();

  private readonly onNotifyBound = (event: Event) => this.onNotification(event);
  private readonly onDisconnectBound = () => this.onGattDisconnected();

  get connected(): boolean {
    return this.connectedFlag;
  }

  get info(): AmiibolinkDeviceInfo | null {
    return this.deviceInfo;
  }

  private log(message: string): void {
    console.debug(`[AmiiboLink] ${message}`);
    this.hooks.onLog?.(message);
  }

  /**
   * IMPORTANT: requestDevice() is called synchronously as the first statement so the
   * browser chooser opens inside the user's click gesture.
   * Accepts an optional pre-requested device (smart routing from the unified picker).
   */
  async connect(existing?: BluetoothDevice): Promise<AmiibolinkDeviceInfo> {
    if (typeof navigator === 'undefined' || !navigator.bluetooth) {
      throw new Error('当前浏览器不支持 Web Bluetooth');
    }
    const device =
      existing ??
      (await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: AMIIBOLINK_DEVICE_NAME_PREFIX }],
        optionalServices: [NUS_SERVICE_UUID],
      }));
    await this.setupGatt(device);

    const writer = new AmiibolinkWriter((packet) => this.exchange(packet));
    try {
      const info = await writer.detect();
      this.writer = writer;
      this.deviceInfo = info;
      this.log(`已连接 ${device.name || 'amiibolink'} · 协议 V${info.protocol} · 固件 ${info.firmware}`);
      return info;
    } catch (err) {
      this.cleanupAfterFailedConnect();
      throw this.describeConnectError(err);
    }
  }

  private describeConnectError(err: unknown): Error {
    if (err instanceof AmiibolinkTimeoutError) {
      return new Error(
        '设备没有响应 AmiiboLink 协议：请确认 Pixl.js OLED 已进入 AmiiboLink 应用并保持亮屏；' +
          '若「兼容模式」选的是 AmiLoop，请改为 V1 或 V2。',
      );
    }
    return err instanceof Error ? err : new Error(String(err));
  }

  private async setupGatt(device: BluetoothDevice): Promise<void> {
    if (!device.gatt) throw new Error('设备不提供 GATT 服务');
    let lastError: unknown = null;
    // Right after an app switch / sleep / prior disconnect the peripheral often accepts
    // gatt.connect() but drops before service discovery completes. Retry a few times:
    // each attempt re-establishes GATT, rediscovers NUS and (on success) wires notifications.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        if (!device.gatt.connected) await device.gatt.connect();
        const server = device.gatt;
        const service = await server.getPrimaryService(NUS_SERVICE_UUID);
        const tx = (await service.getCharacteristic(NUS_TX_CHAR_UUID)) as TxCharacteristic;
        const rx = await service.getCharacteristic(NUS_RX_CHAR_UUID);
        await rx.startNotifications();
        rx.addEventListener('characteristicvaluechanged', this.onNotifyBound);
        this.device = device;
        device.addEventListener('gattserverdisconnected', this.onDisconnectBound);
        this.tx = tx;
        this.rx = rx;
        this.connectedFlag = true;
        this.replyMode = 'sniff';
        this.rxBuf = new Uint8Array(0);
        return;
      } catch (err) {
        lastError = err;
        const message = errorMessage(err);
        const dropped = message.includes('disconnected') || message.includes('Cannot retrieve');
        if (!dropped) {
          this.cleanupAfterFailedConnect();
          throw new Error(`初始化 NUS 服务失败：${errorMessage(err)}`);
        }
        // Device is still settling — give it a moment, then reconnect from scratch.
        await delay(450 * (attempt + 1));
        try {
          if (device.gatt.connected) device.gatt.disconnect();
        } catch {
          /* ignore */
        }
      }
    }
    throw new Error(
      `初始化 NUS 服务失败：${errorMessage(lastError)}；设备可能刚切换应用 / 休眠或离开范围 —— ` +
        '请在 OLED 上重新进入 AmiiboLink 并保持亮屏后再连接（网页已自动重试 3 次）',
    );
  }

  private cleanupAfterFailedConnect(): void {
    const device = this.device;
    this.resetTransport('连接初始化失败');
    try {
      if (device?.gatt?.connected) device.gatt.disconnect();
    } catch {
      /* ignore */
    }
  }

  async disconnect(): Promise<void> {
    this.intentionalDisconnect = true;
    const device = this.device;
    this.resetTransport('已断开 AmiiboLink');
    try {
      if (device?.gatt?.connected) device.gatt.disconnect();
    } catch {
      /* ignore */
    }
    this.intentionalDisconnect = false;
  }

  private onGattDisconnected(): void {
    const intentional = this.intentionalDisconnect;
    this.intentionalDisconnect = false;
    const reason = intentional ? '已断开 AmiiboLink' : 'AmiiboLink 连接已断开';
    this.resetTransport(reason);
    if (!intentional) {
      this.log('设备连接已断开');
      this.hooks.onDisconnected?.(reason);
    }
  }

  private resetTransport(reason: string): void {
    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    }
    if (this.rx) {
      try {
        this.rx.removeEventListener('characteristicvaluechanged', this.onNotifyBound);
      } catch {
        /* ignore */
      }
    }
    if (this.device) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this.onDisconnectBound);
      } catch {
        /* ignore */
      }
    }
    this.device = null;
    this.tx = null;
    this.rx = null;
    this.connectedFlag = false;
    this.writer = null;
    this.deviceInfo = null;
    this.rxBuf = new Uint8Array(0);
    this.replyMode = 'sniff';
  }

  private exchange(packet: Uint8Array): Promise<Uint8Array> {
    return this.exchangeMutex.run(() => this.roundTrip(packet));
  }

  private roundTrip(packet: Uint8Array): Promise<Uint8Array> {
    if (!this.connectedFlag || !this.tx) {
      return Promise.reject(new AmiibolinkTransportError('AmiiboLink 设备未连接'));
    }
    return new Promise<Uint8Array>((resolve, reject) => {
      this.rxBuf = new Uint8Array(0);
      const timer = setTimeout(() => {
        if (this.pending?.timer !== timer) return;
        this.pending = null;
        this.rxBuf = new Uint8Array(0);
        reject(new AmiibolinkTimeoutError('等待 AmiiboLink 响应超时'));
      }, ROUND_TRIP_TIMEOUT_MS);
      const pending: PendingRoundTrip = {
        resolve,
        reject,
        timer,
      };
      this.pending = pending;

      this.writeRaw(packet).catch((err: unknown) => {
        if (this.pending !== pending) return;
        this.pending = null;
        clearTimeout(timer);
        this.rxBuf = new Uint8Array(0);
        reject(new AmiibolinkTransportError(`写入 AmiiboLink 失败：${errorMessage(err)}`));
      });
    });
  }

  private writeRaw(packet: Uint8Array): Promise<void> {
    const tx = this.tx;
    if (!tx) return Promise.reject(new Error('设备未连接'));
    if (tx.writeValueWithoutResponse) return tx.writeValueWithoutResponse(packet);
    if (tx.writeValueWithResponse) return tx.writeValueWithResponse(packet);
    if (tx.writeValue) return tx.writeValue(packet);
    return Promise.reject(new Error('TX 特征不支持写入'));
  }

  private onNotification(event: Event): void {
    const pending = this.pending;
    if (!pending) return;
    try {
      const target = event.target as BluetoothRemoteGATTCharacteristic;
      const dv = target.value;
      if (!dv) return;
      const incoming = new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));
      if (incoming.length === 0) return;
      const merged = new Uint8Array(this.rxBuf.length + incoming.length);
      merged.set(this.rxBuf, 0);
      merged.set(incoming, this.rxBuf.length);
      this.rxBuf = merged;
      if (this.rxBuf.length > 512) {
        this.failPending('AmiiboLink 响应异常过长');
        return;
      }
      const completeLength = this.completeLength();
      if (completeLength === null) return;
      const reply = this.rxBuf.slice(0, completeLength);
      this.rxBuf = new Uint8Array(0);
      this.pending = null;
      clearTimeout(pending.timer);
      pending.resolve(reply);
    } catch (err) {
      this.failPending(`解析 AmiiboLink 通知失败：${errorMessage(err)}`);
    }
  }

  /** Returns the expected reply length once enough bytes arrived, else null. */
  private completeLength(): number | null {
    const buf = this.rxBuf;
    if (this.replyMode === 'sniff') {
      // Real firmware echoes the command u16 little-endian, so the plaintext V1 version
      // reply starts with the byte-swapped magic `b2 a2` (totalVersionReplyLengthV1
      // accepts both orders). V1 replies are at most 11+20 = 31 bytes, so any sniffed
      // buffer reaching V2_REPLY_BYTES can only be a V2 link_data_t packet.
      if (buf.length >= V2_REPLY_BYTES) {
        const v1Len = totalVersionReplyLengthV1(buf);
        const looksV1 = v1Len !== null && v1Len < V2_REPLY_BYTES;
        this.replyMode = looksV1 ? 'v1' : 'v2';
        if (looksV1 && v1Len !== null) return v1Len;
        return V2_REPLY_BYTES;
      }
      const v1Len = totalVersionReplyLengthV1(buf);
      if (v1Len !== null && buf.length >= v1Len) {
        this.replyMode = 'v1';
        return v1Len;
      }
      return null;
    }
    const need = this.replyMode === 'v2' ? V2_REPLY_BYTES : 2;
    return buf.length >= need ? need : null;
  }

  private failPending(message: string): void {
    const pending = this.pending;
    this.pending = null;
    this.rxBuf = new Uint8Array(0);
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new AmiibolinkTransportError(message));
    }
  }

  async writeDump(dump: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void> {
    if (!this.connectedFlag || !this.writer) {
      throw new AmiibolinkTransportError('AmiiboLink 直刷尚未连接');
    }
    await this.writer.writeDump(dump, onProgress);
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** In-memory simulated AmiiboLink device for Demo mode (no Web Bluetooth needed). */
export class DemoAmiibolinkClient implements DirectLinkClient {
  readonly kind = 'demo' as const;
  hooks: DirectLinkHooks = {};
  private connectedFlag = false;
  private infoValue: AmiibolinkDeviceInfo | null = null;
  lastDump: Uint8Array | null = null;

  get connected(): boolean {
    return this.connectedFlag;
  }

  get info(): AmiibolinkDeviceInfo | null {
    return this.infoValue;
  }

  async connect(): Promise<AmiibolinkDeviceInfo> {
    await delay(360);
    this.connectedFlag = true;
    this.infoValue = { protocol: 1, firmware: '1.2.1.33 (Demo)', mode: 3, deviceId: 'de:mo:00:01' };
    this.hooks.onLog?.('Demo AmiiboLink 已连接（模拟 V1 协议 · 读写模式）');
    return this.infoValue;
  }

  async disconnect(): Promise<void> {
    if (!this.connectedFlag) return;
    this.connectedFlag = false;
    this.infoValue = null;
    this.hooks.onLog?.('Demo AmiiboLink 已断开');
  }

  async writeDump(dump: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void> {
    if (!this.connectedFlag) throw new AmiibolinkTransportError('Demo AmiiboLink 未连接');
    if (!(dump instanceof Uint8Array) || dump.length !== 540) {
      throw new AmiibolinkTransportError(`直刷仅支持 540 字节卡数据（收到 ${dump?.length ?? 0}B）`);
    }
    let offset = 0;
    while (offset < dump.length) {
      await delay(110);
      offset = Math.min(offset + 150, dump.length);
      onProgress?.(offset, dump.length);
    }
    this.lastDump = dump.slice();
    const uid = Array.from(dump.slice(0, 7), (b) => b.toString(16).padStart(2, '0')).join(':');
    this.hooks.onLog?.(`Demo 已直刷 540B 到模拟读写槽（UID ${uid}）`);
  }
}
