/**
 * Optional key_retail.bin material + Amiibo .bin generation interface.
 *
 * SECURITY / HONESTY:
 * - key_retail.bin contains copyrighted Nintendo retail keys. It is NEVER bundled, committed
 *   or uploaded anywhere. Users may load their own legally obtained file; it stays in browser
 *   memory by default, or in IndexedDB only if they explicitly opt in.
 * - Generating a valid NTAG215 dump requires the full amiitool algorithm (key derivation,
 *   AES-CBC, HMAC-SHA256 signature, BCC0/BCC1, lock bytes). A fake/placeholder "encryption"
 *   would produce bricks that Switch rejects as corrupted, so this module only defines the
 *   interface and clearly reports that the generator engine is not enabled.
 */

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

export function validateKeyRetailBuffer(buffer: ArrayBuffer): { ok: boolean; message: string } {
  if (buffer.byteLength === 0) return { ok: false, message: '文件为空' };
  if (buffer.byteLength < 64) return { ok: false, message: `文件过小（${buffer.byteLength}B），不像 key_retail.bin` };
  return { ok: true, message: `已读取 ${buffer.byteLength}B` };
}

export async function fingerprintBuffer(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return 'unavailable';
  try {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest).slice(0, 8);
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return 'unavailable';
  }
}

/**
 * Reserved extension point. A future vetted implementation of the NTAG215 generation
 * pipeline drops in here without touching the store or UI contracts.
 */
export const amiiboBinGenerator: AmiiboBinGenerator = {
  available: false,
  reason:
    '前端 NTAG215 签名生成引擎（AES-CBC + HMAC-SHA256 + BCC 校验）尚未启用；为避免生成损坏卡数据，本版本不提供伪加密占位实现，请使用「上传已有 .bin」方式绑定固定卡。',
  async generate(): Promise<Uint8Array> {
    throw new AmiiboGeneratorUnavailableError(amiiboBinGenerator.reason);
  },
};
