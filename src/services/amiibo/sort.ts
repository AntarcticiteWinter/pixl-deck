/**
 * Pure, side-effect-free sorting helpers for the catalog grid.
 *
 * "recommended" is an HONEST local heuristic only: it never pretends to know any
 * real-time global popularity. It blends:
 *   1. a static, editorially curated character popularity table (spreads across franchises)
 *   2. a small static series weight table
 *   3. curated reward entries in rewards_zh.json cardRewards (small bonus)
 *   4. local IndexedDB favorites and swipe counts
 *   5. tie-breakers: newest release date, then localized name
 * and finally balances the top window across series so one franchise (e.g. Zelda)
 * cannot occupy the whole first page.
 */
import type { Amiibo, AmiiboSortKey, BindingRecord, ProgressRecord } from '../../types';
import { getZhName, rewardsData } from '../rewards';

export interface SortOption {
  value: AmiiboSortKey;
  label: string;
  hint: string;
}

export const AMIIBO_SORT_OPTIONS: SortOption[] = [
  {
    value: 'recommended',
    label: '推荐热门',
    hint: '按热门角色与系列、核心奖励与本地偏好综合排序（本地静态权重 + 系列均衡，不含任何全网实时热度数据）',
  },
  { value: 'release_desc', label: '最新发售', hint: '按发售日期降序（优先 jp → na → eu → au，缺失日期排末尾）' },
  { value: 'release_asc', label: '最早发售', hint: '按发售日期升序（优先 jp → na → eu → au，缺失日期排末尾）' },
  { value: 'swipes_desc', label: '刷卡次数最多', hint: '按本地累计刷卡次数降序' },
  { value: 'bound_first', label: '已绑定优先', hint: '已绑定 Fixed/ 的卡片置顶' },
  { value: 'favorite_first', label: '已收藏优先', hint: '本地收藏卡片置顶' },
  { value: 'name_asc', label: '名称 A–Z / 拼音', hint: '按中文名 / 原名使用 zh-Hans-CN 排序' },
  { value: 'id_asc', label: '编号升序', hint: '按归一化 amiiboKey 升序' },
];

export const AMIIBO_SORT_KEYS = AMIIBO_SORT_OPTIONS.map((option) => option.value);

export const RECOMMENDED_SORT_HINT = AMIIBO_SORT_OPTIONS[0].hint;

/**
 * Static, editorially curated character heat — matched against the exact amiibo name first.
 * This is NOT real-time market data; it spreads "recommended" across iconic characters from
 * different franchises instead of ranking an entire series identically.
 */
export const CURATED_EXACT_POPULARITY: Record<string, number> = {
  // Mario franchise
  mario: 95,
  luigi: 82,
  peach: 80,
  yoshi: 80,
  bowser: 78,
  'donkey kong': 78,
  rosalina: 60,
  daisy: 58,
  wario: 54,
  'mario - cat': 70,
  'mario - wedding': 66,
  'peach - wedding': 64,
  // Zelda franchise
  'link - tears of the kingdom': 93,
  'zelda - tears of the kingdom': 90,
  'link - archer': 78,
  'link - rider': 70,
  zelda: 76,
  ganondorf: 70,
  'ganondorf - tears of the kingdom': 70,
  'link - ocarina of time': 72,
  "link - majora's mask": 70,
  'link - twilight princess': 70,
  'link - skyward sword': 66,
  'toon link - the wind waker': 66,
  'midna & wolf link': 66,
  mipha: 62,
  daruk: 60,
  revali: 60,
  urbosa: 60,
  guardian: 56,
  sheik: 62,
  'young link': 56,
  // Splatoon
  'inkling girl': 88,
  'inkling boy': 84,
  'inkling squid': 82,
  shiver: 78,
  frye: 76,
  'big man': 76,
  callie: 74,
  marie: 74,
  pearl: 72,
  marina: 72,
  'octoling girl': 64,
  'octoling boy': 64,
  smallfry: 60,
  // Animal Crossing
  isabelle: 86,
  'tom nook': 74,
  'k.k. slider': 72,
  mabel: 68,
  celeste: 68,
  blathers: 66,
  // Smash / other iconic
  pikachu: 88,
  kirby: 86,
  samus: 84,
  'meta knight': 70,
  fox: 64,
  sonic: 68,
  cloud: 68,
  sephiroth: 66,
  steve: 66,
  ryu: 62,
  jigglypuff: 62,
  ness: 58,
  'captain falcon': 58,
};

/** Fallback substring boosts for variants (wedding/cat/colour/retro versions) — intentionally lower. */
export const CURATED_POPULARITY_RULES: Array<{ match: string; weight: number }> = [
  { match: 'link - tears of the kingdom', weight: 60 },
  { match: 'zelda - tears of the kingdom', weight: 58 },
  { match: 'inkling girl', weight: 60 },
  { match: 'inkling boy', weight: 58 },
  { match: 'inkling squid', weight: 56 },
  { match: 'inkling', weight: 50 },
  { match: 'octoling', weight: 48 },
  { match: 'isabelle', weight: 58 },
  { match: 'tom nook', weight: 52 },
  { match: 'k.k. slider', weight: 50 },
  { match: 'mabel', weight: 46 },
  { match: 'celeste', weight: 46 },
  { match: 'blathers', weight: 44 },
  { match: 'shiver', weight: 52 },
  { match: 'frye', weight: 50 },
  { match: 'big man', weight: 50 },
  { match: 'callie', weight: 48 },
  { match: 'marie', weight: 48 },
  { match: 'pearl', weight: 46 },
  { match: 'marina', weight: 46 },
  { match: 'smallfry', weight: 44 },
  { match: 'pikachu', weight: 62 },
  { match: 'kirby', weight: 58 },
  { match: 'samus', weight: 56 },
  { match: 'meta knight', weight: 48 },
  { match: 'ganondorf', weight: 48 },
  { match: 'zelda', weight: 46 },
  { match: 'toon link', weight: 44 },
  { match: 'link', weight: 42 },
  { match: 'mario', weight: 52 },
  { match: 'luigi', weight: 46 },
  { match: 'peach', weight: 46 },
  { match: 'yoshi', weight: 46 },
  { match: 'bowser', weight: 44 },
  { match: 'donkey kong', weight: 46 },
  { match: 'sonic', weight: 44 },
  { match: 'cloud', weight: 44 },
  { match: 'sephiroth', weight: 44 },
  { match: 'steve', weight: 44 },
];

/** Static series weights (kept small — character heat and diversity do the heavy lifting). */
export const HOT_SERIES_WEIGHTS: Record<string, number> = {
  'Legend Of Zelda': 26,
  'The Legend of Zelda': 26,
  Splatoon: 24,
  'Super Smash Bros.': 22,
  'Super Mario Bros.': 20,
  'Animal Crossing': 18,
  Kirby: 16,
  Metroid: 15,
  'Super Mario': 14,
  Pokemon: 12,
  'Fire Emblem': 10,
};

/** Top window gets greedy series balancing so one franchise can't fill the first page. */
export const DIVERSITY_WINDOW = 48;
/** Penalty subtracted per already-picked card of the same series inside the window. */
export const DIVERSITY_PENALTY = 18;
/** Bonus for cards that have hand-curated entries in rewards_zh.json cardRewards. */
export const CORE_REWARD_BONUS = 18;

const CORE_REWARD_KEYS = new Set(Object.keys(rewardsData.cardRewards ?? {}));

export interface AmiiboSortContext {
  progress?: Record<string, ProgressRecord | undefined>;
  bindings?: Record<string, BindingRecord | undefined>;
}

/** release.jp || release.na || release.eu || release.au — null when missing/invalid. */
export function releaseTimestamp(amiibo: Pick<Amiibo, 'release'>): number | null {
  const release = amiibo.release ?? {};
  for (const region of ['jp', 'na', 'eu', 'au'] as const) {
    const raw = release[region];
    if (!raw) continue;
    const ts = Date.parse(raw);
    if (!Number.isNaN(ts)) return ts;
  }
  return null;
}

function compareName(a: Amiibo, b: Amiibo): number {
  const na = getZhName(a) || a.name || '';
  const nb = getZhName(b) || b.name || '';
  const primary = na.localeCompare(nb, 'zh-Hans-CN', { sensitivity: 'base' });
  if (primary !== 0) return primary;
  return a.key.localeCompare(b.key);
}

/** Descending release date, missing dates last. */
function compareReleaseDesc(a: Amiibo, b: Amiibo): number {
  const ta = releaseTimestamp(a);
  const tb = releaseTimestamp(b);
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return tb - ta;
}

/** Ascending release date, missing dates last. */
function compareReleaseAsc(a: Amiibo, b: Amiibo): number {
  const ta = releaseTimestamp(a);
  const tb = releaseTimestamp(b);
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return ta - tb;
}

function curatedPopularity(amiibo: Pick<Amiibo, 'name'>): number {
  const name = (amiibo.name ?? '').trim().toLowerCase();
  const exact = CURATED_EXACT_POPULARITY[name];
  if (exact !== undefined) return exact;
  for (const rule of CURATED_POPULARITY_RULES) {
    if (name.includes(rule.match)) return rule.weight;
  }
  return 0;
}

function seriesKey(amiibo: Amiibo): string {
  return amiibo.amiiboSeries || amiibo.gameSeries || 'Others';
}

export function recommendedScore(amiibo: Amiibo, ctx: AmiiboSortContext = {}): number {
  let score = 0;
  if (CORE_REWARD_KEYS.has(amiibo.key)) score += CORE_REWARD_BONUS;
  score += HOT_SERIES_WEIGHTS[amiibo.amiiboSeries] ?? HOT_SERIES_WEIGHTS[amiibo.gameSeries] ?? 0;
  score += curatedPopularity(amiibo);
  const progress = ctx.progress?.[amiibo.key];
  if (progress?.favorite) score += 30;
  score += Math.min(progress?.count ?? 0, 20) * 3;
  return score;
}

function compareRecommendedBase(a: Amiibo, b: Amiibo, ctx: AmiiboSortContext): number {
  const diff = recommendedScore(b, ctx) - recommendedScore(a, ctx);
  if (diff !== 0) return diff;
  const byDate = compareReleaseDesc(a, b);
  if (byDate !== 0) return byDate;
  return compareName(a, b);
}

/**
 * "recommended" order: base score desc -> release desc -> localized name, then a greedy
 * diversity pass over the first DIVERSITY_WINDOW slots (penalising repeated series),
 * followed by the remaining cards in base order. Deterministic and pure.
 */
function recommendedOrder(items: readonly Amiibo[], ctx: AmiiboSortContext): Amiibo[] {
  const scored = items.map((item) => ({
    item,
    score: recommendedScore(item, ctx),
    series: seriesKey(item),
  }));
  scored.sort(
    (a, b) =>
      b.score - a.score || compareReleaseDesc(a.item, b.item) || compareName(a.item, b.item),
  );
  const used = new Array<boolean>(scored.length).fill(false);
  const pickedBySeries = new Map<string, number>();
  const out: Amiibo[] = [];
  const windowSize = Math.min(DIVERSITY_WINDOW, scored.length);
  for (let step = 0; step < windowSize; step += 1) {
    let bestIndex = -1;
    let bestAdjusted = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < scored.length; i += 1) {
      if (used[i]) continue;
      const entry = scored[i];
      const adjusted = entry.score - (pickedBySeries.get(entry.series) ?? 0) * DIVERSITY_PENALTY;
      // Strictly greater only: equal adjusted scores keep the base order (release desc, name).
      if (adjusted > bestAdjusted + 1e-9) {
        bestAdjusted = adjusted;
        bestIndex = i;
      }
    }
    if (bestIndex === -1) break;
    used[bestIndex] = true;
    const picked = scored[bestIndex];
    out.push(picked.item);
    pickedBySeries.set(picked.series, (pickedBySeries.get(picked.series) ?? 0) + 1);
  }
  for (let i = 0; i < scored.length; i += 1) {
    if (!used[i]) out.push(scored[i].item);
  }
  return out;
}

/** Pure comparator for any supported sort key. Never mutates inputs. */
export function compareAmiibos(a: Amiibo, b: Amiibo, sort: AmiiboSortKey, ctx: AmiiboSortContext = {}): number {
  switch (sort) {
    case 'recommended':
      return compareRecommendedBase(a, b, ctx);
    case 'release_desc': {
      const byDate = compareReleaseDesc(a, b);
      return byDate !== 0 ? byDate : compareName(a, b);
    }
    case 'release_asc': {
      const byDate = compareReleaseAsc(a, b);
      return byDate !== 0 ? byDate : compareName(a, b);
    }
    case 'swipes_desc': {
      const ca = ctx.progress?.[a.key]?.count ?? 0;
      const cb = ctx.progress?.[b.key]?.count ?? 0;
      if (ca !== cb) return cb - ca;
      return compareName(a, b);
    }
    case 'bound_first': {
      const ba = ctx.bindings?.[a.key] ? 1 : 0;
      const bb = ctx.bindings?.[b.key] ? 1 : 0;
      if (ba !== bb) return bb - ba;
      return compareName(a, b);
    }
    case 'favorite_first': {
      const fa = ctx.progress?.[a.key]?.favorite ? 1 : 0;
      const fb = ctx.progress?.[b.key]?.favorite ? 1 : 0;
      if (fa !== fb) return fb - fa;
      return compareName(a, b);
    }
    case 'name_asc':
      return compareName(a, b);
    case 'id_asc':
      return a.key.localeCompare(b.key);
    default:
      return 0;
  }
}

/** Returns a new sorted array; does not mutate the input. */
export function sortAmiibos(items: readonly Amiibo[], sort: AmiiboSortKey, ctx: AmiiboSortContext = {}): Amiibo[] {
  if (sort === 'recommended') return recommendedOrder(items, ctx);
  return [...items].sort((a, b) => compareAmiibos(a, b, sort, ctx));
}
