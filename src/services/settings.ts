import { SUPPORTED_THEMES, type SettingsState } from '../types/settings';

export const DEFAULT_API_URL = 'https://amiiboapi.org/api/amiibo/';

const STORAGE_KEY = 'pixldeck:settings:v1';

function isTheme(value: unknown): value is SettingsState['theme'] {
  return typeof value === 'string' && (SUPPORTED_THEMES as readonly string[]).includes(value);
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
    apiUrl: DEFAULT_API_URL,
    autoIncrementOnSelect: false,
    demoMode: false,
    keyRetailPersist: false,
  };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SettingsState>;
    return {
      theme: isTheme(parsed.theme) ? parsed.theme : fallback.theme,
      apiUrl: validApiUrl(parsed.apiUrl),
      autoIncrementOnSelect: parsed.autoIncrementOnSelect === true,
      demoMode: parsed.demoMode === true,
      keyRetailPersist: parsed.keyRetailPersist === true,
    };
  } catch {
    return fallback;
  }
}

export const settings: SettingsState = loadSettings();
