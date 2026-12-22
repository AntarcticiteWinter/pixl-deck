import { reactive, watch } from 'vue';
import { settings as loadedSettings } from '../services/settings';
import type { SettingsState } from '../types/settings';

const STORAGE_KEY = 'pixldeck:settings:v1';

export const settings = reactive<SettingsState>({ ...loadedSettings });

export function applyTheme(theme: SettingsState['theme']): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
  }
}

export function initSettings(): void {
  applyTheme(settings.theme);
  watch(
    () => ({ ...settings }),
    (value) => {
      applyTheme(value.theme);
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
