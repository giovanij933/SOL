/**
 * End-to-end tests against the production build (`vite build` + `vite preview`).
 *
 * CI machines have no GPU, so Chromium renders with SwiftShader:
 * - `webgl2`: WebGL on SwiftShader, Chromium's software fallback, with the page itself
 *   composited on the CPU. Every functional and precision test runs here. Not
 *   `--use-angle=swiftshader`: that moves all drawing, compositing and screenshots included,
 *   onto SwiftShader, several times slower. On CI's first run with it, screenshots and
 *   exposure waits timed out.
 * - `webgpu`: Dawn on SwiftShader Vulkan, with ANGLE on Vulkan too (with ANGLE on GL, Chrome
 *   cannot present a WebGPU canvas and destroys the device after the first frame). Slow
 *   (about a frame a second), so only tests tagged @webgpu run here.
 */

import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  // Software rendering is CPU-bound: two browsers at a time at most.
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  // On CI, `list` too: each test's result and duration in the job's log.
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    reducedMotion: 'reduce',
    trace: 'off',
    // The service worker would store 9 MB in the background of every test: only the
    // offline spec lets it run.
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'webgl2',
      grepInvert: /@webgpu/,
      use: {
        browserName: 'chromium',
        launchOptions: {
          args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
    {
      name: 'webgpu',
      grep: /@webgpu/,
      use: {
        browserName: 'chromium',
        launchOptions: {
          args: [
            '--enable-unsafe-webgpu',
            '--enable-unsafe-swiftshader',
            '--use-angle=vulkan',
            '--use-vulkan=swiftshader',
            '--enable-features=Vulkan',
          ],
        },
      },
    },
  ],
  webServer: {
    command: `pnpm build && pnpm preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
