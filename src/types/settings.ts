import type { ThemeKey } from './index';

export const SUPPORTED_THEMES = ['zelda', 'splatoon', 'acnh', 'mario'] as const satisfies readonly ThemeKey[];

export interface SettingsState {
  theme: ThemeKey;
  apiUrl: string;
  /** 可选：切换卡片时自动 +1（默认关闭，不把点选等同于已刷 Switch） */
  autoIncrementOnSelect: boolean;
  demoMode: boolean;
  /** 可选：是否将用户导入的 key_retail.bin 持久化到 IndexedDB（默认仅内存） */
  keyRetailPersist: boolean;
}
