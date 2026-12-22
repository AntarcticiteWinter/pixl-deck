/**
 * Pixl.js VFS-over-BLE protocol primitives.
 *
 * Wire format verified against solosky/pixl.js firmware sources:
 *   fw/application/src/mod/df/df_defines.h       (frame layout, 247 / 243 byte limits)
 *   fw/application/src/mod/df/df_proto_vfs.h     (command numbers 0x10..0x1A)
 *   fw/application/src/mod/df/df_proto_vfs.c     (payload layouts, chunk flag 0x8000)
 *   fw/application/src/mod/vfs/vfs.h             (mode flags, path limits)
 *   fw/application/src/mod/vfs/vfs_meta.h/.c     (meta TLV types)
 *   fw/application/src/mod/ble/ble_df_driver.c   (header is never echoed back on RX chunks)
 */

export const NUS_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
/** Host -> device writes (write / writeWithoutResponse) */
export const NUS_TX_CHAR_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
/** Device -> host notifications */
export const NUS_RX_CHAR_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

export const FRAME_HEADER_SIZE = 4;
/** ATT payload limit with firmware MTU 250 (247 bytes). */
export const DF_MAX_FRAME_LEN = 247;
export const DF_MAX_PAYLOAD_LEN = 243;
/** 0x15 payload starts with fileId, so max data bytes per write frame is 243 - 1 = 242. */
export const MAX_WRITE_CHUNK = DF_MAX_PAYLOAD_LEN - 1;

/**
 * Real-hardware verified MTU ladder (Mochi, MIT):
 *   242 data bytes -> 247 byte frame -> ATT MTU 250 (firmware max)
 *   177 data bytes -> 185 byte frame -> ATT MTU 185 (common macOS)
 *   15  data bytes ->  23 byte frame -> BLE minimum
 */
export const CHUNK_SIZE_LADDER = [242, 177, 15] as const;

/** 0x70 is unhandled by Pixl.js firmware: default handler echoes cmd with status 255. */
export const PROBE_CMD = 0x70;
export const PROBE_UNSUPPORTED_STATUS = 255;

export const CMD = {
  VERSION_INFO: 0x01,
  ENTER_DFU: 0x02,
  DRIVE_LIST: 0x10,
  DRIVE_FORMAT: 0x11,
  FILE_OPEN: 0x12,
  FILE_CLOSE: 0x13,
  FILE_READ: 0x14,
  FILE_WRITE: 0x15,
  DIR_READ: 0x16,
  DIR_CREATE: 0x17,
  REMOVE: 0x18,
  RENAME: 0x19,
  UPDATE_META: 0x1a,
} as const;

export const CMD_NAMES: Record<number, string> = {
  0x01: 'VERSION_INFO',
  0x02: 'ENTER_DFU',
  0x10: 'DRIVE_LIST',
  0x11: 'DRIVE_FORMAT',
  0x12: 'FILE_OPEN',
  0x13: 'FILE_CLOSE',
  0x14: 'FILE_READ',
  0x15: 'FILE_WRITE',
  0x16: 'DIR_READ',
  0x17: 'DIR_CREATE',
  0x18: 'REMOVE',
  0x19: 'RENAME',
  0x1a: 'UPDATE_META',
  0x70: 'MTU_PROBE',
};

export function cmdName(cmd: number): string {
  return CMD_NAMES[cmd] ?? `0x${cmd.toString(16)}`;
}

/**
 * Open flags from fw/application/src/mod/vfs/vfs.h (enum vfs_mode_t):
 *   APPEND = 1 << 0 = 0x01
 *   TRUNC  = 1 << 1 = 0x02
 *   CREATE = 1 << 2 = 0x04
 *   READONLY  = 1 << 3 = 0x08
 *   WRITEONLY = 1 << 4 = 0x10
 *
 * 0x12 firmware reads the flags with buff_get_u32() (df_proto_vfs.c:313),
 * NOT a single byte as the docs claim. We always send a full LE u32.
 */
export const VFS_MODE = {
  APPEND: 1 << 0,
  TRUNC: 1 << 1,
  CREATE: 1 << 2,
  READONLY: 1 << 3,
  WRITEONLY: 1 << 4,
} as const;

export const VFS_OPEN_READ = VFS_MODE.READONLY; // 0x00000008
/** CREATE | TRUNC | WRITEONLY — truncates an existing file, so never use without an existence check. */
export const VFS_OPEN_WRITE = VFS_MODE.CREATE | VFS_MODE.TRUNC | VFS_MODE.WRITEONLY; // 0x00000016

/** Firmware metadata TLV types (vfs_meta.h). */
export const META_TYPE = {
  NOTES: 1,
  FLAGS: 2,
  AMIIBO_ID: 3,
} as const;

export const META_FLAG = {
  HIDDEN: 1 << 0, // 0b0000_0001
  SYSTEM: 1 << 1,
  READONLY: 1 << 2,
} as const;

/** Documented NTAG215 dump sizes used by Pixl.js (docs/04-Using-Firmware.md). */
export const COMMON_NTAG215_SIZES = [532, 540, 572] as const;

/* ------------------------------- path limits ------------------------------ */

/** VFS_MAX_PATH_LEN (64 incl. NUL) minus "E:" drive label; validated by official web too. */
export const MAX_FILE_PATH_BYTES = 63;
export const MAX_FILE_NAME_BYTES = 47;
export const MAX_FOLDER_PATH_BYTES = 55;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8Encode(value: string): Uint8Array {
  return encoder.encode(value);
}

export function utf8Decode(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function utf8Length(value: string): number {
  return encoder.encode(value).length;
}

export function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Firmware string encoding: u16 little-endian byte length + UTF-8 bytes. */
export function encodeString(value: string): Uint8Array {
  const bytes = encoder.encode(value);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = bytes.length & 0xff;
  out[1] = (bytes.length >> 8) & 0xff;
  out.set(bytes, 2);
  return out;
}

export function encodeU32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

export function getBaseName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length === 0 ? '' : parts[parts.length - 1];
}

export class PathValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathValidationError';
  }
}

/** Mirrors official Pixl.js web validation and firmware VFS limits. */
export function validateRemotePath(path: string, kind: 'file' | 'folder'): void {
  if (!path || !/^[A-Za-z]:\//.test(path)) {
    throw new PathValidationError(`路径必须以盘符开头（如 E:/Fixed/...）：${path}`);
  }
  const limit = kind === 'folder' ? MAX_FOLDER_PATH_BYTES : MAX_FILE_PATH_BYTES;
  const len = utf8Length(path);
  if (len > limit) {
    throw new PathValidationError(`${kind === 'folder' ? '文件夹' : '文件'}路径为 ${len} 字节，超过上限 ${limit} 字节：${path}`);
  }
  const base = getBaseName(path);
  if (base && utf8Length(base) > MAX_FILE_NAME_BYTES) {
    throw new PathValidationError(`文件名超过 ${MAX_FILE_NAME_BYTES} 字节上限：${base}`);
  }
  if (base === '.' || base === '..' || path.includes('//')) {
    throw new PathValidationError(`非法路径：${path}`);
  }
}

/* ---------------------------------- frames --------------------------------- */

export interface FrameHeader {
  cmd: number;
  status: number;
  chunk: number;
}

export function buildFrame(cmd: number, payload: Uint8Array = new Uint8Array(), chunk = 0): Uint8Array {
  const frame = new Uint8Array(FRAME_HEADER_SIZE + payload.length);
  new DataView(frame.buffer).setUint8(0, cmd & 0xff);
  new DataView(frame.buffer).setUint8(1, 0);
  new DataView(frame.buffer).setUint16(2, chunk & 0xffff, true);
  frame.set(payload, FRAME_HEADER_SIZE);
  return frame;
}

export class ByteCursor {
  private readonly view: DataView;
  offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  remaining(): number {
    return this.bytes.length - this.offset;
  }

  u8(): number {
    if (this.remaining() < 1) throw new Error('协议解析失败：数据不足（u8）');
    return this.view.getUint8(this.offset++);
  }

  u16(): number {
    if (this.remaining() < 2) throw new Error('协议解析失败：数据不足（u16）');
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  u32(): number {
    if (this.remaining() < 4) throw new Error('协议解析失败：数据不足（u32）');
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  take(n: number): Uint8Array {
    if (n < 0 || this.remaining() < n) throw new Error('协议解析失败：数据不足（take）');
    const out = this.bytes.slice(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }

  string(): string {
    const len = this.u16();
    return utf8Decode(this.take(len));
  }
}

/* ------------------------------- error mapping ------------------------------ */

const VFS_ERRORS: Record<number, string> = {
  0: 'OK',
  1: '命令执行失败（文件/目录不存在或操作被拒绝）',
  [-1]: '设备错误',
  [-2]: '内存不足',
  [-3]: '文件末尾',
  [-4]: '对象已存在',
  [-5]: '名称过长',
  [-6]: '磁盘未找到',
  [-7]: '存储损坏',
  [-90]: '未找到',
  [-91]: '设备剩余空间不足',
  [-99]: '固件不支持该操作',
  255: '固件不支持当前报文',
};

export function signedStatus(status: number): number {
  return status > 127 ? status - 256 : status;
}

export function describeStatus(status: number): string {
  const signed = signedStatus(status);
  return VFS_ERRORS[signed] ?? `未知状态码 (status ${signed})`;
}

export class VfsCommandError extends Error {
  readonly cmd: number;
  readonly status: number;

  constructor(cmd: number, status: number) {
    super(`${cmdName(cmd)} 失败：${describeStatus(status)}`);
    this.name = 'VfsCommandError';
    this.cmd = cmd;
    this.status = status;
  }
}

/** Firmware has no distinct "not found" status for DIR_READ on a missing folder: it returns status 1. */
export function isMissingDirError(err: unknown): boolean {
  return err instanceof VfsCommandError && err.status === 1;
}

/* --------------------------------- metadata -------------------------------- */

export interface MetaInput {
  notes?: string;
  flags?: number;
  head?: number;
  tail?: number;
}

export interface DecodedMeta {
  flags: number;
  notes: string;
  head: number | null;
  tail: number | null;
}

/**
 * 0x1A meta payload body (the part AFTER the path string):
 *   [metaSize u8][TLV...]
 * TLV: type 1 notes [len u8][utf8], type 2 flags [u8], type 3 amiibo id [head u32 LE][tail u32 LE].
 * type 3 has NO length byte: verified against _ref_pixl/fw/application/src/mod/vfs/vfs_meta.c
 * (buff_put_u8(3); buff_put_u32(head); buff_put_u32(tail); meta[0] = size - 1) and
 * _ref_pixl/web/src/lib/pixl.proto.js write_meta() (tb.writeUint8(3); writeUint32; writeUint32;
 * bb.writeUint8(tb.remaining())). So for {head, tail}: [0x09][0x03][head LE][tail LE] = 10 bytes.
 * metaSize is the TLV byte count (does not include itself).
 */
export function encodeMeta(meta: MetaInput): Uint8Array {
  const parts: Uint8Array[] = [];
  if (meta.notes !== undefined && meta.notes.length > 0) {
    const bytes = utf8Encode(meta.notes);
    if (bytes.length > 90) throw new Error('备注超过 90 字节上限');
    parts.push(Uint8Array.of(META_TYPE.NOTES, bytes.length), bytes);
  }
  if (meta.flags !== undefined) {
    parts.push(Uint8Array.of(META_TYPE.FLAGS, meta.flags & 0xff));
  }
  if (meta.head !== undefined && meta.tail !== undefined) {
    const id = new Uint8Array(8);
    const view = new DataView(id.buffer);
    view.setUint32(0, meta.head >>> 0, true);
    view.setUint32(4, meta.tail >>> 0, true);
    parts.push(Uint8Array.of(META_TYPE.AMIIBO_ID), id);
  }
  const body = concatBytes(...parts);
  if (body.length > 127) throw new Error('元信息超过 127 字节上限');
  return concatBytes(Uint8Array.of(body.length), body);
}

export function decodeMeta(bytes: Uint8Array, metaSize: number): DecodedMeta {
  const meta: DecodedMeta = { flags: 0, notes: '', head: null, tail: null };
  if (metaSize <= 0) return meta;
  const end = Math.min(metaSize, bytes.length);
  let pos = 0;
  while (pos < end) {
    const type = bytes[pos++];
    if (type === META_TYPE.NOTES) {
      if (pos >= end) break;
      const len = bytes[pos++];
      if (pos + len > end) break;
      meta.notes = utf8Decode(bytes.slice(pos, pos + len));
      pos += len;
    } else if (type === META_TYPE.FLAGS) {
      if (pos >= end) break;
      meta.flags = bytes[pos++];
    } else if (type === META_TYPE.AMIIBO_ID) {
      if (pos + 8 > end) break;
      const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 8);
      meta.head = view.getUint32(0, true);
      meta.tail = view.getUint32(4, true);
      pos += 8;
    } else {
      // Unknown TLV: its length is unknown, stop safely.
      break;
    }
  }
  return meta;
}
