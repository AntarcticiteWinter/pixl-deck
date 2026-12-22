import type { Amiibo, AmiiboRaw, AmiiboSource } from '../../types';
import fallbackRaw from '../../data/amiibo_fallback.json';
import extraRaw from '../../data/amiibo_extra.json';
import { normalizeAmiiboId } from './normalize';

export const FETCH_TIMEOUT_MS = 15_000;

function toRawList(payload: unknown): AmiiboRaw[] {
  if (Array.isArray(payload)) return payload as AmiiboRaw[];
  if (payload && typeof payload === 'object') {
    const maybe = (payload as { amiibo?: unknown }).amiibo;
    if (Array.isArray(maybe)) return maybe as AmiiboRaw[];
  }
  throw new Error('数据源格式无效：缺少 amiibo[] 数组');
}

export function normalizeRawAmiibo(raw: AmiiboRaw, source: AmiiboSource): Amiibo | null {
  try {
    const key = normalizeAmiiboId(raw.head, raw.tail, raw.variant);
    const parts = key.split('_');
    const release: Record<string, string> = {};
    if (raw.release && typeof raw.release === 'object') {
      for (const [region, date] of Object.entries(raw.release)) {
        if (typeof date === 'string' && date) release[region] = date;
      }
    }
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Unknown Amiibo';
    const amiibo: Amiibo = {
      key,
      head: parts[0],
      tail: parts[1],
      name,
      character: typeof raw.character === 'string' ? raw.character : name,
      amiiboSeries: typeof raw.amiiboSeries === 'string' && raw.amiiboSeries ? raw.amiiboSeries : 'Others',
      gameSeries: typeof raw.gameSeries === 'string' && raw.gameSeries ? raw.gameSeries : 'Others',
      type: typeof raw.type === 'string' && raw.type ? raw.type : 'Figure',
      imgwebp: typeof raw.imgwebp === 'string' ? raw.imgwebp.trim() : '',
      image: typeof raw.image === 'string' ? raw.image.trim() : '',
      release,
      source,
    };
    if (parts[2]) amiibo.variant = parts[2];
    return amiibo;
  } catch (err) {
    console.warn('[catalog] skip invalid amiibo entry', raw, err);
    return null;
  }
}

export function normalizeCatalogPayload(payload: unknown, source: AmiiboSource): Amiibo[] {
  const rawList = toRawList(payload);
  const map = new Map<string, Amiibo>();
  for (const raw of rawList) {
    const amiibo = normalizeRawAmiibo(raw, source);
    if (amiibo) map.set(amiibo.key, amiibo);
  }
  return [...map.values()];
}

export const fallbackCatalog: Amiibo[] = normalizeCatalogPayload(fallbackRaw, 'fallback');
export const extraCatalog: Amiibo[] = normalizeCatalogPayload(extraRaw, 'extra');

/**
 * Three-layer merge (plus user custom cards on top):
 *   fallback (offline base) -> remote / IndexedDB cache -> local extra patch -> custom_amiibos (highest)
 */
export function mergeCatalog(
  primary: Amiibo[] | null | undefined,
  extra: Amiibo[] = extraCatalog,
  custom: Amiibo[] = [],
): Amiibo[] {
  const map = new Map<string, Amiibo>();
  for (const item of fallbackCatalog) map.set(item.key, item);
  if (primary) {
    for (const item of primary) map.set(item.key, item);
  }
  for (const item of extra) map.set(item.key, item);
  for (const item of custom) map.set(item.key, item);
  return [...map.values()];
}

export interface FetchCatalogResult {
  items: Amiibo[];
  fetchedAt: number;
  sourceUrl: string;
}

export async function fetchCatalog(apiUrl: string): Promise<FetchCatalogResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`数据源返回 HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    const items = normalizeCatalogPayload(payload, 'remote');
    if (items.length === 0) {
      throw new Error('数据源返回了空的图鉴列表');
    }
    return { items, fetchedAt: Date.now(), sourceUrl: apiUrl };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`请求超时（${FETCH_TIMEOUT_MS / 1000}s），已保留本地缓存 / 兜底数据`);
    }
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
  }
}
