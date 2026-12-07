// Which Chromium graphics switches render the app fastest here? For each set: the WebGL and
// WebGPU adapters the page sees, the backend the app picks, time to first frame, frame rate,
// and the time a screenshot takes.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const m of [`${process.cwd()}/node_modules/@playwright/test`, '@playwright/test', 'playwright']) {
    try {
      return require(m);
    } catch {}
  }
  throw new Error('Playwright not found');
})();

const BASE = process.env.PROBE_URL ?? 'http://localhost:4173/';
const T = 't=2026-12-05T13:00:00Z';
const SS = '--enable-unsafe-swiftshader';
const VK = ['--use-angle=vulkan', '--use-vulkan=swiftshader', '--enable-features=Vulkan'];
const configs = [
  ['gl: CI now', ['--ignore-gpu-blocklist', SS], '?gl=1'],
  ['gl: angle=swiftshader', ['--use-angle=swiftshader', SS], '?gl=1'],
  ['gl: angle=gl (mesa)', ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist'], '?gl=1'],
  ['gl: angle=vulkan swiftshader', [...VK, SS], '?gl=1'],
  ['gl: no gpu compositing', ['--ignore-gpu-blocklist', SS, '--disable-gpu-compositing'], '?gl=1'],
  ['gl: full chromium, CI now', ['--ignore-gpu-blocklist', SS], '?gl=1', 'chromium'],
  ['gpu: CI now', ['--enable-unsafe-webgpu', SS, ...VK], ''],
  ['gpu: adapter=swiftshader', ['--enable-unsafe-webgpu', SS, '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'], ''],
  ['gpu: vulkan default', ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist'], ''],
  ['gpu: full chromium, CI now', ['--enable-unsafe-webgpu', SS, ...VK], '', 'chromium'],
];
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;

async function probe([name, args, query, channel]) {
  const t0 = Date.now();
  const browser = await chromium.launch({ args, ...(channel ? { channel } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const out = { name };
  const log = [];
  page.on('console', (m) => { if (log.length < 25) log.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => log.push(`[pageerror] ${e.message.slice(0, 300)}`));
  try {
    const t1 = Date.now();
    await page.goto(`${BASE}${query ? query + '&' : '?'}${T}&debug=1`);
    await page.waitForFunction(() => (window.__orrery?.frames ?? 0) >= 1, null, { timeout: 240000 });
    out.firstFrameS = +((Date.now() - t1) / 1000).toFixed(1);
    Object.assign(out, await page.evaluate(async () => {
      let webgl = 'none';
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        webgl = gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none';
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch (e) { webgl = 'error ' + e.message; }
      let webgpu = 'absent';
      try {
        if (navigator.gpu) {
          const a = await navigator.gpu.requestAdapter();
          webgpu = a ? `${a.info?.vendor ?? ''} ${a.info?.architecture ?? ''} ${a.info?.description ?? ''}`.trim() || 'adapter' : 'no adapter';
        }
      } catch (e) { webgpu = 'error ' + e.message; }
      return { webgl, webgpu };
    }));
    out.backend = await page.evaluate(() => { const r = window.__orrery.store.getState().renderer; return r ? `${r.backend}/${r.depth}` : null; });
    const f0 = await page.evaluate(() => window.__orrery.frames);
    const t2 = Date.now();
    await page.waitForTimeout(8000);
    const f1 = await page.evaluate(() => window.__orrery.frames);
    out.fps = +((f1 - f0) / ((Date.now() - t2) / 1000)).toFixed(2);
    const t3 = Date.now();
    await page.screenshot();
    out.screenshotS = +((Date.now() - t3) / 1000).toFixed(2);
  } catch (e) {
    out.error = e.message.split('\n')[0];
  }
  out.totalS = +((Date.now() - t0) / 1000).toFixed(1);
  if (process.env.PROBE_LOG) out.log = log;
  await browser.close();
  console.log(JSON.stringify(out));
}

for (const c of configs) if (!only || only.test(c[0])) await probe(c);
