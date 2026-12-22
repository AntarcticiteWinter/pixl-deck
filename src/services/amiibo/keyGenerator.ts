/**
 * Pure-browser Amiibo NTAG215 generator.
 *
 * Implements the amiitool-compatible key derivation + HMAC-SHA256 + AES-128-CTR
 * pipeline entirely with WebCrypto. No network calls, no Node crypto, no
 * hardcoded keys. The 160-byte master key blob (key_retail.bin) is supplied by
 * the user at runtime and never leaves the browser.
 *
 * Algorithm references (MIT):
 *  - maboii.js (https://github.com/Entrivax/maboii.js), a port of amiitool
 *  - socram8888/amiitool (https://github.com/socram8888/amiitool)
 *  - pixl.js firmware amiibo_helper.c (plaintext layout for generated NTAG215)
 * See THIRD_PARTY_NOTICES.md.
 */

import { hexToUint32 } from './normalize';

export const KEY_RETAIL_SIZE = 160;
export const NTAG215_SIZE = 540;

const HMAC_POS_DATA = 0x008;
const HMAC_POS_TAG = 0x1b4;
const CIPHER_START = 0x02c;
const CIPHER_LENGTH = 0x188;

const INTERNAL_STATIC_LOCK = new Uint8Array([0x65, 0x48, 0x0f, 0xe0, 0xf1, 0x10, 0xff, 0xee]);
const A5_STATIC = new Uint8Array([0xa5, 0x00, 0x00, 0x00]);
/** 20 bytes written at tag offset 0x208 (0x208..0x21B): dynamic lock + cfg0 + cfg1 + zeros. */
const TAG_LOCK = new Uint8Array([
  0x01, 0x00, 0x0f, 0xbd, 0x00, 0x00, 0x00, 0x04, 0x5f, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

export interface CryptoSupport {
  ok: boolean;
  reason: string;
}

/**
 * WebCrypto (crypto.subtle) and Web Bluetooth both require a secure context: HTTPS
 * (e.g. GitHub Pages) or localhost. Plain LAN origins such as http://192.168.x.x fail.
 * Node (self-tests) has no `window` and exposes crypto.subtle, so it is treated as supported.
 */
export function getCryptoSupport(): CryptoSupport {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      ok: false,
      reason: 'WebCrypto 加密与 Web Bluetooth 均要求 HTTPS（如 GitHub Pages）或 localhost 访问；当前为非安全上下文，请改用 HTTPS / localhost 打开。',
    };
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return {
      ok: false,
      reason: '当前浏览器不支持 WebCrypto（crypto.subtle），无法在本地签发新卡；请改用新版桌面 Chrome / Edge 并通过 HTTPS 或 localhost 访问。',
    };
  }
  return { ok: true, reason: '' };
}

export interface KeyRetailStatus {
  loaded: boolean;
  sourceName: string;
  byteLength: number;
  fingerprint: string;
  persisted: boolean;
  loadedAt: number | null;
}

export interface AmiiboBinRequest {
  key: string;
  head: string;
  tail: string;
  variant?: string;
  /** 160-byte key_retail.bin supplied from browser memory at call time. */
  keyRetail: Uint8Array;
}

export interface AmiiboBinGenerator {
  readonly available: boolean;
  readonly reason: string;
  generate(request: AmiiboBinRequest): Promise<Uint8Array>;
}

export class AmiiboGeneratorUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmiiboGeneratorUnavailableError';
  }
}

export class AmiiboGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmiiboGenerationError';
  }
}

/* ------------------------------ key material ------------------------------ */

interface MasterKey {
  hmacKey: Uint8Array;
  typeString: Uint8Array;
  rfu: number;
  magicBytesSize: number;
  magicBytes: Uint8Array;
  xorPad: Uint8Array;
}

export interface MasterKeys {
  data: MasterKey;
  tag: MasterKey;
}

function toBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function parseMasterKey(blob: Uint8Array, offset: number): MasterKey {
  return {
    hmacKey: blob.slice(offset, offset + 16),
    typeString: blob.slice(offset + 16, offset + 30),
    rfu: blob[offset + 30],
    magicBytesSize: blob[offset + 31],
    magicBytes: blob.slice(offset + 32, offset + 48),
    xorPad: blob.slice(offset + 48, offset + 80),
  };
}

/** Loads two 80-byte master keys (data @0, tag @80) from a 160-byte key_retail.bin. */
export function loadMasterKeys(keyData: ArrayBuffer | Uint8Array): MasterKeys {
  const blob = toBytes(keyData);
  if (blob.byteLength !== KEY_RETAIL_SIZE) {
    throw new AmiiboGenerationError(`key_retail.bin 长度必须为 ${KEY_RETAIL_SIZE} 字节，当前为 ${blob.byteLength} 字节`);
  }
  const data = parseMasterKey(blob, 0);
  const tag = parseMasterKey(blob, 80);
  if (data.magicBytesSize > 16 || tag.magicBytesSize > 16) {
    throw new AmiiboGenerationError('key_retail.bin 结构无效：magicBytesSize 超过 16（不是有效的零售密钥文件）');
  }
  return { data, tag };
}

/**
 * Strict validation used by UI and device auto-read.
 * A 540-byte (or other) card .bin is rejected with an explicit hint.
 */
export function validateKeyRetailBuffer(input: ArrayBuffer | Uint8Array): { ok: boolean; message: string } {
  const blob = toBytes(input);
  if (blob.byteLength === 540) {
    return {
      ok: false,
      message: '文件长度为 540 字节，可能误选了 540B 卡片 .bin 文件；key_retail.bin 必须为 160 字节（两组 80B 主密钥）',
    };
  }
  if (blob.byteLength !== KEY_RETAIL_SIZE) {
    return {
      ok: false,
      message: `key_retail.bin 必须为 160 字节（两组 80B 主密钥），当前文件为 ${blob.byteLength} 字节`,
    };
  }
  try {
    loadMasterKeys(blob);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, message: '已读取 160B 主密钥（两组 80B）' };
}

export async function fingerprintBuffer(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return 'unavailable';
  try {
    const source = buffer instanceof Uint8Array ? buffer.slice() : new Uint8Array(buffer).slice();
    const digest = await crypto.subtle.digest('SHA-256', source as unknown as BufferSource);
    const bytes = new Uint8Array(digest).slice(0, 8);
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return 'unavailable';
  }
}

/* --------------------------------- UID/BCC -------------------------------- */

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

/** NTAG215 BCC0 = 0x88 ^ UID0 ^ UID1 ^ UID2; BCC1 = UID3 ^ UID4 ^ UID5 ^ UID6. */
export function computeBcc(uid: Uint8Array): { bcc0: number; bcc1: number } {
  if (uid.length !== 7) throw new AmiiboGenerationError('UID 必须为 7 字节');
  return {
    bcc0: (0x88 ^ uid[0] ^ uid[1] ^ uid[2]) & 0xff,
    bcc1: (uid[3] ^ uid[4] ^ uid[5] ^ uid[6]) & 0xff,
  };
}

/** Random 7-byte UID with mandatory first byte 0x04 (NTAG215). */
export function generateUid(): { uid: Uint8Array; bcc0: number; bcc1: number } {
  const uid = randomBytes(7);
  uid[0] = 0x04;
  return { uid, ...computeBcc(uid) };
}

export function uidToHex(uid: Uint8Array): string {
  return [...uid].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function writeU32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

export function readU32LE(source: Uint8Array, offset: number): number {
  return (
    ((source[offset] | (source[offset + 1] << 8) | (source[offset + 2] << 16) | (source[offset + 3] << 24)) >>> 0)
  );
}

/* --------------------------- plaintext construction ----------------------- */

export interface PlainAmiiboBuild {
  plain: Uint8Array;
  uid: Uint8Array;
  bcc0: number;
  bcc1: number;
}

/**
 * Builds the 540-byte plaintext in amiitool "internal" layout, mirroring
 * pixl.js amiibo_helper_generate_amiibo_ntag215()/amiibo_helper_set_defaults().
 *
 * Offsets 0x54..0x5F and 0x1DC..0x1E7 hold head/tail(/variant) as LE u32.
 */
export function buildPlainAmiibo(params: {
  head: number;
  tail: number;
  variant?: number;
  uid?: Uint8Array;
  salt?: Uint8Array;
}): PlainAmiiboBuild {
  const uid = params.uid ? params.uid.slice() : randomBytes(7);
  if (uid.length !== 7) throw new AmiiboGenerationError('UID 必须为 7 字节');
  uid[0] = 0x04; // always a valid NTAG215 UID
  const { bcc0, bcc1 } = computeBcc(uid);
  const salt = params.salt ? params.salt.slice() : randomBytes(32);
  if (salt.length !== 32) throw new AmiiboGenerationError('keygen salt 必须为 32 字节');

  const plain = new Uint8Array(NTAG215_SIZE);

  // Amiibo ID written to both locations, exactly like the firmware helper.
  writeU32LE(plain, 0x54, params.head >>> 0);
  writeU32LE(plain, 0x58, params.tail >>> 0);
  if (params.variant !== undefined) writeU32LE(plain, 0x5c, params.variant >>> 0);
  writeU32LE(plain, 0x1dc, params.head >>> 0);
  writeU32LE(plain, 0x1e0, params.tail >>> 0);
  if (params.variant !== undefined) writeU32LE(plain, 0x1e4, params.variant >>> 0);

  // Keygen salt (32 random bytes) — part of the master key derivation seed.
  plain.set(salt, 0x1e8);

  // Static lock bytes, then BCC1 as first byte of ntag-data-2 (offset 0x00).
  plain.set(INTERNAL_STATIC_LOCK, 0x00);
  plain[0x00] = bcc1;

  // UID + BCC0 at 0x1D4: [u0,u1,u2,bcc0,u3,u4,u5,u6]
  plain.set([uid[0], uid[1], uid[2], bcc0, uid[3], uid[4], uid[5], uid[6]], 0x1d4);

  // PWD at 0x214 (532)
  plain.set(
    [
      (0xaa ^ uid[1] ^ uid[3]) & 0xff,
      (0x55 ^ uid[2] ^ uid[4]) & 0xff,
      (0xaa ^ uid[3] ^ uid[5]) & 0xff,
      (0x55 ^ uid[4] ^ uid[6]) & 0xff,
    ],
    532,
  );

  plain.set(A5_STATIC, 0x28);
  plain.set(TAG_LOCK, 0x208);

  return { plain, uid, bcc0, bcc1 };
}

/* ------------------------------- crypto core ------------------------------ */

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key.slice() as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, data.slice() as unknown as BufferSource);
  return new Uint8Array(sig);
}

/** AES-128-CTR keystream transform (symmetric; full 128-bit counter block). */
async function aesCtr(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey('raw', key.slice() as unknown as BufferSource, { name: 'AES-CTR' }, false, [
    'encrypt',
    'decrypt',
  ]);
  const out = await crypto.subtle.encrypt(
    { name: 'AES-CTR', counter: iv.slice() as unknown as BufferSource, length: 128 },
    cryptoKey,
    data.slice() as unknown as BufferSource,
  );
  return new Uint8Array(out);
}

interface DerivedKeys {
  aesKey: Uint8Array;
  aesIV: Uint8Array;
  hmacKey: Uint8Array;
}

/** nfc3d_amiibo_calc_seed: 0x40-byte seed from an internal-layout plaintext. */
function calcSeed(plain: Uint8Array): Uint8Array {
  const seed = new Uint8Array(0x40);
  seed.set(plain.subarray(0x29, 0x2b), 0);
  seed.set(plain.subarray(0x1d4, 0x1dc), 0x10);
  seed.set(plain.subarray(0x1d4, 0x1dc), 0x18);
  seed.set(plain.subarray(0x1e8, 0x208), 0x20);
  return seed;
}

/** nfc3d_keygen_prepare_seed: typeString (up to and incl. NUL) + partial seed + magic + xorPad. */
function prepareSeed(master: MasterKey, seed: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  // memccpy(output, typeString, '\0', 14) copies up to and including the first NUL.
  const nul = master.typeString.indexOf(0);
  parts.push(nul >= 0 ? master.typeString.slice(0, nul + 1) : master.typeString);
  const leading = 16 - master.magicBytesSize;
  parts.push(seed.slice(0, leading));
  parts.push(master.magicBytes.slice(0, master.magicBytesSize));
  parts.push(seed.slice(0x10, 0x20));
  const xored = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) xored[i] = seed[i + 32] ^ master.xorPad[i];
  parts.push(xored);
  return concat(...parts);
}

/**
 * DRBG: HMAC-SHA256(hmacKey, u16_be(iteration) || preparedSeed), 32 bytes per block,
 * two blocks -> 48 bytes = aesKey(16) || aesIV(16) || hmacKey(16).
 */
async function deriveKeys(master: MasterKey, plain: Uint8Array): Promise<DerivedKeys> {
  const prepared = prepareSeed(master, calcSeed(plain));
  const out = new Uint8Array(48);
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const input = new Uint8Array(2 + prepared.length);
    input[0] = (iteration >>> 8) & 0xff;
    input[1] = iteration & 0xff;
    input.set(prepared, 2);
    const block = await hmacSha256(master.hmacKey, input);
    const remaining = 48 - iteration * 32;
    out.set(block.subarray(0, Math.min(32, remaining)), iteration * 32);
  }
  return {
    aesKey: out.slice(0, 16),
    aesIV: out.slice(16, 32),
    hmacKey: out.slice(32, 48),
  };
}

function tagToInternal(tag: Uint8Array): Uint8Array {
  const internal = new Uint8Array(NTAG215_SIZE);
  internal.set(tag.subarray(0x008, 0x010), 0x000);
  internal.set(tag.subarray(0x080, 0x0a0), 0x008);
  internal.set(tag.subarray(0x010, 0x034), 0x028);
  internal.set(tag.subarray(0x0a0, 0x208), 0x04c);
  internal.set(tag.subarray(0x034, 0x054), 0x1b4);
  internal.set(tag.subarray(0x000, 0x008), 0x1d4);
  internal.set(tag.subarray(0x054, 0x080), 0x1dc);
  return internal;
}

function internalToTag(cipher: Uint8Array, plain: Uint8Array): Uint8Array {
  const tag = new Uint8Array(NTAG215_SIZE);
  tag.set(cipher.subarray(0x000, 0x008), 0x008);
  tag.set(cipher.subarray(0x008, 0x028), 0x080);
  tag.set(cipher.subarray(0x028, 0x04c), 0x010);
  tag.set(cipher.subarray(0x04c, 0x1b4), 0x0a0);
  tag.set(cipher.subarray(0x1b4, 0x1d4), 0x034);
  tag.set(cipher.subarray(0x1d4, 0x1dc), 0x000);
  tag.set(cipher.subarray(0x1dc, 0x208), 0x054);
  // Tag lock bytes 0x208..0x21B are copied from plaintext (amiitool pack behaviour).
  tag.set(plain.subarray(0x208, 0x21c), 0x208);
  return tag;
}

/** Encrypts + signs a 540-byte internal-layout plaintext into a tag-layout dump. */
export async function packAmiibo(keys: MasterKeys, plainInput: Uint8Array): Promise<Uint8Array> {
  const plain = plainInput;
  if (plain.length !== NTAG215_SIZE) throw new AmiiboGenerationError(`plain 必须为 ${NTAG215_SIZE} 字节`);
  const tagKeys = await deriveKeys(keys.tag, plain);
  const dataKeys = await deriveKeys(keys.data, plain);

  const cipher = new Uint8Array(NTAG215_SIZE);
  const tailPart = plain.subarray(0x1d4, 0x208); // 0x34 bytes
  const tagMac = await hmacSha256(tagKeys.hmacKey, tailPart);
  cipher.set(tagMac, HMAC_POS_TAG);
  const dataMacInput = concat(plain.subarray(0x029, 0x1b4), tagMac, tailPart);
  const dataMac = await hmacSha256(dataKeys.hmacKey, dataMacInput);
  cipher.set(dataMac, HMAC_POS_DATA);

  const encrypted = await aesCtr(dataKeys.aesKey, dataKeys.aesIV, plain.subarray(CIPHER_START, CIPHER_START + CIPHER_LENGTH));
  cipher.set(encrypted, CIPHER_START);
  cipher.set(plain.subarray(0x000, 0x008), 0x000);
  cipher.set(plain.subarray(0x028, 0x02c), 0x028);
  cipher.set(tailPart, 0x1d4);

  return internalToTag(cipher, plain);
}

/**
 * Decrypts a 540-byte tag dump and verifies both HMACs.
 * Used for round-trip self-tests and post-generation verification.
 */
export async function unpackAmiibo(keys: MasterKeys, tagInput: Uint8Array): Promise<{ plain: Uint8Array; valid: boolean }> {
  const tag = tagInput;
  if (tag.length !== NTAG215_SIZE) throw new AmiiboGenerationError(`tag 必须为 ${NTAG215_SIZE} 字节`);
  const internal = tagToInternal(tag);
  const tagKeys = await deriveKeys(keys.tag, internal);
  const dataKeys = await deriveKeys(keys.data, internal);

  const plain = new Uint8Array(NTAG215_SIZE);
  plain.set(internal.subarray(0x000, 0x008), 0x000);
  plain.set(internal.subarray(0x028, 0x02c), 0x028);
  plain.set(internal.subarray(0x1d4, 0x208), 0x1d4);
  const decrypted = await aesCtr(
    dataKeys.aesKey,
    dataKeys.aesIV,
    internal.subarray(CIPHER_START, CIPHER_START + CIPHER_LENGTH),
  );
  plain.set(decrypted, CIPHER_START);
  plain.set(tag.subarray(0x208, 0x21c), 0x208);

  const tailPart = plain.subarray(0x1d4, 0x208);
  const tagMac = await hmacSha256(tagKeys.hmacKey, tailPart);
  plain.set(tagMac, HMAC_POS_TAG);
  const dataMac = await hmacSha256(dataKeys.hmacKey, concat(plain.subarray(0x029, 0x1b4), tagMac, tailPart));
  plain.set(dataMac, HMAC_POS_DATA);

  const valid = bytesEqual(dataMac, internal.subarray(HMAC_POS_DATA, HMAC_POS_DATA + 32)) &&
    bytesEqual(tagMac, internal.subarray(HMAC_POS_TAG, HMAC_POS_TAG + 32));
  return { plain, valid };
}

/* ------------------------------ public facade ----------------------------- */

export interface GeneratedAmiiboDump {
  bytes: Uint8Array;
  uid: string;
  bcc0: number;
  bcc1: number;
  head: string;
  tail: string;
  variant?: string;
}

export interface GenerateAmiiboParams {
  head: number;
  tail: number;
  variant?: number;
  keyRetail: ArrayBuffer | Uint8Array;
  /** Test hooks: deterministic UID/salt (omit in production to use crypto randomness). */
  uid?: Uint8Array;
  salt?: Uint8Array;
}

/**
 * Generates a fully signed + encrypted 540-byte NTAG215 dump.
 * Performs an unpack round-trip verification before returning; throws on mismatch.
 */
export async function generateAmiiboDump(params: GenerateAmiiboParams): Promise<GeneratedAmiiboDump> {
  const support = getCryptoSupport();
  if (!support.ok) throw new AmiiboGeneratorUnavailableError(support.reason);
  const keys = loadMasterKeys(params.keyRetail);
  const built = buildPlainAmiibo({
    head: params.head,
    tail: params.tail,
    ...(params.variant !== undefined ? { variant: params.variant } : {}),
    ...(params.uid ? { uid: params.uid } : {}),
    ...(params.salt ? { salt: params.salt } : {}),
  });
  const bytes = await packAmiibo(keys, built.plain);

  // Self-verify: decryption + both HMACs + identity fields must survive the round trip.
  const verified = await unpackAmiibo(keys, bytes);
  const expectedTail = built.plain.subarray(0x1d4, 0x208);
  const actualTail = verified.plain.subarray(0x1d4, 0x208);
  if (!verified.valid || !bytesEqual(expectedTail, actualTail) || readU32LE(verified.plain, 0x1dc) !== (params.head >>> 0)) {
    throw new AmiiboGenerationError('生成后自检失败：签名/加密往返校验不一致，已中止生成');
  }

  const hex8 = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
  return {
    bytes,
    uid: uidToHex(built.uid),
    bcc0: built.bcc0,
    bcc1: built.bcc1,
    head: hex8(params.head),
    tail: hex8(params.tail),
    ...(params.variant !== undefined ? { variant: hex8(params.variant) } : {}),
  };
}

/** Parses head/tail/variant from the plaintext (zero-key) region 0x54..0x5F of a card dump. */
export function parseAmiiboIdFromDump(bytes: Uint8Array): { head: string; tail: string; variant?: string } | null {
  if (bytes.length < 0x60) return null;
  const hex8 = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
  const head = readU32LE(bytes, 0x54);
  const tail = readU32LE(bytes, 0x58);
  if (head === 0 && tail === 0) return null;
  const variantRaw = readU32LE(bytes, 0x5c);
  return { head: hex8(head), tail: hex8(tail), ...(variantRaw !== 0 ? { variant: hex8(variantRaw) } : {}) };
}

export const amiiboBinGenerator: AmiiboBinGenerator = {
  get available(): boolean {
    return getCryptoSupport().ok;
  },
  get reason(): string {
    const support = getCryptoSupport();
    if (!support.ok) return `未启用：${support.reason}`;
    return '已启用：使用 WebCrypto（AES-128-CTR + HMAC-SHA256）在本机浏览器内完成 NTAG215 签名加密并输出 540B .bin；密钥只来自你加载的 160B key_retail.bin，不会上传。V3 卡片生成请先实机测试兼容性。';
  },
  async generate(request: AmiiboBinRequest): Promise<Uint8Array> {
    if (!request.keyRetail || request.keyRetail.byteLength === 0) {
      throw new AmiiboGeneratorUnavailableError('尚未加载 key_retail.bin，无法生成新卡');
    }
    const result = await generateAmiiboDump({
      head: hexToUint32(request.head),
      tail: hexToUint32(request.tail),
      ...(request.variant ? { variant: hexToUint32(request.variant) } : {}),
      keyRetail: request.keyRetail,
    });
    return result.bytes;
  },
};
