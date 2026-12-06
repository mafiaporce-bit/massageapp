import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Séréna Spa Manager',
        short_name: 'Séréna Spa Manager',
        description: 'Bookings, therapists, leave and inventory for massage spas',
        theme_color: '#2e4a3a',
        background_color: '#f4efe6',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The app shell works offline. The on-device database engine (large files) is
        // downloaded once when first needed and then kept in the cache.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['**/pglite*', '**/engine-*', '**/*.worker-*'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: '/index.html',
        runtimeCaching: [{
          urlPattern: ({ url }) => /\/assets\/.*\.(wasm|data|gz)$/.test(url.pathname) || /\/assets\/(pglite|engine|.*worker).*\.js$/.test(url.pathname),
          handler: 'CacheFirst',
          options: { cacheName: 'on-device-db', expiration: { maxEntries: 20 } },
        }],
      },
    }),
  ],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  worker: { format: 'es' },
  build: { sourcemap: false, chunkSizeWarningLimit: 900 },
})
