import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ during writeBundle before Workbox scans dist/
      // so local images are both served at /src/assets/images/... and precached once.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        writeBundle(): void {
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          // Prevent AI Studio uploaded reference attachments under public/assets/aistudio/
          // from shipping in production dist/ while keeping the source reference intact.
          const leakedReferenceDir = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(leakedReferenceDir)) {
            fs.rmSync(leakedReferenceDir, {recursive: true, force: true});
          }
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        // Avoid duplicating icons already matched by manifest.icons and workbox.globPatterns.
        includeAssets: [],
        manifest: {
          name: 'LexiFlow2 — استودیو یادگیری واژگان',
          short_name: 'LexiFlow2',
          description:
            'اپلیکیشن پیشرونده (PWA) محلی‌محور یادگیری واژگان انگلیسی با حریم خصوصی بالا',
          dir: 'rtl',
          lang: 'fa',
          theme_color: '#F8F4EC',
          background_color: '#F8F4EC',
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
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,svg,woff2}'],
          globIgnores: ['assets/aistudio/**', 'pwa-*.png'],
          navigateFallback: 'index.html',
          // Future Phase 2+ Auth/OAuth exclusion policy:
          // Exclude /auth/callback, /oauth/, and Supabase endpoints from navigation fallback,
          // and never cache authenticated API responses (enforce NetworkOnly for private APIs).
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/auth\/callback/,
            /^\/oauth\//,
          ],
        },
        // Disable development SW so local HMR/dev reloads do not serve stale cached assets.
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': ROOT_DIR,
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
