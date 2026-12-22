import type { AmiiboSortKey, ThemeKey } from './index';

export const SUPPORTED_THEMES = ['zelda', 'splatoon', 'acnh', 'mario', 'plain'] as const satisfies readonly ThemeKey[];
export const SUPPORTED_MODES = ['dark', 'light'] as const;
export type DisplayMode = (typeof SUPPORTED_MODES)[number];

export interface SettingsState {
  theme: ThemeKey;
  /** 深色展柜 / 亮色明快 */
  mode: DisplayMode;
  /** 目录排序方式（持久化到 localStorage，随设置一起保存） */
  sortBy: AmiiboSortKey;
  apiUrl: string;
  /** 可选：切换卡片时自动 +1（默认关闭，不把点选等同于已刷 Switch） */
  autoIncrementOnSelect: boolean;
  demoMode: boolean;
  /** 可选：是否将用户导入的 key_retail.bin 持久化到 IndexedDB（默认仅内存） */
  keyRetailPersist: boolean;
  /** 连接真机后是否自动读取设备根目录的 key_retail.bin（160B，仅本机内存；默认开启） */
  keyRetailAutoRead: boolean;
  /** Whether the first-run guide (AmiiboLink mode setup + usage) has been dismissed. */
  guideSeen: boolean;
}
