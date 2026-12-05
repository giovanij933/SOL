/**
 * End-to-end tests against the production build (`vite build` + `vite preview`).
 *
 * CI machines have no GPU, so Chromium renders with SwiftShader:
 * - `webgl2`: SwiftShader GL through ANGLE. Every functional and precision test runs here.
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
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    reducedMotion: 'reduce',
    trace: 'off',
  },
  projects: [
    {
      name: 'webgl2',
      grepInvert: /@webgpu/,
      use: {
        browserName: 'chromium',
        launchOptions: {
          args: [
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
          ],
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
