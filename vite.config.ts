/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// Base path for GitHub Pages deployments (e.g. VITE_BASE=/orrery/). Defaults to '/'.
const base = process.env.VITE_BASE ?? '/';

// The start-up screen (index.html) names the build, and on CI the commit, it came from.
const sha = process.env.GITHUB_SHA?.slice(0, 7);
const build = sha ? `${pkg.version} (${sha})` : pkg.version;

// Maps larger than 1024 px are kept by the service worker as they are first used, in a cache
// named after every map's contents: a changed map gets a new cache, and app/pwa.ts deletes
// the old ones. (Their file names never change.)
const texturesDir = fileURLToPath(new URL('./public/textures/', import.meta.url));
const mapsHash = createHash('sha256');
for (const name of readdirSync(texturesDir).sort()) {
  mapsHash.update(name).update(readFileSync(texturesDir + name));
}
const mapsCache = `orrery-maps-${mapsHash.digest('hex').slice(0, 12)}`;

export default defineConfig({
  base,
  plugins: [
    react(),
    {
      name: 'orrery-build-stamp',
      transformIndexHtml: (html) => html.replace('data-build=""', `data-build="${build}"`),
    },
    // Installable, and offline after the first visit (app/pwa.ts registers the worker).
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Orrery',
        short_name: 'Orrery',
        description:
          'A scientifically accurate 3D solar system and planetarium: live positions, ' +
          "tonight's sky and upcoming events, offline.",
        lang: 'en',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      // The manifest's icons are for installing, which happens online: not kept.
      includeManifestIcons: false,
      workbox: {
        // Kept at install: the code, its fonts, the data (the city list and the belts
        // included) and every body's first map (1024 px wide or less), about 10 MB.
        globPatterns: [
          '**/*.{js,css,html,svg,woff2}',
          'data/*',
          'textures/manifest.json',
          'textures/*-{720,1024}.jpg',
          'textures/*.png',
        ],
        globIgnores: ['**/*.map'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        // Control the page from the first visit on: maps it loads from then on are kept.
        clientsClaim: true,
        runtimeCaching: [
          {
            urlPattern: /\/textures\/[^/]+\.(?:jpg|png)$/,
            handler: 'CacheFirst',
            options: { cacheName: mapsCache, expiration: { maxEntries: 64 } },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __MAPS_CACHE__: JSON.stringify(mapsCache),
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: true,
    // A tripwire for unplanned growth (1,502 kB with the sky view; three.js is most of it).
    // Splitting the bundle is M4 work (ROADMAP.md).
    chunkSizeWarningLimit: 1600,
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    pool: 'threads',
  },
});
