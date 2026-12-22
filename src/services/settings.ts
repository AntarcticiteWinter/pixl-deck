import { SUPPORTED_MODES, SUPPORTED_THEMES, type DisplayMode, type SettingsState } from '../types/settings';
import type { AmiiboSortKey } from '../types';
import { AMIIBO_SORT_KEYS } from './amiibo/sort';

export const DEFAULT_API_URL = 'https://amiiboapi.org/api/amiibo/';

const STORAGE_KEY = 'pixldeck:settings:v1';

function isSortKey(value: unknown): value is AmiiboSortKey {
  return typeof value === 'string' && (AMIIBO_SORT_KEYS as readonly string[]).includes(value);
}

function isTheme(value: unknown): value is SettingsState['theme'] {
  return typeof value === 'string' && (SUPPORTED_THEMES as readonly string[]).includes(value);
}

function isMode(value: unknown): value is DisplayMode {
  return typeof value === 'string' && (SUPPORTED_MODES as readonly string[]).includes(value);
}

function validApiUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return DEFAULT_API_URL;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return DEFAULT_API_URL;
    return url.toString();
  } catch {
    return DEFAULT_API_URL;
  }
}

function loadSettings(): SettingsState {
  const fallback: SettingsState = {
    theme: 'zelda',
    mode: 'dark',
    sortBy: 'recommended',
    apiUrl: DEFAULT_API_URL,
    autoIncrementOnSelect: false,
    demoMode: false,
    keyRetailPersist: false,
    keyRetailAutoRead: true,
    guideSeen: false,
  };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SettingsState>;
    return {
      theme: isTheme(parsed.theme) ? parsed.theme : fallback.theme,
      mode: isMode(parsed.mode) ? parsed.mode : fallback.mode,
      sortBy: isSortKey(parsed.sortBy) ? parsed.sortBy : fallback.sortBy,
      apiUrl: validApiUrl(parsed.apiUrl),
      autoIncrementOnSelect: parsed.autoIncrementOnSelect === true,
      demoMode: parsed.demoMode === true,
      keyRetailPersist: parsed.keyRetailPersist === true,
      keyRetailAutoRead: parsed.keyRetailAutoRead !== false,
      guideSeen: parsed.guideSeen === true,
    };
  } catch {
    return fallback;
  }
}

export const settings: SettingsState = loadSettings();
