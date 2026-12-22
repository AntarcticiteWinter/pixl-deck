import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// GitHub Pages project site: every asset URL must be relative.
export default defineConfig({
  base: './',
  plugins: [vue()],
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
