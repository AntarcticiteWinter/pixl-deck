import { reactive, watch } from 'vue';
import { settings as loadedSettings } from '../services/settings';
import type { DisplayMode, SettingsState } from '../types/settings';

const STORAGE_KEY = 'pixldeck:settings:v1';

export const settings = reactive<SettingsState>({ ...loadedSettings });

export function applyTheme(theme: SettingsState['theme'], mode: DisplayMode = settings.mode): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.mode = mode;
  }
}

export function initSettings(): void {
  applyTheme(settings.theme, settings.mode);
  watch(
    () => ({ ...settings }),
    (value) => {
      applyTheme(value.theme, value.mode);
      try {
        // Only tiny preferences live in localStorage. The full catalog stays in IndexedDB.
        localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
      } catch (err) {
        console.warn('[settings] persist failed', err);
      }
    },
    { deep: true },
  );
}

export function updateSettings(patch: Partial<SettingsState>): void {
  Object.assign(settings, patch);
}
