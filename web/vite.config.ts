import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'

// The drug data lives one level up (../data/drugs.json), shared with the old Swift app.
// It is imported into the bundle, so it is available offline with no extra caching.
export default defineConfig({
  base: './',
  server: { fs: { allow: ['..'] }, host: true },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'DosageRx',
        short_name: 'DosageRx',
        description: 'Pediatric dose calculator for a licensed physician. Data stays on this device.',
        theme_color: '#F4F8F7',
        background_color: '#F4F8F7',
        display: 'standalone',
        orientation: 'portrait',
        // Relative, so it works under a GitHub Pages sub-path (username.github.io/repo/).
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
    }),
  ],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
