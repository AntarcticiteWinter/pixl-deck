import type { Amiibo, AmiiboRaw } from '../../types';
import { normalizeAmiiboId, normalizeHex8 } from './normalize';

export interface CustomCardInput {
  head: string;
  tail: string;
  variant?: string;
  name: string;
  amiiboSeries?: string;
  gameSeries?: string;
  type?: string;
  imageUrl?: string;
}

function safeImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
  } catch {
    /* invalid URL -> ignored */
  }
  return '';
}

function validOptionalHex(value: unknown, label: string): string | undefined {
  if (value === null || value === undefined || String(value).trim() === '') return undefined;
  return normalizeHex8(value as string | number, label);
}

export function buildCustomAmiibo(input: CustomCardInput): Amiibo {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('请填写名称');
  if (name.length > 120) throw new Error('名称过长（最多 120 字符）');
  const head = normalizeHex8(input.head, 'head');
  const tail = normalizeHex8(input.tail, 'tail');
  const variant = validOptionalHex(input.variant, 'variant');
  const key = normalizeAmiiboId(head, tail, variant);
  const amiiboSeries = (input.amiiboSeries ?? '').trim() || 'Others';
  const gameSeries = (input.gameSeries ?? '').trim() || amiiboSeries;
  const type = (input.type ?? '').trim() || 'Figure';
  const imageUrl = safeImageUrl(input.imageUrl);
  return {
    key,
    head,
    tail,
    ...(variant ? { variant } : {}),
    name,
    character: name,
    amiiboSeries,
    gameSeries,
    type,
    imgwebp: imageUrl,
    image: '',
    release: {},
    source: 'custom',
  };
}

export interface ParsedCustomCards {
  records: Amiibo[];
  invalid: number;
  duplicates: number;
}

/** Accepts a JSON array or { items: [...] }; normalizes IDs, validates fields, dedupes by key. */
export function parseCustomCardsJson(text: string): ParsedCustomCards {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (err) {
    throw new Error(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
  }
  let list: unknown;
  if (Array.isArray(payload)) {
    list = payload;
  } else if (payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)) {
    list = (payload as { items: unknown[] }).items;
  } else {
    throw new Error('格式无效：应为 JSON 数组或 { "items": [...] }');
  }
  const items = list as unknown[];
  if (items.length > 5000) throw new Error('条目过多（最多 5000 条）');

  const map = new Map<string, Amiibo>();
  let invalid = 0;
  let duplicates = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') {
      invalid += 1;
      continue;
    }
    const r = raw as Record<string, unknown>;
    try {
      const imageUrl = safeImageUrl(r.imgwebp) || safeImageUrl(r.image) || safeImageUrl(r.imageUrl);
      const record = buildCustomAmiibo({
        head: String(r.head ?? ''),
        tail: String(r.tail ?? ''),
        variant: r.variant === null || r.variant === undefined ? undefined : String(r.variant),
        name: typeof r.name === 'string' ? r.name : '',
        amiiboSeries: typeof r.amiiboSeries === 'string' ? r.amiiboSeries : '',
        gameSeries: typeof r.gameSeries === 'string' ? r.gameSeries : '',
        type: typeof r.type === 'string' ? r.type : '',
        imageUrl,
      });
      if (map.has(record.key)) duplicates += 1;
      map.set(record.key, record);
    } catch {
      invalid += 1;
    }
  }
  return { records: [...map.values()], invalid, duplicates };
}

/** Serializes custom cards into the documented importable JSON format. */
export function serializeCustomCards(cards: Amiibo[]): string {
  const payload = cards.map((card) => ({
    head: card.head,
    tail: card.tail,
    ...(card.variant ? { variant: card.variant } : {}),
    name: card.name,
    character: card.character,
    amiiboSeries: card.amiiboSeries,
    gameSeries: card.gameSeries,
    type: card.type,
    imgwebp: card.imgwebp,
    image: card.image,
    release: card.release,
  }));
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Contract for raw objects stored in IndexedDB custom_amiibos (compatible with normalizeRawAmiibo). */
export type CustomAmiiboStored = AmiiboRaw & { key?: string; source?: string };
