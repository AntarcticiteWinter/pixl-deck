import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages project site: every asset URL must be relative.
export default defineConfig({
  base: './',
  plugins: [
    vue(),
    VitePWA({
      // Prompt the user before activating a new build (lightweight update toast in src/pwa.ts).
      registerType: 'prompt',
      // We register the SW ourselves through virtual:pwa-register.
      injectRegister: false,
      // Manifest icons + manifest.webmanifest are added to precache automatically by the plugin.
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'PixlDeck 像素卡组',
        short_name: 'PixlDeck',
        description: '纯静态 Amiibo 图鉴与 Pixl.js (OLED) Web Bluetooth 遥控台，零后端、零密钥上传。',
        lang: 'zh-CN',
        theme_color: '#050507',
        background_color: '#050507',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache ONLY the app shell (JS/CSS/HTML/local JSON/icons). The amiibo API is handled by
        // IndexedDB + 24h TTL refresh in the app, never by a stale SW cache; no urlPattern below
        // matches amiiboapi.org so those requests always go straight to the network.
        globPatterns: ['**/*.{js,css,html}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        runtimeCaching: [
          {
            // Character images (AmiiboAPI artwork on GitHub raw) — bounded runtime cache.
            urlPattern: ({ url }: { url: URL }) => url.hostname === 'raw.githubusercontent.com',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'amiibo-images-v1',
              expiration: {
                maxEntries: 400,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
  },
  server: {
    host: 'localhost',
    port: 5173,
  },
});
