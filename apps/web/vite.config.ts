import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      useCredentials: true, // a login in front of the app has to let the manifest through as well
      manifest: {
        name: 'OpenFumes',
        short_name: 'OpenFumes',
        description: 'Gas prices along your route, reported by drivers.',
        theme_color: '#0a4a94',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallbackDenylist: [/^\/v1\//, /^\/relay/, /^\/sign-in/, /^\/cdn-cgi\//],
        // The text reader is large, so it is fetched when someone first scans a photo, and then kept for use offline.
        runtimeCaching: [{
          urlPattern: /\/assets\/.*\.(onnx|wasm)$/,
          handler: 'CacheFirst',
          options: { cacheName: 'text-reader', expiration: { maxEntries: 3 } },
        }],
      },
    }),
  ],
  worker: { format: 'es' },
  // preview.html is the app as the splash page shows it, to people without an account. The splash page serves only it and
  // assets/, so its registerSW.js and manifest are not found there and nothing is installed.
  build: { rollupOptions: { input: { main: 'index.html', preview: 'preview.html' } } },
  server: {
    // In development the scorer and the relay run beside Vite; in production one host serves all three.
    proxy: {
      '/v1': 'http://127.0.0.1:4180',
      '/relay': { target: 'ws://127.0.0.1:7777', ws: true, rewrite: () => '/' },
    },
  },
  test: { globals: true, environment: 'jsdom', setupFiles: 'src/testSetup.ts' },
});
