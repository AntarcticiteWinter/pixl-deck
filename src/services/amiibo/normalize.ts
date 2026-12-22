/**
 * Amiibo ID helpers.
 *
 * head / tail / variant are normalized to lowercase 8-char hex.
 * The normalized string is the single primary key used by IndexedDB,
 * bindings, progress, rewards and remote device file names.
 */

const HEX_1_8 = /^[0-9a-f]{1,8}$/;

export function normalizeHex8(value: string | number | null | undefined, label: string): string {
  if (value === null || value === undefined) {
    throw new Error(`Missing ${label}`);
  }
  let hex = String(value).trim().toLowerCase();
  if (hex.startsWith('0x')) hex = hex.slice(2);
  if (!HEX_1_8.test(hex)) {
    throw new Error(`Invalid ${label} hex value: "${String(value)}"`);
  }
  return hex.padStart(8, '0');
}

export function normalizeAmiiboId(
  head: string | number | null | undefined,
  tail: string | number | null | undefined,
  variant?: string | number | null | undefined,
): string {
  const h = normalizeHex8(head, 'head');
  const t = normalizeHex8(tail, 'tail');
  const v =
    variant === null || variant === undefined || String(variant).trim() === ''
      ? ''
      : normalizeHex8(variant, 'variant');
  return v ? `${h}_${t}_${v}` : `${h}_${t}`;
}

export interface ParsedAmiiboKey {
  key: string;
  head: string;
  tail: string;
  variant?: string;
}

export function parseAmiiboKey(key: string): ParsedAmiiboKey | null {
  const parts = key.trim().toLowerCase().split('_');
  if (parts.length !== 2 && parts.length !== 3) return null;
  try {
    const head = normalizeHex8(parts[0], 'head');
    const tail = normalizeHex8(parts[1], 'tail');
    const variant = parts.length === 3 ? normalizeHex8(parts[2], 'variant') : undefined;
    return {
      key: variant ? `${head}_${tail}_${variant}` : `${head}_${tail}`,
      head,
      tail,
      ...(variant ? { variant } : {}),
    };
  } catch {
    return null;
  }
}

export function hexToUint32(hex8: string): number {
  const normalized = normalizeHex8(hex8, 'value');
  return parseInt(normalized, 16) >>> 0;
}

export function isNormalizedAmiiboKey(value: string): boolean {
  return /^[0-9a-f]{8}_[0-9a-f]{8}(_[0-9a-f]{8})?$/.test(value);
}
