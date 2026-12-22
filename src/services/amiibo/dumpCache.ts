import type { DirectDumpRecord, DirectDumpSource } from '../../types';
import { deleteDirectDump, getAllDirectDumpKeys, getDirectDump, putDirectDump } from '../db';
import { NTAG215_SIZE, parseAmiiboIdFromDump } from './keyGenerator';
import { normalizeAmiiboId, parseAmiiboKey } from './normalize';

export interface CachedDumpMeta {
  key: string;
  size: number;
  source: DirectDumpSource;
  savedAt: number;
}

/**
 * Whether a 540B dump carries the plaintext ID (0x54..0x5F) of the given normalized card key.
 * When the card key has no variant part, a dump that happens to include a V3 variant still matches
 * on head+tail (the current catalog API exposes no variant field for most cards).
 */
export function dumpMatchesCard(bytes: Uint8Array, key: string): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.length !== NTAG215_SIZE) return false;
  const parsedKey = parseAmiiboKey(key);
  if (!parsedKey) return false;
  const id = parseAmiiboIdFromDump(bytes);
  if (!id) return false;
  if (normalizeAmiiboId(id.head, id.tail) !== normalizeAmiiboId(parsedKey.head, parsedKey.tail)) return false;
  if (parsedKey.variant) {
    return Boolean(id.variant) && normalizeAmiiboId(parsedKey.head, parsedKey.tail, id.variant) === parsedKey.key;
  }
  return true;
}

export interface SaveDumpOptions {
  /** Default true. Pass false for background inventory scans so they only fill missing cards. */
  overwrite?: boolean;
}

export async function saveCachedDump(
  key: string,
  bytes: Uint8Array,
  source: DirectDumpSource,
  options: SaveDumpOptions = {},
): Promise<boolean> {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length !== NTAG215_SIZE) return false;
    if (!dumpMatchesCard(bytes, key)) return false;
    if (options.overwrite === false) {
      const existing = await getDirectDump(key);
      if (existing) return false;
    }
    const record: DirectDumpRecord = {
      key,
      bytes: bytes.slice(),
      size: NTAG215_SIZE,
      source,
      savedAt: Date.now(),
    };
    await putDirectDump(record);
    return true;
  } catch (err) {
    console.warn('[dumpCache] save failed', err);
    return false;
  }
}

export async function loadCachedDump(key: string): Promise<Uint8Array | null> {
  const record = await getDirectDump(key);
  if (!record) return null;
  return record.bytes instanceof Uint8Array ? record.bytes.slice() : new Uint8Array(record.bytes);
}

export async function getCachedDumpMeta(key: string): Promise<CachedDumpMeta | null> {
  const record = await getDirectDump(key);
  if (!record) return null;
  return { key: record.key, size: record.size, source: record.source, savedAt: record.savedAt };
}

export interface CachedDumpRecord extends CachedDumpMeta {
  bytes: Uint8Array;
}

export async function removeCachedDump(key: string): Promise<void> {
  await deleteDirectDump(key);
}

/** Lists every cached 540B dump in IndexedDB (newest first) for batch backup / listing. */
export async function listCachedDumps(): Promise<CachedDumpRecord[]> {
  try {
    const keys = await getAllDirectDumpKeys();
    const out: CachedDumpRecord[] = [];
    for (const key of keys) {
      const record = await getDirectDump(key);
      if (!record || !(record.bytes instanceof Uint8Array) || record.bytes.length !== NTAG215_SIZE) continue;
      out.push({
        key: record.key,
        bytes: record.bytes.slice(),
        size: record.size,
        source: record.source,
        savedAt: record.savedAt,
      });
    }
    out.sort((a, b) => b.savedAt - a.savedAt || a.key.localeCompare(b.key));
    return out;
  } catch (err) {
    console.warn('[dumpCache] list failed', err);
    return [];
  }
}
