/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// Base path for GitHub Pages deployments (e.g. VITE_BASE=/orrery/). Defaults to '/'.
const base = process.env.VITE_BASE ?? '/';

// The start-up screen (index.html) names the build, and on CI the commit, it came from.
const sha = process.env.GITHUB_SHA?.slice(0, 7);
const build = sha ? `${pkg.version} (${sha})` : pkg.version;

export default defineConfig({
  base,
  plugins: [
    react(),
    {
      name: 'orrery-build-stamp',
      transformIndexHtml: (html) => html.replace('data-build=""', `data-build="${build}"`),
    },
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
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
