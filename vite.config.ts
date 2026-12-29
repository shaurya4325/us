import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';

// relative base works for the APK (Capacitor) and GitHub Pages (/repo/). Two pages: the game and the QR download page.
export default defineConfig({
  base: './',
  server: { watch: { ignored: ['**/release/**', '**/desktop/**', '**/android/**', '**/dist*/**', '**/shots*/**'] } },   // the app builds lock files in there
  plugins: [react(), {
    // tells the game which mood photos exist here (public/photos is git-ignored, so a fresh clone has none and shows initials)
    name: 'photo-list', config() {
      const dir = resolve(__dirname, 'public/photos');
      const list = existsSync(dir) ? readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => f.endsWith('.webp')) : [];
      return { define: { __PHOTOS__: JSON.stringify(list) } };
    },
  }],
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { app: resolve(__dirname, 'index.html'), download: resolve(__dirname, 'download.html') } },
  },
});
