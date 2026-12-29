import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { rmSync } from 'node:fs';

// relative base works for the APK (Capacitor) and GitHub Pages (/repo/). Two pages: the game and the QR download page.
export default defineConfig({
  base: './',
  server: { watch: { ignored: ['**/release/**', '**/desktop/**', '**/android/**'] } },   // the app builds lock files in there
  plugins: [react(), {
    // personal photos never ship unless a private build asks for them
    name: 'no-photos', apply: 'build', closeBundle() { if (process.env.VITE_PHOTOS !== '1') rmSync(resolve(__dirname, 'dist/photos'), { recursive: true, force: true }); },
  }],
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { app: resolve(__dirname, 'index.html'), download: resolve(__dirname, 'download.html') } },
  },
});
