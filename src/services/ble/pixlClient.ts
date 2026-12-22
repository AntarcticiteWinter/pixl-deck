/**
 * Pixl.js BLE transport + VFS protocol client.
 *
 * Portions of the transport and MTU-probing logic are adapted from Mochi
 * (https://github.com/tasken/Mochi), Copyright 2026 Tasken, MIT License.
 * The original MIT notice is preserved in THIRD_PARTY_NOTICES.md.
 */

import {
  ByteCursor,
  CHUNK_SIZE_LADDER,
  CMD,
  cmdName,
  concatBytes,
  decodeMeta,
  encodeMeta,
  encodeString,
  encodeU32,
  describeStatus,
  FRAME_HEADER_SIZE,
  PROBE_CMD,
  VFS_OPEN_READ,
  VFS_OPEN_WRITE,
  VfsCommandError,
  validateRemotePath,
  utf8Length,
  MAX_FILE_NAME_BYTES,
  MAX_FILE_PATH_BYTES,
  getBaseName,
  buildFrame,
  NUS_RX_CHAR_UUID,
  NUS_SERVICE_UUID,
  NUS_TX_CHAR_UUID,
  COMMON_NTAG215_SIZES,
  type MetaInput,
} from './protocol';
import { AMIIBOLINK_DEVICE_NAME_PREFIX } from './amiibolink';
import type { DeviceInfo, DriveInfo, MetaUpdateResult, RemoteEntry } from './types';

const COMMAND_TIMEOUT_MS = 15_000;
const FORMAT_TIMEOUT_MS = 60_000;
const REMOVE_TIMEOUT_MS = 30_000;
const RENAME_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 3_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

export interface RawResponse {
  cmd: number;
  status: number;
  payload: Uint8Array;
}

interface PendingCommand {
  cmd: number;
  resolve: (response: RawResponse) => void;
  reject: (error: Error) => void;
  armTimer: () => void;
  onTimeout: () => void;
}

interface ClientHooks {
  onLog?: (line: string) => void;
  onDisconnected?: (reason: string) => void;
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

export class PixlBleClient {
  private device: BluetoothDevice | null = null;
  private txChar: TxCharacteristic | null = null;
  private rxChar: BluetoothRemoteGATTCharacteristic | null = null;

  /** Per-frame serial queue; commands run strictly one at a time. */
  private queue: Promise<void> = Promise.resolve();
  private pending: PendingCommand | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped on reset so tasks queued on an old session can never touch a new one. */
  private session = 0;

  private chunking = false;
  private rxParts: Uint8Array[] = [];
  private rxBytes = 0;
  private rxSeq = -1;

  private maxChunkSizeValue: number = CHUNK_SIZE_LADDER[0];
  private lastProbeRejections: string[] = [];
  private expectErrorResponses = false;
  private intentionalDisconnect = false;
  private disconnectEventBound = false;

  hooks: ClientHooks = {};

  private readonly onNotificationBound = (event: Event) => this.onNotification(event);
  private readonly onDisconnectBound = () => this.onDisconnect();

  get connected(): boolean {
    return Boolean(this.device && this.txChar && this.device.gatt?.connected);
  }

  get maxChunkSize(): number {
    return this.maxChunkSizeValue;
  }

  private log(message: string): void {
    console.debug(`[BLE] ${message}`);
    this.hooks.onLog?.(message);
  }

  /* ------------------------------- connection ------------------------------ */

  /**
   * IMPORTANT: navigator.bluetooth.requestDevice() is invoked synchronously as the
   * first statement, before any await, so it stays inside the user click gesture.
   *
   * Accepts an optional pre-requested device (smart routing): the picker also lists
   * AmiiboLink-mode devices; the caller decides which channel to use by device.name.
   */
  async connect(existing?: BluetoothDevice): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.bluetooth) {
      throw new Error('当前浏览器不支持 Web Bluetooth');
    }
    const device =
      existing ??
      (await navigator.bluetooth.requestDevice({
        filters: [{ services: [NUS_SERVICE_UUID] }, { namePrefix: AMIIBOLINK_DEVICE_NAME_PREFIX }],
        optionalServices: [NUS_SERVICE_UUID],
      }));
    await this.setupGatt(device);
  }

  private async setupGatt(device: BluetoothDevice): Promise<void> {
    if (!device.gatt) throw new Error('设备不提供 GATT 服务');
    this.detachCurrentDevice();
    this.resetTransport('重新连接');

    // Right after an app switch / sleep / prior disconnect the peripheral often accepts
    // gatt.connect() but drops before service discovery completes. Retry a few times.
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        if (!device.gatt.connected) await device.gatt.connect();
        const server = device.gatt;
        const service = await server.getPrimaryService(NUS_SERVICE_UUID);
        const tx = (await service.getCharacteristic(NUS_TX_CHAR_UUID)) as TxCharacteristic;
        const rx = await service.getCharacteristic(NUS_RX_CHAR_UUID);
        await rx.startNotifications();
        rx.addEventListener('characteristicvaluechanged', this.onNotificationBound);
        this.device = device;
        device.addEventListener('gattserverdisconnected', this.onDisconnectBound);
        this.disconnectEventBound = true;
        this.txChar = tx;
        this.rxChar = rx;
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        const message = errorMessage(err);
        const dropped = message.includes('disconnected') || message.includes('Cannot retrieve');
        if (!dropped) {
          this.cleanupGattOnly();
          throw new Error(`初始化 NUS 服务失败：${errorMessage(err)}`);
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
        try {
          if (device.gatt.connected) device.gatt.disconnect();
        } catch {
          /* ignore */
        }
      }
    }
    if (lastError) {
      throw new Error(
        `初始化 NUS 服务失败：${errorMessage(lastError)}；设备可能刚切换应用 / 休眠或离开范围 —— ` +
          '请在 OLED 上重新进入目标应用并保持亮屏后再连接（网页已自动重试 3 次）',
      );
    }

    this.log(`已连接 ${device.name || 'Pixl.js'}`);

    // Housekeeping: close a dangling file handle from a previous session, then probe MTU.
    const savedLog = this.hooks.onLog;
    this.hooks.onLog = undefined;
    this.expectErrorResponses = true;
    try {
      try {
        await this.send(CMD.FILE_CLOSE, Uint8Array.of(0), 3_000);
      } catch {
        // No file was open — expected error / timeout is harmless.
      }
      await this.negotiateChunkSize();
    } finally {
      this.expectErrorResponses = false;
      this.hooks.onLog = savedLog;
    }
    this.log(`单帧写入数据上限：${this.maxChunkSizeValue}B`);
    if (this.lastProbeRejections.length > 0) {
      this.log(`MTU 探测降级记录：${this.lastProbeRejections.join('；')}`);
    }
  }

  /**
   * 0x70 is not registered by firmware (only 0x01/0x02/0x10..0x1A exist), so the default
   * handler echoes the frame back with status 255. Any response with cmd 0x70 is a valid
   * probe answer; a write failure / timeout means the frame is too large for this ATT MTU.
   */
  private async negotiateChunkSize(): Promise<void> {
    const rejections: string[] = [];
    this.lastProbeRejections = rejections;
    for (const chunk of CHUNK_SIZE_LADDER) {
      try {
        // +1 mirrors the fileId byte of FILE_WRITE so the probed frame equals a real upload frame.
        const response = await this.send(PROBE_CMD, new Uint8Array(chunk + 1), PROBE_TIMEOUT_MS);
        if (response.cmd !== PROBE_CMD) {
          throw new Error(`意外响应 0x${response.cmd.toString(16)}`);
        }
        // status 255 (unsupported command) is the expected, legal probe response.
        this.maxChunkSizeValue = chunk;
        this.log(`MTU 探测通过：${chunk}B 数据分片（status=${response.status}）`);
        return;
      } catch (err) {
        if (!this.txChar) {
          throw new Error('MTU 探测期间连接已断开');
        }
        const reason = errorMessage(err);
        rejections.push(`${chunk}B（${reason}）`);
        this.log(`MTU 探测降级：${chunk}B 失败（${reason}）`);
      }
    }
    this.maxChunkSizeValue = CHUNK_SIZE_LADDER[CHUNK_SIZE_LADDER.length - 1];
    this.log(`MTU 探测全部降级，使用最小分片 ${this.maxChunkSizeValue}B`);
  }

  disconnect(): void {
    const device = this.device;
    if (!device) {
      this.resetTransport('已断开连接');
      return;
    }
    this.intentionalDisconnect = true;
    this.detachCurrentDevice();
    try {
      if (device.gatt?.connected) device.gatt.disconnect();
    } catch {
      /* ignore */
    }
    this.resetTransport('已断开连接');
    this.intentionalDisconnect = false;
    this.hooks.onDisconnected?.('已断开连接');
  }

  private onDisconnect(): void {
    const intentional = this.intentionalDisconnect;
    this.intentionalDisconnect = false;
    const reason = intentional ? '已断开连接' : '设备连接已断开';
    this.resetTransport(reason);
    if (!intentional) {
      this.log('设备连接已断开，指令队列已复位');
    }
    this.hooks.onDisconnected?.(reason);
  }

  private detachCurrentDevice(): void {
    if (this.rxChar) {
      try {
        this.rxChar.removeEventListener('characteristicvaluechanged', this.onNotificationBound);
      } catch {
        /* ignore */
      }
    }
    if (this.device && this.disconnectEventBound) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this.onDisconnectBound);
      } catch {
        /* ignore */
      }
    }
    this.disconnectEventBound = false;
  }

  private cleanupGattOnly(): void {
    this.detachCurrentDevice();
    const device = this.device;
    this.txChar = null;
    this.rxChar = null;
    this.device = null;
    if (device?.gatt?.connected) {
      try {
        device.gatt.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  private resetTransport(reason: string): void {
    this.session += 1;
    this.detachCurrentDevice();
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      pending.reject(new Error(reason));
    }
    this.txChar = null;
    this.rxChar = null;
    this.device = null;
    this.queue = Promise.resolve();
    this.resetReassembly();
  }

  private resetReassembly(): void {
    this.chunking = false;
    this.rxParts = [];
    this.rxBytes = 0;
    this.rxSeq = -1;
  }

  /* --------------------------------- queue --------------------------------- */

  private send(cmd: number, payload: Uint8Array, timeoutMs = COMMAND_TIMEOUT_MS): Promise<RawResponse> {
    const session = this.session;
    const run = () => this.performCommand(cmd, payload, timeoutMs, session);
    const result = this.queue.then(run);
    // Chain must never hold a rejection, otherwise one failure poisons all later commands.
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async request(cmd: number, payload: Uint8Array = new Uint8Array(), timeoutMs = COMMAND_TIMEOUT_MS): Promise<RawResponse> {
    const response = await this.send(cmd, payload, timeoutMs);
    if (response.status !== 0) {
      throw new VfsCommandError(cmd, response.status);
    }
    return response;
  }

  private performCommand(cmd: number, payload: Uint8Array, timeoutMs: number, session: number): Promise<RawResponse> {
    if (!this.txChar || session !== this.session) {
      return Promise.reject(new Error('设备未连接'));
    }
    const size = FRAME_HEADER_SIZE + payload.length;
    if (size > 247) {
      return Promise.reject(new Error(`请求帧 ${size}B 超过 247B 上限`));
    }
    const name = cmdName(cmd);
    this.log(`→ ${name}${payload.length > 0 ? ` (${payload.length}B)` : ''}`);

    return new Promise<RawResponse>((resolve, reject) => {
      const pending: PendingCommand = {
        cmd,
        resolve,
        reject,
        armTimer: () => {
          if (this.pendingTimer !== null) clearTimeout(this.pendingTimer);
          this.pendingTimer = setTimeout(() => pending.onTimeout(), timeoutMs);
        },
        onTimeout: () => {
          if (this.pending !== pending) return;
          this.pending = null;
          this.pendingTimer = null;
          // Drop any half-assembled response; the GATT link itself may still be alive.
          this.resetReassembly();
          const err = new Error(`${name} 超时（${timeoutMs}ms 无响应）`);
          console.warn('[BLE]', err.message);
          reject(err);
        },
      };
      this.pending = pending;

      this.writeFrame(buildFrame(cmd, payload, 0))
        .then(() => {
          if (this.pending !== pending) return;
          pending.armTimer();
        })
        .catch((err: unknown) => {
          if (this.pending === pending) {
            this.pending = null;
            if (this.pendingTimer !== null) {
              clearTimeout(this.pendingTimer);
              this.pendingTimer = null;
            }
          }
          console.warn('[BLE]', `写入失败（${name}）：${errorMessage(err)}`);
          reject(new Error(`写入失败（${name}）：${errorMessage(err)}`));
        });
    });
  }

  private writeFrame(frame: Uint8Array): Promise<void> {
    const c = this.txChar;
    if (!c) return Promise.reject(new Error('设备未连接'));
    if (c.properties?.writeWithoutResponse && typeof c.writeValueWithoutResponse === 'function') {
      return c.writeValueWithoutResponse(frame);
    }
    if (typeof c.writeValueWithResponse === 'function') {
      return c.writeValueWithResponse(frame);
    }
    if (typeof c.writeValue === 'function') {
      return c.writeValue(frame);
    }
    return Promise.reject(new Error('TX 特征不支持写入'));
  }

  /* ---------------------------- notifications ----------------------------- */

  private onNotification(event: Event): void {
    if (!this.pending) return;
    try {
      const target = event.target as BluetoothRemoteGATTCharacteristic;
      const dv = target.value;
      if (!dv) return;
      const incoming = new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));
      if (incoming.length < FRAME_HEADER_SIZE) return;

      const chunk = incoming[2] | (incoming[3] << 8);
      const hasMore = (chunk & 0x8000) !== 0;
      const seq = chunk & 0x7fff;

      if (hasMore) {
        if (!this.chunking) {
          if (seq !== 0) {
            console.warn('[BLE]', `丢弃无上下文的分片 ${seq}`);
            return;
          }
          this.rxParts = [incoming];
          this.rxBytes = incoming.length;
          this.rxSeq = 0;
          this.chunking = true;
        } else {
          if (seq !== this.rxSeq + 1) {
            this.failReassembly(`RX 分片序号错误：收到 ${seq}，期望 ${this.rxSeq + 1}`);
            return;
          }
          if (this.rxBytes + incoming.length > MAX_RESPONSE_BYTES) {
            this.failReassembly(`RX 响应超过 ${MAX_RESPONSE_BYTES} 字节上限`);
            return;
          }
          this.rxParts.push(incoming.slice(FRAME_HEADER_SIZE));
          this.rxBytes += incoming.length - FRAME_HEADER_SIZE;
          this.rxSeq = seq;
        }
        this.pending.armTimer();
        return;
      }

      let frame = incoming;
      if (this.chunking) {
        if (seq !== this.rxSeq + 1) {
          this.failReassembly(`RX 末分片序号错误：收到 ${seq}，期望 ${this.rxSeq + 1}`);
          return;
        }
        this.rxParts.push(incoming.slice(FRAME_HEADER_SIZE));
        frame = concatBytes(...this.rxParts);
        this.rxParts = [];
        this.rxBytes = 0;
        this.rxSeq = -1;
        this.chunking = false;
      }

      const response: RawResponse = {
        cmd: frame[0],
        status: frame[1],
        payload: frame.slice(FRAME_HEADER_SIZE),
      };
      const p = this.pending;

      if (response.cmd === PROBE_CMD && p.cmd !== PROBE_CMD) {
        // Late echo of a probe that already timed out; keep waiting for the real command.
        this.log('忽略迟到的 0x70 探测回包');
        return;
      }

      if (this.pendingTimer !== null) {
        clearTimeout(this.pendingTimer);
        this.pendingTimer = null;
      }
      this.pending = null;

      if (!this.expectErrorResponses && response.status !== 0 && response.cmd !== PROBE_CMD) {
        console.debug('[BLE]', `${cmdName(response.cmd)} 返回非零状态 ${response.status}：${describeStatus(response.status)}`);
      }

      if (response.cmd !== p.cmd) {
        p.reject(new Error(`响应命令不匹配：期望 0x${p.cmd.toString(16)}，收到 0x${response.cmd.toString(16)}`));
        return;
      }
      p.resolve(response);
    } catch (err) {
      this.failReassembly(`通知解析失败：${errorMessage(err)}`);
    }
  }

  private failReassembly(message: string): void {
    this.resetReassembly();
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      const err = new Error(message);
      console.warn('[BLE]', message);
      pending.reject(err);
    }
  }

  /* ------------------------------- commands -------------------------------- */

  async getVersion(): Promise<DeviceInfo> {
    const r = await this.request(CMD.VERSION_INFO);
    const c = new ByteCursor(r.payload);
    const version = c.remaining() >= 2 ? c.string() : '';
    const bleAddress = c.remaining() >= 2 ? c.string() : '';
    const board = c.remaining() >= 2 ? c.string() : '';
    const flashId = c.remaining() >= 2 ? c.string() : '';
    const build = c.remaining() >= 2 ? c.string() : '';
    return {
      version,
      bleAddress,
      ...(board ? { board } : {}),
      ...(flashId ? { flashId } : {}),
      ...(build ? { build } : {}),
      maxChunkSize: this.maxChunkSizeValue,
    };
  }

  async listDrives(): Promise<DriveInfo[]> {
    const r = await this.request(CMD.DRIVE_LIST);
    const c = new ByteCursor(r.payload);
    if (c.remaining() < 1) return [];
    const count = c.u8();
    const drives: DriveInfo[] = [];
    for (let i = 0; i < count; i += 1) {
      // Firmware's 0x10 payload has no per-entry length prefix; stop safely on truncation.
      if (c.remaining() < 2) break;
      try {
        const status = c.u8();
        const label = String.fromCharCode(c.u8());
        const name = c.string();
        const totalBytes = c.u32();
        const freeBytes = c.u32();
        drives.push({ status, available: status === 0, label, name, totalBytes, freeBytes });
      } catch (err) {
        console.warn('[BLE] 解析磁盘列表条目失败，已停止解析', err);
        break;
      }
    }
    return drives;
  }

  async listDir(path: string): Promise<RemoteEntry[]> {
    validateRemotePath(path, 'folder');
    const r = await this.request(CMD.DIR_READ, encodeString(path));
    const c = new ByteCursor(r.payload);
    const entries: RemoteEntry[] = [];
    while (c.remaining() >= 8) {
      const offset = c.offset;
      const nameLen = r.payload[offset] | (r.payload[offset + 1] << 8);
      // 2 name_len + name + 4 size + 1 type + 1 meta_len
      if (c.remaining() < 2 + nameLen + 4 + 1 + 1) break;
      const name = c.string();
      const size = c.u32();
      const typeByte = c.u8();
      const metaSize = c.u8();
      if (c.remaining() < metaSize) break;
      const metaBytes = c.take(metaSize);
      const decoded = decodeMeta(metaBytes, metaSize);
      entries.push({
        name,
        size,
        type: typeByte === 1 ? 'dir' : 'file',
        meta: { flags: decoded.flags, notes: decoded.notes, head: decoded.head, tail: decoded.tail },
      });
    }
    return entries;
  }

  async createDir(path: string): Promise<void> {
    validateRemotePath(path, 'folder');
    await this.request(CMD.DIR_CREATE, encodeString(path));
  }

  async removePath(path: string): Promise<void> {
    validateRemotePath(path, 'folder');
    await this.request(CMD.REMOVE, encodeString(path), REMOVE_TIMEOUT_MS);
  }

  async renamePath(oldPath: string, newPath: string): Promise<void> {
    await this.request(
      CMD.RENAME,
      concatBytes(encodeString(oldPath), encodeString(newPath)),
      RENAME_TIMEOUT_MS,
    );
  }

  async formatDrive(label: string): Promise<void> {
    await this.request(CMD.DRIVE_FORMAT, Uint8Array.of(label.charCodeAt(0)), FORMAT_TIMEOUT_MS);
  }

  async openFile(path: string, mode: 'r' | 'w'): Promise<number> {
    const flags = mode === 'r' ? VFS_OPEN_READ : VFS_OPEN_WRITE;
    // Firmware reads flags as u32 LE (df_proto_vfs.c:313); send the full 4 bytes.
    const payload = concatBytes(encodeString(path), encodeU32(flags));
    const r = await this.request(CMD.FILE_OPEN, payload);
    const c = new ByteCursor(r.payload);
    return c.remaining() >= 1 ? c.u8() : 0;
  }

  async closeFile(fileId: number): Promise<void> {
    await this.request(CMD.FILE_CLOSE, Uint8Array.of(fileId));
  }

  async writeFileChunk(fileId: number, chunk: Uint8Array): Promise<void> {
    if (chunk.length > this.maxChunkSizeValue) {
      throw new Error(`写入分片 ${chunk.length}B 超过当前协商上限 ${this.maxChunkSizeValue}B`);
    }
    // Each frame is its own request/response: chunk field stays 0 so firmware replies after every chunk.
    await this.request(CMD.FILE_WRITE, concatBytes(Uint8Array.of(fileId), chunk));
  }

  async readFileData(path: string): Promise<Uint8Array> {
    validateRemotePath(path, 'file');
    const fileId = await this.openFile(path, 'r');
    try {
      const r = await this.request(CMD.FILE_READ, Uint8Array.of(fileId));
      return r.payload;
    } finally {
      await this.closeFile(fileId).catch(() => undefined);
    }
  }

  async writeFileData(
    path: string,
    data: Uint8Array,
    onProgress?: (written: number, total: number) => void,
    chunkSizeOverride?: number,
  ): Promise<void> {
    validateRemotePath(path, 'file');
    const base = getBaseName(path);
    if (utf8Length(base) > MAX_FILE_NAME_BYTES || utf8Length(path) > MAX_FILE_PATH_BYTES) {
      throw new Error('远程路径超过固件长度限制');
    }
    const effectiveChunk = Math.min(chunkSizeOverride ?? this.maxChunkSizeValue, this.maxChunkSizeValue);
    const total = data.length;
    const fileId = await this.openFile(path, 'w');
    let failure: Error | null = null;
    try {
      let offset = 0;
      while (offset < total) {
        const end = Math.min(offset + effectiveChunk, total);
        await this.writeFileChunk(fileId, data.subarray(offset, end));
        offset = end;
        onProgress?.(offset, total);
      }
      if (total === 0) onProgress?.(0, 0);
    } catch (err) {
      failure = err instanceof Error ? err : new Error(String(err));
    } finally {
      // Always attempt 0x13 on any mid-transfer failure so the firmware never leaks the single file handle.
      try {
        await this.closeFile(fileId);
      } catch (err) {
        if (!failure) failure = err instanceof Error ? err : new Error(String(err));
      }
    }
    if (failure) throw failure;
  }

  async updateMeta(path: string, meta: MetaInput): Promise<MetaUpdateResult> {
    try {
      validateRemotePath(path, 'file');
      const payload = concatBytes(encodeString(path), encodeMeta(meta));
      const r = await this.send(CMD.UPDATE_META, payload);
      return {
        ok: r.status === 0,
        status: r.status,
        ...(r.status !== 0 ? { error: describeStatus(r.status) } : {}),
      };
    } catch (err) {
      return { ok: false, status: -1, error: errorMessage(err) };
    }
  }
}

export { COMMON_NTAG215_SIZES, CMD };
