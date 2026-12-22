export type ThemeKey = 'zelda' | 'splatoon' | 'acnh' | 'mario';
export type RewardThemeKey = ThemeKey | 'generic';
export type DeviceMode = 'fixed' | 'temp';
export type AmiiboSource = 'remote' | 'cache' | 'fallback' | 'extra';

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

export interface RewardDrop {
  id: string;
  name: string;
  rarity: 'common' | 'rare' | 'epic';
  probability: number;
}

export interface RewardMilestone {
  count: number;
  title: string;
  reward: string;
  description: string;
}

export interface RewardSet {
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
  themes: Record<ThemeKey, RewardThemeConfig>;
  rewards: Record<ThemeKey, RewardSet>;
  genericRewards: RewardSet;
  zhSeries: Record<string, string>;
  zhNames: Record<string, string>;
}
