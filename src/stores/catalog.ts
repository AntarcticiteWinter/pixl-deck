import { reactive } from 'vue';
import type { Amiibo, AmiiboSource, CatalogCacheRecord } from '../types';
import { fetchCatalog, mergeCatalog, extraCatalog } from '../services/amiibo/catalog';
import { getCatalogCache, saveCatalogCache, clearCatalogCache } from '../services/db';
import { settings } from './settings';

export type CatalogSource = 'none' | 'fallback' | 'cache' | 'remote';

export const catalogState = reactive({
  items: [] as Amiibo[],
  source: 'none' as CatalogSource,
  fetchedAt: 0,
  sourceUrl: '',
  loading: false,
  error: '',
  initialized: false,
  cache: null as CatalogCacheRecord | null,
});

let initPromise: Promise<void> | null = null;
let inflight: Promise<boolean> | null = null;

function withSource(items: Amiibo[], source: AmiiboSource): Amiibo[] {
  return items.map((item) => ({ ...item, source }));
}

function applyFallback(): void {
  catalogState.items = mergeCatalog(extraCatalog);
  catalogState.source = 'fallback';
  catalogState.fetchedAt = 0;
}

function describeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return `图鉴更新失败：${message}`;
}

export function initCatalog(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const cache = await getCatalogCache();
      catalogState.cache = cache;
      if (cache && cache.sourceUrl === settings.apiUrl && cache.items.length > 0) {
        // Stale-while-revalidate: paint cache immediately, refresh silently in the background.
        catalogState.items = mergeCatalog(withSource(cache.items, 'cache'));
        catalogState.source = 'cache';
        catalogState.fetchedAt = cache.fetchedAt;
        catalogState.sourceUrl = cache.sourceUrl;
      } else {
        applyFallback();
      }
    } catch (err) {
      console.warn('[catalog] init cache failed', err);
      applyFallback();
    }
    catalogState.initialized = true;
    // Background refresh (not awaited) — 15s AbortController timeout inside fetchCatalog.
    void refreshCatalog();
  })();
  return initPromise;
}

export function refreshCatalog(): Promise<boolean> {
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
      catalogState.items = mergeCatalog(withSource(result.items, 'remote'));
      catalogState.source = 'remote';
      catalogState.fetchedAt = result.fetchedAt;
      catalogState.sourceUrl = result.sourceUrl;
      const record: CatalogCacheRecord = {
        sourceUrl: result.sourceUrl,
        fetchedAt: result.fetchedAt,
        items: result.items,
      };
      await saveCatalogCache(record);
      catalogState.cache = record;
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
