import { reactive } from 'vue';
import type { Amiibo, AmiiboRaw, AmiiboSource, CatalogCacheRecord } from '../types';
import { fetchCatalog, mergeCatalog, extraCatalog, normalizeRawAmiibo } from '../services/amiibo/catalog';
import { getCatalogCache, saveCatalogCache, clearCatalogCache, getAllCustomAmiibos } from '../services/db';
import { settings } from './settings';
import { pushToast } from './toasts';

export type CatalogSource = 'none' | 'fallback' | 'cache' | 'remote';

export const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;

/** Cache is refreshed silently in the background only after 24 hours (or when missing). */
export function isCacheStale(fetchedAt: number, now: number = Date.now()): boolean {
  return !fetchedAt || now - fetchedAt > CATALOG_TTL_MS;
}

export const catalogState = reactive({
  items: [] as Amiibo[],
  /** user-defined cards, loaded from IndexedDB custom_amiibos; highest merge priority */
  custom: [] as Amiibo[],
  source: 'none' as CatalogSource,
  fetchedAt: 0,
  sourceUrl: '',
  loading: false,
  error: '',
  initialized: false,
  cache: null as CatalogCacheRecord | null,
});

/** Remote / cache layer before merging fallback + extra + custom. */
let primaryItems: Amiibo[] | null = null;
let initPromise: Promise<void> | null = null;
let inflight: Promise<boolean> | null = null;

function withSource(items: Amiibo[], source: AmiiboSource): Amiibo[] {
  return items.map((item) => ({ ...item, source }));
}

function rebuildItems(): void {
  catalogState.items = mergeCatalog(primaryItems, extraCatalog, catalogState.custom);
}

function applyFallback(): void {
  primaryItems = null;
  catalogState.source = 'fallback';
  catalogState.fetchedAt = 0;
  catalogState.sourceUrl = '';
  rebuildItems();
}

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return `图鉴更新失败：${message}`;
}

function sanitizeCustomRecords(records: Amiibo[]): Amiibo[] {
  const out: Amiibo[] = [];
  for (const record of records) {
    const normalized = normalizeRawAmiibo(record as unknown as AmiiboRaw, 'custom');
    if (normalized) out.push(normalized);
  }
  return out;
}

/** Called by the custom-cards store after add / delete / import. */
export function applyCustomItems(custom: Amiibo[]): void {
  catalogState.custom = custom;
  rebuildItems();
}

export async function loadCustomItemsFromDb(): Promise<Amiibo[]> {
  try {
    const stored = await getAllCustomAmiibos();
    return sanitizeCustomRecords(stored);
  } catch (err) {
    console.warn('[catalog] load custom cards failed', err);
    return [];
  }
}

export function initCatalog(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      catalogState.custom = await loadCustomItemsFromDb();
    } catch {
      catalogState.custom = [];
    }

    let needsRefresh = true;
    try {
      const cache = await getCatalogCache();
      catalogState.cache = cache;
      if (cache && cache.sourceUrl === settings.apiUrl && cache.items.length > 0) {
        // Stale-while-revalidate: paint cache immediately.
        primaryItems = withSource(cache.items, 'cache');
        catalogState.source = 'cache';
        catalogState.fetchedAt = cache.fetchedAt;
        catalogState.sourceUrl = cache.sourceUrl;
        rebuildItems();
        // Only hit the network automatically when the cache is older than 24h.
        needsRefresh = isCacheStale(cache.fetchedAt);
      } else {
        applyFallback();
        needsRefresh = true;
      }
    } catch (err) {
      console.warn('[catalog] init cache failed', err);
      applyFallback();
    }

    catalogState.initialized = true;
    if (needsRefresh) {
      // Background silent refresh (15s AbortController timeout inside fetchCatalog).
      void refreshCatalog({ silent: true });
    }
  })();
  return initPromise;
}

export interface RefreshCatalogOptions {
  /** Background refresh: show a lightweight toast only when new keys were added. */
  silent?: boolean;
}

export function refreshCatalog(options: RefreshCatalogOptions = {}): Promise<boolean> {
  if (inflight) return inflight;
  const requestedUrl = settings.apiUrl;
  catalogState.loading = true;
  catalogState.error = '';
  inflight = (async () => {
    try {
      const result = await fetchCatalog(requestedUrl);
      // Ignore stale response if the API URL changed while this request was in flight.
      if (requestedUrl !== settings.apiUrl) {
        return false;
      }
      // Compare normalized primary-key sets before/after to report newly added cards.
      const previousKeys = new Set(catalogState.items.map((item) => item.key));
      const added = result.items.reduce((count, item) => (previousKeys.has(item.key) ? count : count + 1), 0);

      primaryItems = withSource(result.items, 'remote');
      catalogState.source = 'remote';
      catalogState.fetchedAt = result.fetchedAt;
      catalogState.sourceUrl = result.sourceUrl;
      rebuildItems();

      const record: CatalogCacheRecord = {
        sourceUrl: result.sourceUrl,
        fetchedAt: result.fetchedAt,
        items: result.items,
      };
      await saveCatalogCache(record);
      catalogState.cache = record;

      if (options.silent && added > 0) {
        pushToast('info', `已同步最新图鉴（新增 ${added} 张）`, `${catalogState.items.length} 条 · 后台静默更新`, 5200);
      }
      return true;
    } catch (err) {
      catalogState.error = describeError(err);
      if (catalogState.items.length === 0 || catalogState.source === 'none') {
        applyFallback();
      }
      return false;
    } finally {
      catalogState.loading = false;
      inflight = null;
    }
  })();
  return inflight;
}

/** Clears ONLY the remote catalog cache (kv store). Custom cards, bindings and progress are untouched. */
export async function clearCatalogCacheAction(): Promise<void> {
  await clearCatalogCache();
  catalogState.cache = null;
}

export function sourceLabel(source: CatalogSource): string {
  switch (source) {
    case 'remote':
      return '在线图鉴';
    case 'cache':
      return '本地缓存';
    case 'fallback':
      return '离线兜底';
    default:
      return '未加载';
  }
}
