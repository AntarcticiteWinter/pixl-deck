import type {
  Amiibo,
  GameThemeKey,
  RewardSet,
  RewardThemeConfig,
  RewardThemeKey,
  RewardsData,
  UnlockType,
} from '../types';
import raw from '../data/rewards_zh.json';

export const rewardsData = raw as unknown as RewardsData;

export const THEME_KEYS: GameThemeKey[] = ['zelda', 'splatoon', 'acnh', 'mario'];

export const UNLOCK_TYPE_LABELS: Record<UnlockType, string> = rewardsData.unlockTypes ?? {
  daily_drop: '每日随机掉落',
  battle_wins: '对战胜场解锁',
  fixed_unlock: '固定 / 兼容解锁',
  villager: '居民 / 角色邀请',
  fp_fighter: '斗士 FP / 通用奖励',
};

export function getThemeConfig(theme: RewardThemeKey): RewardThemeConfig | null {
  if (theme === 'generic') return null;
  return rewardsData.themes[theme] ?? null;
}

export function getRewardSet(theme: RewardThemeKey): RewardSet {
  if (theme === 'generic') return rewardsData.genericRewards;
  return rewardsData.rewards[theme] ?? rewardsData.genericRewards;
}

/**
 * Card-specific reward set: theme-level entry merged with cardRewards[key] overrides
 * (drops/rules/milestones are replaced as a whole when provided by the override).
 */
export function getCardRewardSet(amiibo: Pick<Amiibo, 'key' | 'amiiboSeries' | 'gameSeries'>): RewardSet {
  const base = getRewardSet(resolveRewardTheme(amiibo));
  const override = rewardsData.cardRewards?.[amiibo.key];
  if (!override) return base;
  return {
    ...base,
    ...override,
    drops: override.drops ?? base.drops,
    rules: override.rules ?? base.rules,
    milestones: override.milestones ?? base.milestones,
  };
}

/** Resolve which of the four reward themes an amiibo belongs to. */
export function resolveRewardTheme(amiibo: Pick<Amiibo, 'amiiboSeries' | 'gameSeries'>): RewardThemeKey {
  for (const key of THEME_KEYS) {
    const config = rewardsData.themes[key];
    if (config.amiiboSeries.includes(amiibo.amiiboSeries) || config.gameSeries.includes(amiibo.gameSeries)) {
      return key;
    }
  }
  return 'generic';
}

export function getZhName(amiibo: Pick<Amiibo, 'name'> & Partial<Pick<Amiibo, 'amiiboSeries'>>): string {
  const collision = rewardsData.zhNamesBySeries?.[amiibo.name];
  if (collision && amiibo.amiiboSeries) {
    const bySeries = collision[amiibo.amiiboSeries];
    if (bySeries) return bySeries;
  }
  const exact = rewardsData.zhNames[amiibo.name];
  if (exact) return exact;
  // Composite fallback: "<character> - <variant>" where both parts are known
  // (covers e.g. all 90 Mario Sports Superstars character × sport cards).
  const composite = /^(.+?)\s+-\s+(.+)$/.exec(amiibo.name);
  if (composite) {
    const base = rewardsData.zhNames[composite[1]];
    const suffix = NAME_SUFFIX_ZH[composite[2]];
    if (base && suffix) return `${base}（${suffix}）`;
  }
  return amiibo.name;
}

/** True when the card has a curated or composite Chinese name (not just the English original). */
export function hasZhTranslation(amiibo: Pick<Amiibo, 'name'> & Partial<Pick<Amiibo, 'amiiboSeries'>>): boolean {
  return getZhName(amiibo) !== amiibo.name;
}

/** Displayed name contains CJK characters (used to decide whether to show the "no official zh name" chip). */
export function containsCjk(value: string): boolean {
  return /[\u3400-\u9fff]/.test(value);
}

const NAME_SUFFIX_ZH: Record<string, string> = {
  // Mario Sports Superstars
  Baseball: '棒球',
  Soccer: '足球',
  Tennis: '网球',
  Golf: '高尔夫',
  'Horse Racing': '赛马',
  // editions / variants
  Wedding: '婚礼',
  Cat: '猫',
  'Gold Edition': '黄金版',
  'Silver Edition': '银色版',
  'Player 2': '玩家 2',
  'My Mario Wooden Blocks': '我的马力欧木制积木',
  'Power Up Band': '能量手环',
  'Metroid Dread': '密特罗德 生存恐惧',
  // outfits / modes
  Jacket: '夹克',
  Coat: '大衣',
  Kimono: '和服',
  Sweater: '毛衣',
  Dress: '连衣裙',
  Alterna: '阿尔忒那',
  'Side Order': 'Side Order',
};

export function getZhSeries(series: string): string {
  return rewardsData.zhSeries[series] ?? series;
}

export function getDailyLimit(theme: RewardThemeKey): number | null {
  const config = getThemeConfig(theme);
  return config ? config.dailyLimit : null;
}

export function getDailyNote(theme: RewardThemeKey): string {
  const config = getThemeConfig(theme);
  return config ? config.dailyNote : '每次有效刷卡计入累计次数，可在展柜中手动校准。';
}

export function getUnlockTypeLabel(type: UnlockType | undefined): string {
  return type ? UNLOCK_TYPE_LABELS[type] ?? type : '社区整理';
}

/** True when every drop has a verified numeric rate (used for the "合计 100%" badge). */
export function hasCompleteRates(drops: RewardSet['drops']): boolean {
  return drops.length > 0 && drops.every((d) => typeof d.rate === 'number');
}

export function sumRates(drops: RewardSet['drops']): number {
  return drops.reduce((sum, d) => sum + (typeof d.rate === 'number' ? d.rate : 0), 0);
}
