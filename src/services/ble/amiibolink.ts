/**
 * Pixl.js "AmiiboLink" BLE emulation protocol (read-write / NTAG slot).
 *
 * Protocol facts verified against solosky/pixl.js firmware sources:
 *   fw/application/src/mod/ble/ble_amiibolink.c   (command handlers, V1/V2 framing)
 *   fw/application/src/app/amiibolink/scene/amiibolink_scene_main.c (slot /99.bin writeback)
 *   docs/zh/05+2-amiibolink_ble.md                (documented byte sequences)
 *
 * This is an independent TypeScript implementation (no firmware source copied).
 * V1: plaintext commands. V2: every packet is wrapped as
 *   [key1, key2, cipherLen, plainLen][AES-128-ECB(zero-padded plaintext)]
 * using the fixed 14-byte key prefix + key1/key2 (documented in the firmware).
 * WebCrypto has no AES-ECB mode, so each 16-byte block is encrypted with
 * AES-CBC and a zero IV (single-block CBC with a zero IV == ECB).
 */
import { SerialMutex } from './mutex';

export type AmiibolinkProtocolVersion = 1 | 2;

export const AMIIBOLINK_DUMP_SIZE = 540;
export const AMIIBOLINK_DEVICE_NAME_PREFIX = 'amiibolink';
/** Read-write (NTAG) slot on the device: /amiibolink/99.bin */
export const AMIIBOLINK_RW_SLOT_INDEX = 99;

/** Firmware mode values (ble_amiibolink_mode_t). */
export const AMIIBOLINK_MODE = {
  RANDOM: 1,
  CYCLE: 2,
  READ_WRITE: 3,
  RANDOM_AUTO_GEN: 4,
} as const;

/** Command values as read by the firmware (little-endian u16 of the first two sent bytes). */
export const AMIIBOLINK_CMD = {
  GET_INFO: 0xb2a2,
  SET_MODE: 0xb1a1,
  PREPARE: 0xb0a0,
  DECLARE: 0xacac,
  READY: 0xabab,
  DATA: 0xaadd,
  FINISH: 0xbcbc,
  COMMIT: 0xddcc,
} as const;

/* Sent byte sequences (command pairs are sent low byte first, matching the docs). */
export const LINK_GET_INFO = Uint8Array.of(0xa2, 0xb2);
export const LINK_SET_MODE_READ_WRITE = Uint8Array.of(0xa1, 0xb1, AMIIBOLINK_MODE.READ_WRITE);
export const LINK_PREPARE = Uint8Array.of(0xa0, 0xb0);
/** Documented "prepare 540 bytes" frame; the firmware only reads the first command u16. */
export const LINK_DECLARE_540 = Uint8Array.of(0xac, 0xac, 0x00, 0x04, 0x00, 0x00, 0x02, 0x1c);
export const LINK_READY = Uint8Array.of(0xab, 0xab, 0x02, 0x1c);
export const LINK_FINISH = Uint8Array.of(0xbc, 0xbc);
export const LINK_COMMIT = Uint8Array.of(0xcc, 0xdd);

/** Data chunk sizes to try, descending. Smaller chunks fit smaller ATT MTUs. */
export const AMIIBOLINK_CHUNK_LADDER = [150, 120, 90, 60, 36, 20, 12, 8] as const;
/** Largest documented data chunk (0x96 = 150 bytes). */
export const AMIIBOLINK_MAX_CHUNK = 150;

export const AMIIBOLINK_V2_KEY_PREFIX = Uint8Array.of(
  0x4b, 0x47, 0x46, 0x5f, 0x41, 0x4d, 0x49, 0x4c, 0x07, 0xe7, 0x04, 0x06, 0x0a, 0x2a,
);

export class AmiibolinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmiibolinkError';
  }
}

/** The GATT write itself failed (e.g. packet exceeds current ATT MTU) — safe to retry smaller. */
export class AmiibolinkTransportError extends AmiibolinkError {
  constructor(message: string) {
    super(message);
    this.name = 'AmiibolinkTransportError';
  }
}

/** Device did not answer within the timeout. Not retried automatically (commit may have applied). */
export class AmiibolinkTimeoutError extends AmiibolinkError {
  constructor(message: string) {
    super(message);
    this.name = 'AmiibolinkTimeoutError';
  }
}

export class AmiibolinkProtocolError extends AmiibolinkError {
  constructor(message: string) {
    super(message);
    this.name = 'AmiibolinkProtocolError';
  }
}

export interface AmiibolinkDeviceInfo {
  protocol: AmiibolinkProtocolVersion;
  /** Firmware string reported by the device, e.g. "0.0.4" (V1) or "1.2.1.33" (V2). */
  firmware: string;
  /** Current AmiiboLink app mode (1 random, 2 cycle, 3 read-write, 4 auto-random). */
  mode: number | null;
  deviceId: string;
}

function randomByte(): number {
  const sc = globalThis.crypto;
  if (sc && typeof sc.getRandomValues === 'function') {
    const b = new Uint8Array(1);
    sc.getRandomValues(b);
    return b[0];
  }
  return Math.floor(Math.random() * 256);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function buildLinkDataCommand(chunk: Uint8Array, seq: number): Uint8Array {
  if (chunk.length === 0 || chunk.length > AMIIBOLINK_MAX_CHUNK) {
    throw new AmiibolinkError(`数据分片长度非法：${chunk.length}B（允许 1..${AMIIBOLINK_MAX_CHUNK}）`);
  }
  const out = new Uint8Array(6 + chunk.length);
  out[0] = 0xdd;
  out[1] = 0xaa;
  out[2] = 0x00; // high byte of big-endian u16 length (firmware: buff_get_u8 then size u8)
  out[3] = chunk.length & 0xff;
  out.set(chunk, 4);
  out[4 + chunk.length] = 0x00;
  out[5 + chunk.length] = seq & 0xff;
  return out;
}

export function toHex(bytes: Uint8Array, separator = ' '): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(separator);
}

/* ------------------------------ V2 crypto -------------------------------- */

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new AmiibolinkError('当前环境不支持 WebCrypto（需要 HTTPS / localhost 的 Chrome 或 Edge）');
  }
  return subtle;
}

async function importAesKey(key1: number, key2: number, usages: KeyUsage[]): Promise<CryptoKey> {
  const raw = new Uint8Array(16);
  raw.set(AMIIBOLINK_V2_KEY_PREFIX, 0);
  raw[14] = key1 & 0xff;
  raw[15] = key2 & 0xff;
  return getSubtle().importKey('raw', raw, { name: 'AES-CBC' }, false, usages);
}

/**
 * AES-128-ECB over whole 16-byte blocks.
 * WebCrypto only exposes AES-CBC/CTR/GCM/KW (no ECB), and CBC always applies PKCS#7 padding:
 *  - encrypt: CBC encryption of one block with a zero IV produces [E(block), E(padding)];
 *    taking only the first 16 bytes yields the raw ECB block.
 *  - decrypt: CBC decryption validates padding, so for ciphertext block C we build a second
 *    block X = E(0x10*16 XOR C); decrypting [C, X] with zero IV validates D(X) XOR C = 0x10*16
 *    and returns exactly D(C).
 */
async function aesEcbBlocks(
  key1: number,
  key2: number,
  data: Uint8Array,
  encrypt: boolean,
): Promise<Uint8Array> {
  if (data.length === 0 || data.length % 16 !== 0) {
    throw new AmiibolinkProtocolError(`AES 数据长度必须是 16 的倍数（收到 ${data.length}B）`);
  }
  const subtle = getSubtle();
  const key = await importAesKey(key1, key2, ['encrypt', 'decrypt']);
  const iv = new Uint8Array(16);
  const out = new Uint8Array(data.length);

  if (encrypt) {
    for (let offset = 0; offset < data.length; offset += 16) {
      const block = data.slice(offset, offset + 16);
      const result = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, key, block));
      out.set(result.subarray(0, 16), offset);
    }
    return out;
  }

  for (let offset = 0; offset < data.length; offset += 16) {
    const block = data.slice(offset, offset + 16);
    const tweak = new Uint8Array(16);
    for (let i = 0; i < 16; i += 1) tweak[i] = block[i] ^ 0x10;
    const padEncrypted = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, key, tweak));
    const pair = new Uint8Array(32);
    pair.set(block, 0);
    pair.set(padEncrypted.subarray(0, 16), 16);
    const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv }, key, pair));
    if (plain.length !== 16) {
      throw new AmiibolinkProtocolError('AES-ECB 块解密结果长度异常');
    }
    out.set(plain, offset);
  }
  return out;
}

export function pad16Zeros(data: Uint8Array): Uint8Array {
  const size = Math.max(16, Math.ceil(data.length / 16) * 16);
  const out = new Uint8Array(size);
  out.set(data, 0);
  return out;
}

/** Wraps a plaintext command into the V2 BLE packet. */
export async function encodeV2Packet(plain: Uint8Array, key1: number, key2: number): Promise<Uint8Array> {
  if (plain.length === 0 || plain.length > 240) {
    throw new AmiibolinkError(`V2 数据长度非法：${plain.length}B`);
  }
  const cipher = await aesEcbBlocks(key1, key2, pad16Zeros(plain), true);
  const packet = new Uint8Array(4 + cipher.length);
  packet[0] = key1 & 0xff;
  packet[1] = key2 & 0xff;
  packet[2] = cipher.length & 0xff;
  packet[3] = plain.length & 0xff;
  packet.set(cipher, 4);
  return packet;
}

/**
 * Unwraps a V2 BLE packet.
 * Device command replies are sent as a 36-byte link_data_t: header data_len can be 16
 * (short replies; trailing bytes are zero padding kept inside link_data_t) or 32.
 */
/**
 * Unwraps a V2 BLE packet using an explicit strategy. Reference firmware encrypts the
 * reply with key(prefix14 + reply.header key1/key2), but real-device reports showed the
 * derivation can differ between firmware revisions, so callers may try alternatives.
 */
export type V2DecodeStrategy = 'header' | 'zero' | 'swapped' | 'plain';

export const V2_DECODE_STRATEGIES: readonly V2DecodeStrategy[] = ['header', 'zero', 'swapped', 'plain'];

export async function decodeV2PacketWith(raw: Uint8Array, strategy: V2DecodeStrategy): Promise<Uint8Array> {
  if (raw.length < 20) {
    throw new AmiibolinkProtocolError(`V2 响应过短：${raw.length}B`);
  }
  const key1 = raw[0];
  const key2 = raw[1];
  const cipherLen = raw[2];
  const plainLen = raw[3];
  if (cipherLen < 16 || cipherLen % 16 !== 0 || cipherLen > 64 || raw.length < 4 + cipherLen) {
    throw new AmiibolinkProtocolError(`V2 响应头部非法：cipherLen=${cipherLen}, raw=${raw.length}B`);
  }
  if (plainLen < 1 || plainLen > cipherLen) {
    throw new AmiibolinkProtocolError(`V2 响应明文长度非法：${plainLen}`);
  }
  const cipher = raw.slice(4, 4 + cipherLen);
  if (strategy === 'plain') {
    // Some firmware revisions may reply without encryption; treat payload as plaintext.
    return cipher.slice(0, plainLen);
  }
  const keys: Array<[number, number]> =
    strategy === 'header' ? [[key1, key2]] : strategy === 'zero' ? [[0, 0]] : [[key2, key1]];
  const plain = await aesEcbBlocks(keys[0][0], keys[0][1], cipher, false);
  return plain.slice(0, plainLen);
}

export async function decodeV2Packet(raw: Uint8Array): Promise<Uint8Array> {
  return decodeV2PacketWith(raw, 'header');
}

/* ------------------------------ version info ----------------------------- */

export function totalVersionReplyLengthV1(buf: Uint8Array): number | null {
  if (!isVersionReplyMagic(buf)) return null;
  const strLen = buf[2];
  if (strLen < 1 || strLen > 20) return null;
  // [cmd(2)][len(1)][fw][1][mode][1][id4][1] = 11 + len
  return 11 + strLen;
}

export function parseLinkVersionReply(plain: Uint8Array, protocol: AmiibolinkProtocolVersion): AmiibolinkDeviceInfo {
  if (plain.length < 12 || !isVersionReplyMagic(plain)) {
    throw new AmiibolinkProtocolError(`不是 AmiiboLink 版本响应：${toHex(plain.slice(0, 4))}`);
  }
  const strLen = plain[2];
  if (plain.length < 11 + strLen) {
    throw new AmiibolinkProtocolError('AmiiboLink 版本响应被截断');
  }
  const decoder = new TextDecoder();
  const firmware = decoder.decode(plain.slice(3, 3 + strLen)).replace(/\0+$/, '');
  // 3 + strLen: u8 1; +1: mode; +1: u8 idLen(4); +4: device id; +1: trailing 0
  const mode = plain[4 + strLen];
  const idLen = Math.min(plain[5 + strLen], 4);
  const idBytes = plain.slice(6 + strLen, 6 + strLen + idLen);
  return { protocol, firmware, mode, deviceId: toHex(idBytes, ':') };
}

/* --------------------------------- writer -------------------------------- */

export type LinkExchange = (packet: Uint8Array) => Promise<Uint8Array>;

export interface LinkWriteResult {
  uid: string;
  chunks: number;
  chunkSize: number;
}

const EXPECT = {
  setMode: Uint8Array.of(0xb1, 0xa1),
  prepare: Uint8Array.of(0xb0, 0xa0),
  declare: Uint8Array.of(0xca, 0xca),
  ready: Uint8Array.of(0xba, 0xba),
  data: Uint8Array.of(0xaa, 0xdd),
  finish: Uint8Array.of(0xcb, 0xcb),
  commit: Uint8Array.of(0xdd, 0xcc),
} as const;

/**
 * Device replies echo the request command u16. Real hardware (fw 1.2.1.x, 2024+) replies
 * with the byte-swapped u16 (sent `a2 b2`, replied `b2 a2`), while the reference source
 * and docs show the in-order echo — accept both orders.
 */
function matchesReplyEcho(reply: Uint8Array, expected: Uint8Array): boolean {
  if (reply.length < expected.length || expected.length < 2) return false;
  const inOrder = reply[0] === expected[0] && reply[1] === expected[1];
  const swapped = reply[0] === expected[1] && reply[1] === expected[0];
  if (!inOrder && !swapped) return false;
  for (let i = 2; i < expected.length; i += 1) {
    if (reply[i] !== expected[i]) return false;
  }
  return true;
}

function isVersionReplyMagic(p: Uint8Array): boolean {
  return (
    p.length >= 2 && ((p[0] === 0xa2 && p[1] === 0xb2) || (p[0] === 0xb2 && p[1] === 0xa2))
  );
}

/** Formats the 7-byte NTAG UID at the start of a 540B amiibo dump. */
export function formatDumpUid(dump: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < 7 && i < dump.length; i += 1) out.push(dump[i].toString(16).padStart(2, '0'));
  return out.join(':');
}

/**
 * Protocol-level AmiiboLink writer over an abstract raw BLE exchange.
 * `exchange(packet)` must write the packet to the TX characteristic and resolve with the
 * raw notification payload of the reply. Serialized internally.
 */
export class AmiibolinkWriter {
  protocol: AmiibolinkProtocolVersion = 1;
  private key1 = 0xa5;
  private key2 = 0x5a;
  /** Decode strategy proven to work against the connected device (auto-detected). */
  private replyStrategy: V2DecodeStrategy = 'header';
  private readonly mutex = new SerialMutex();

  constructor(private readonly exchange: LinkExchange) {}

  private log(line: string): void {
    console.debug(`[AmiiboLink] ${line}`);
  }

  /**
   * Sends a plaintext probe (2 bytes => firmware V1 fallback on V2 devices) and detects V1/V2.
   * One automatic retry covers the first notification being swallowed right after a mode switch.
   */
  async detect(): Promise<AmiibolinkDeviceInfo> {
    return this.mutex.run(async () => {
      let raw: Uint8Array;
      try {
        raw = await this.exchange(LINK_GET_INFO);
      } catch (err) {
        if (!(err instanceof AmiibolinkTimeoutError)) throw err;
        await delay(400);
        raw = await this.exchange(LINK_GET_INFO);
      }
      if (raw.length >= 2 && isVersionReplyMagic(raw)) {
        this.protocol = 1;
        return parseLinkVersionReply(raw, 1);
      }
      if (raw.length >= 20) {
        const plain = await this.decodeV2Reply(raw, '获取版本信息', isVersionReplyMagic);
        this.protocol = 2;
        return parseLinkVersionReply(plain, 2);
      }
      throw new AmiibolinkProtocolError(
        `无法识别设备响应（${raw.length}B）：${toHex(raw)}。请确认 Pixl.js OLED 已进入 AmiiboLink 应用并保持亮屏。`,
      );
    });
  }

  /**
   * Decodes a V2 reply trying every known strategy (reference derivation, zero key,
   * swapped keys, plaintext). Remembers the first strategy that satisfies `validate`
   * so subsequent replies use it directly; otherwise reports everything for diagnosis.
   */
  private async decodeV2Reply(
    raw: Uint8Array,
    label: string,
    validate: (plain: Uint8Array) => boolean,
  ): Promise<Uint8Array> {
    const ordered = [this.replyStrategy, ...V2_DECODE_STRATEGIES.filter((s) => s !== this.replyStrategy)];
    const attempts: string[] = [];
    for (const strategy of ordered) {
      let plain: Uint8Array;
      try {
        plain = await decodeV2PacketWith(raw, strategy);
      } catch (err) {
        attempts.push(`${strategy}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (validate(plain)) {
        if (strategy !== this.replyStrategy) {
          this.replyStrategy = strategy;
          this.log(`V2 响应解码策略自动切换为 ${strategy}`);
        }
        return plain;
      }
      attempts.push(`${strategy}→${toHex(plain.slice(0, 8))}`);
    }
    this.log(`V2 解码失败 ${label} 完整响应 ${toHex(raw)}`);
    throw new AmiibolinkProtocolError(
      `${label}失败：V2 响应无法用任何已知方式解码。完整响应（${raw.length}B）：${toHex(raw)}；` +
        `尝试结果：${attempts.join(' | ')}。请截图这条完整提示反馈，以便适配你的固件版本。`,
    );
  }

  /**
   * Writes a full 540B dump to the device read-write slot, switching the app to read-write mode.
   * Retries from the start with a smaller data chunk if a GATT write is rejected (MTU too small).
   */
  async writeDump(dump: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<LinkWriteResult> {
    if (!(dump instanceof Uint8Array) || dump.length !== AMIIBOLINK_DUMP_SIZE) {
      throw new AmiibolinkError(`直刷仅支持 ${AMIIBOLINK_DUMP_SIZE} 字节的完整 NTAG215 卡数据（收到 ${dump?.length ?? 0}B）`);
    }
    return this.mutex.run(async () => {
      let lastError: unknown = null;
      for (const chunkSize of AMIIBOLINK_CHUNK_LADDER) {
        try {
          return await this.transferOnce(dump, chunkSize, onProgress);
        } catch (err) {
          lastError = err;
          if (!(err instanceof AmiibolinkTransportError)) throw err;
          // A failed GATT write did not reach the device; restart from SET_MODE + DECLARE.
        }
      }
      throw lastError instanceof Error ? lastError : new AmiibolinkError(String(lastError));
    });
  }

  private async sendPlain(plain: Uint8Array, expected: Uint8Array, label: string): Promise<Uint8Array> {
    const packet =
      this.protocol === 2 ? await encodeV2Packet(plain, this.key1, this.key2) : plain;
    const raw = await this.exchange(packet);
    const reply =
      this.protocol === 2
        ? await this.decodeV2Reply(raw, label, (p) => matchesReplyEcho(p, expected))
        : raw;
    if (!matchesReplyEcho(reply, expected)) {
      throw new AmiibolinkProtocolError(
        `${label} 响应异常：期望 ${toHex(expected)}（或字节序交换），实际 ${toHex(reply.slice(0, 4))}`,
      );
    }
    return reply;
  }

  private async transferOnce(
    dump: Uint8Array,
    chunkSize: number,
    onProgress?: (sent: number, total: number) => void,
  ): Promise<LinkWriteResult> {
    this.key1 = randomByte();
    this.key2 = randomByte();

    await this.sendPlain(LINK_SET_MODE_READ_WRITE, EXPECT.setMode, '切换读写模式');
    await this.sendPlain(LINK_PREPARE, EXPECT.prepare, '写入准备(0xB0A0)');
    await this.sendPlain(LINK_DECLARE_540, EXPECT.declare, '声明 540B(0xACAC)');
    await this.sendPlain(LINK_READY, EXPECT.ready, '就绪(0xABAB)');

    let offset = 0;
    let seq = 0;
    while (offset < dump.length) {
      const end = Math.min(offset + chunkSize, dump.length);
      const chunk = dump.slice(offset, end);
      await this.sendPlain(buildLinkDataCommand(chunk, seq), EXPECT.data, `发送分片 #${seq}`);
      offset = end;
      seq += 1;
      onProgress?.(offset, dump.length);
      if (seq > 400) throw new AmiibolinkProtocolError('分片数量异常，已中止');
    }

    await this.sendPlain(LINK_FINISH, EXPECT.finish, '结束传输(0xBCBC)');
    await this.sendPlain(LINK_COMMIT, EXPECT.commit, '提交激活(0xCCDD)');
    return { uid: formatDumpUid(dump), chunks: seq, chunkSize };
  }
}
