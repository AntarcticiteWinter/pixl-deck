import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Amiibo, BindingRecord, CatalogCacheRecord, DirectDumpRecord, ProgressRecord } from '../types';

interface PixlDeckDB extends DBSchema {
  kv: {
    key: string;
    value: unknown;
  };
  bindings: {
    key: string;
    value: BindingRecord;
  };
  progress: {
    key: string;
    value: ProgressRecord;
  };
  /** User-defined cards. Highest priority in the catalog; never cleared with remote cache. */
  custom_amiibos: {
    key: string;
    value: Amiibo;
  };
  /** 540B signed dumps for AmiiboLink direct push, cached per normalized card key. */
  direct_dumps: {
    key: string;
    value: DirectDumpRecord;
  };
}

const DB_NAME = 'pixldeck';
const DB_VERSION = 3;

let dbPromise: Promise<IDBPDatabase<PixlDeckDB>> | null = null;

function getDB(): Promise<IDBPDatabase<PixlDeckDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PixlDeckDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('bindings')) db.createObjectStore('bindings', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('custom_amiibos')) {
          db.createObjectStore('custom_amiibos', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('direct_dumps')) {
          db.createObjectStore('direct_dumps', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

/* ------------------------------------------------------------------ */
/* Catalog cache (full catalog MUST live in IndexedDB, never in LS)    */
/* ------------------------------------------------------------------ */

const CATALOG_KEY = 'catalog-cache';

export async function getCatalogCache(): Promise<CatalogCacheRecord | null> {
  try {
    const db = await getDB();
    const record = (await db.get('kv', CATALOG_KEY)) as CatalogCacheRecord | undefined;
    if (
      record &&
      typeof record.sourceUrl === 'string' &&
      typeof record.fetchedAt === 'number' &&
      Array.isArray(record.items)
    ) {
      return record;
    }
    return null;
  } catch (err) {
    console.warn('[db] read catalog cache failed', err);
    return null;
  }
}

export async function saveCatalogCache(record: CatalogCacheRecord): Promise<void> {
  try {
    const db = await getDB();
    await db.put('kv', record, CATALOG_KEY);
  } catch (err) {
    console.warn('[db] write catalog cache failed', err);
  }
}

export async function clearCatalogCache(): Promise<void> {
  try {
    const db = await getDB();
    await db.delete('kv', CATALOG_KEY);
  } catch (err) {
    console.warn('[db] clear catalog cache failed', err);
  }
}

/* ------------------------------------------------------------------ */
/* Optional key material (only when user explicitly opts in)           */
/* ------------------------------------------------------------------ */

export async function getStoredKeyRetail(): Promise<ArrayBuffer | null> {
  try {
    const db = await getDB();
    const value = await db.get('kv', 'key-retail');
    return value instanceof ArrayBuffer ? value : null;
  } catch {
    return null;
  }
}

export async function storeKeyRetail(buffer: ArrayBuffer): Promise<void> {
  const db = await getDB();
  await db.put('kv', buffer, 'key-retail');
}

export async function removeStoredKeyRetail(): Promise<void> {
  try {
    const db = await getDB();
    await db.delete('kv', 'key-retail');
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Generic kv values (small persistent state, e.g. inventory memo)     */
/* ------------------------------------------------------------------ */

export async function getKvValue<T>(key: string): Promise<T | null> {
  try {
    const db = await getDB();
    const value = await db.get('kv', key);
    return (value ?? null) as T | null;
  } catch {
    return null;
  }
}

export async function putKvValue(key: string, value: unknown): Promise<void> {
  try {
    const db = await getDB();
    await db.put('kv', value, key);
  } catch (err) {
    console.warn('[db] write kv failed', err);
  }
}

/* ------------------------------------------------------------------ */
/* Fixed-card bindings                                                 */
/* ------------------------------------------------------------------ */

export async function getAllBindings(): Promise<BindingRecord[]> {
  try {
    const db = await getDB();
    return await db.getAll('bindings');
  } catch (err) {
    console.warn('[db] read bindings failed', err);
    return [];
  }
}

export async function putBinding(record: BindingRecord): Promise<void> {
  try {
    const db = await getDB();
    await db.put('bindings', record);
  } catch (err) {
    console.warn('[db] write binding failed', err);
  }
}

export async function deleteBinding(key: string): Promise<void> {
  try {
    const db = await getDB();
    await db.delete('bindings', key);
  } catch (err) {
    console.warn('[db] delete binding failed', err);
  }
}

/** Replace the whole bindings store after a successful device reconcile. */
export async function replaceBindings(records: BindingRecord[]): Promise<void> {
  try {
    const db = await getDB();
    const tx = db.transaction('bindings', 'readwrite');
    await tx.store.clear();
    for (const record of records) {
      await tx.store.put(record);
    }
    await tx.done;
  } catch (err) {
    console.warn('[db] replace bindings failed', err);
  }
}

/* ------------------------------------------------------------------ */
/* Scan progress                                                       */
/* ------------------------------------------------------------------ */

export async function getAllProgress(): Promise<ProgressRecord[]> {
  try {
    const db = await getDB();
    return await db.getAll('progress');
  } catch (err) {
    console.warn('[db] read progress failed', err);
    return [];
  }
}

export async function putProgress(record: ProgressRecord): Promise<void> {
  try {
    const db = await getDB();
    await db.put('progress', record);
  } catch (err) {
    console.warn('[db] write progress failed', err);
  }
}

/* ------------------------------------------------------------------ */
/* User custom cards (kept across remote-cache clears and refreshes)   */
/* ------------------------------------------------------------------ */

export async function getAllCustomAmiibos(): Promise<Amiibo[]> {
  try {
    const db = await getDB();
    return await db.getAll('custom_amiibos');
  } catch (err) {
    console.warn('[db] read custom amiibos failed', err);
    return [];
  }
}

export async function putCustomAmiibo(record: Amiibo): Promise<void> {
  const db = await getDB();
  await db.put('custom_amiibos', record);
}

export async function putCustomAmiibos(records: Amiibo[]): Promise<void> {
  if (records.length === 0) return;
  const db = await getDB();
  const tx = db.transaction('custom_amiibos', 'readwrite');
  for (const record of records) {
    await tx.store.put(record);
  }
  await tx.done;
}

export async function deleteCustomAmiibo(key: string): Promise<void> {
  const db = await getDB();
  await db.delete('custom_amiibos', key);
}

/* ------------------------------------------------------------------ */
/* AmiiboLink direct-push dump cache (540B, local only)                */
/* ------------------------------------------------------------------ */

export async function getDirectDump(key: string): Promise<DirectDumpRecord | null> {
  try {
    const db = await getDB();
    const record = await db.get('direct_dumps', key);
    if (!record || !(record.bytes instanceof Uint8Array) || record.bytes.length !== 540) return null;
    return record;
  } catch (err) {
    console.warn('[db] read direct dump failed', err);
    return null;
  }
}

export async function putDirectDump(record: DirectDumpRecord): Promise<void> {
  const db = await getDB();
  await db.put('direct_dumps', record);
}

export async function deleteDirectDump(key: string): Promise<void> {
  try {
    const db = await getDB();
    await db.delete('direct_dumps', key);
  } catch (err) {
    console.warn('[db] delete direct dump failed', err);
  }
}

export async function getAllDirectDumpKeys(): Promise<string[]> {
  try {
    const db = await getDB();
    const keys = await db.getAllKeys('direct_dumps');
    return keys.map((k) => String(k));
  } catch {
    return [];
  }
}
