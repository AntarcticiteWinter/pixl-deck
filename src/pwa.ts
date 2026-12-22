import { registerSW } from 'virtual:pwa-register';
import { pushToast } from './stores/toasts';

let updateServiceWorker: ((reloadPage?: boolean) => Promise<void>) | null = null;

/**
 * Registers the PWA service worker (app-shell precache + bounded image runtime cache).
 * The amiibo API is deliberately NOT handled by the SW: IndexedDB owns the 24h catalog cache.
 */
export function initPwa(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    updateServiceWorker = registerSW({
      immediate: true,
      onNeedRefresh() {
        pushToast('info', '发现 PixlDeck 新版本', '点击“立即刷新”激活最新构建并重新加载页面。', 0, {
          label: '立即刷新',
          run: () => {
            void updateServiceWorker?.(true);
          },
        });
      },
      onOfflineReady() {
        pushToast('success', '应用壳已缓存，可离线打开', '图鉴数据仍由 IndexedDB 与 24 小时自动刷新管理。', 4600);
      },
      onRegisterError(error) {
        console.warn('[pwa] service worker registration failed', error);
      },
    });
  } catch (err) {
    console.warn('[pwa] init failed', err);
  }
}
