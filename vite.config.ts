import { sentryVitePlugin } from '@sentry/bundler-plugins/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN || env.SENTRY_AUTH_TOKEN;
  // Without the key the site still builds, but nobody can sign in. Cloudflare Pages
  // sets CF_PAGES_BRANCH, so only the live site's build stops here.
  if (process.env.CF_PAGES_BRANCH === 'main' && !env.VITE_FIREBASE_API_KEY) {
    throw new Error('VITE_FIREBASE_API_KEY is not set in the Cloudflare Pages production variables, so Google sign-in would fail.');
  }
  return {
    build: {
      sourcemap: sentryAuthToken ? 'hidden' : false,
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.png', 'apple-touch-icon.png', 'icon.svg'],
        manifest: {
          name: 'CISA Literature Inventory',
          short_name: 'CISA Inventory',
          description: 'Literature inventory, count reconciliation, order tracking, and movements ledger.',
          theme_color: '#1f5f8b',
          background_color: '#f6f7f9',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          navigateFallback: '/index.html',
        },
      }),
      // Must come last so source maps cover all transforms; skipped when SENTRY_AUTH_TOKEN is unset.
      ...(sentryAuthToken
        ? [
            sentryVitePlugin({
              org: 'church-in-santa-ana',
              project: 'lit-ledger-web',
              authToken: sentryAuthToken,
              sourcemaps: {
                filesToDeleteAfterUpload: ['./dist/**/*.map'],
              },
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
