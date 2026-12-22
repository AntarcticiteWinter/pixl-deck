import type { Amiibo, RewardSet, RewardThemeConfig, RewardThemeKey, RewardsData, ThemeKey } from '../types';
import raw from '../data/rewards_zh.json';

export const rewardsData = raw as unknown as RewardsData;

export const THEME_KEYS: ThemeKey[] = ['zelda', 'splatoon', 'acnh', 'mario'];

export function getThemeConfig(theme: RewardThemeKey): RewardThemeConfig | null {
  if (theme === 'generic') return null;
  return rewardsData.themes[theme] ?? null;
}

export function getRewardSet(theme: RewardThemeKey): RewardSet {
  if (theme === 'generic') return rewardsData.genericRewards;
  return rewardsData.rewards[theme] ?? rewardsData.genericRewards;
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

export function getZhName(amiibo: Pick<Amiibo, 'name'>): string {
  return rewardsData.zhNames[amiibo.name] ?? amiibo.name;
}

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
