export type GameThemeKey = 'zelda' | 'splatoon' | 'acnh' | 'mario';
export type ThemeKey = GameThemeKey | 'plain';
export type RewardThemeKey = GameThemeKey | 'generic';
export type DeviceMode = 'fixed' | 'temp';
export type AmiiboSource = 'remote' | 'cache' | 'fallback' | 'extra' | 'custom';

export type AmiiboSortKey =
  | 'recommended'
  | 'release_desc'
  | 'release_asc'
  | 'swipes_desc'
  | 'bound_first'
  | 'favorite_first'
  | 'name_asc'
  | 'id_asc';

export interface AmiiboRaw {
  amiiboSeries?: string;
  character?: string;
  gameSeries?: string;
  head?: string | number;
  tail?: string | number;
  variant?: string | number;
  name?: string;
  image?: string;
  imgwebp?: string;
  release?: Record<string, string | null | undefined> | null;
  type?: string;
}

export interface Amiibo {
  /** normalizeAmiiboId(head, tail, variant?) — unique primary key across the app */
  key: string;
  head: string;
  tail: string;
  variant?: string;
  name: string;
  character: string;
  amiiboSeries: string;
  gameSeries: string;
  type: string;
  imgwebp: string;
  image: string;
  release: Record<string, string>;
  source: AmiiboSource;
}

export interface CatalogCacheRecord {
  sourceUrl: string;
  fetchedAt: number;
  items: Amiibo[];
}

export interface BindingRecord {
  key: string;
  head: string;
  tail: string;
  variant?: string;
  /** file name inside ${DRIVE}/Fixed/ — always `${key}.bin` */
  fileName: string;
  size: number;
  boundAt: number;
  lastVerifiedAt: number;
  metaUpdated: boolean;
}

export interface ProgressRecord {
  key: string;
  count: number;
  favorite: boolean;
  /** local timezone date, YYYY-MM-DD */
  dailyDate: string;
  dailyCount: number;
  lastScanAt: number | null;
}

export type DirectDumpSource = 'generated' | 'uploaded' | 'device';

/** A locally cached 540B NTAG215 dump used for AmiiboLink read/write-mode direct push. */
export interface DirectDumpRecord {
  key: string;
  bytes: Uint8Array;
  size: number;
  source: DirectDumpSource;
  savedAt: number;
}

export type UnlockType = 'daily_drop' | 'battle_wins' | 'fixed_unlock' | 'villager' | 'fp_fighter';

export interface RewardDrop {
  id: string;
  nameZh: string;
  rarity: 'common' | 'rare' | 'epic';
  /**
   * Exact percentage — ONLY filled when verified against decompiled text / official sources
   * (e.g. imported via scripts/import-botw-drops.ts). Omitted when unverified.
   */
  rate?: number;
  source?: string;
}

export interface RewardMilestone {
  count: number;
  title: string;
  reward: string;
  description: string;
}

export interface RewardSet {
  game?: string;
  unlockType?: UnlockType;
  condition?: string;
  source?: string;
  sourceUrl?: string;
  verified?: boolean;
  drops: RewardDrop[];
  rules: string[];
  milestones: RewardMilestone[];
}

export interface RewardThemeConfig {
  label: string;
  tagline: string;
  amiiboSeries: string[];
  gameSeries: string[];
  dailyLimit: number | null;
  dailyNote: string;
}

export interface RewardsData {
  version: number;
  updatedAt: string;
  note: string;
  disclaimer?: string;
  unlockTypes?: Record<UnlockType, string>;
  themes: Record<GameThemeKey, RewardThemeConfig>;
  rewards: Record<GameThemeKey, RewardSet>;
  /** Per-card overrides merged on top of the theme reward set (keyed by normalizeAmiiboId). */
  cardRewards?: Record<string, Partial<RewardSet>>;
  genericRewards: RewardSet;
  zhSeries: Record<string, string>;
  zhNames: Record<string, string>;
  /**
   * Collision overrides keyed by English name -> series -> Chinese name, for
   * characters that share an English name but differ across series
   * (e.g. Animal Crossing "Diana" vs Pragmata "Diana").
   */
  zhNamesBySeries?: Record<string, Record<string, string>>;
}
