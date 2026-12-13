/**
 * The precision tier in the app (M5): DE440's own Chebyshev records, in ten-year chunks
 * fetched as the clock needs them (app/precision.ts, ephemeris/providers/de440.ts).
 *
 * The accuracy tests check the evaluator against jplephem in Node. These check the app:
 * that it fetches only the chunk the clock is in; that the positions it then uses are
 * DE440's, to the millimetre, in the browser; that a jump in time fetches the new decade's
 * chunk and draws from it once it is in, even with the clock stopped; and that outside the
 * chunks positions come from astronomy-engine, as the information panel says.
 */

import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { createDe440Provider, parseDe440Chunk } from '../../src/ephemeris/providers/de440';
import { TOL } from '../accuracy/tolerances';
import { openApp, waitFrames } from './helpers';

const DIR = new URL('../../public/data/de440/', import.meta.url);

interface Manifest {
  chunks: { index: number; file: string; startJd: number; endJd: number }[];
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as Manifest;

/** jplephem's states, unrounded (pipeline: fixtures/de440_exact.py). */
interface Exact {
  bodies: string[];
  epochs: { tdb: [number, number]; states: Record<string, number[]> }[];
}
const exact = JSON.parse(
  readFileSync(new URL('../fixtures/de440/exact.json', import.meta.url), 'utf8'),
) as Exact;

/** The chunk that holds a Julian date. */
function chunkAt(jd: number): Manifest['chunks'][number] {
  const c = manifest.chunks.find((k) => k.startJd <= jd && jd < k.endJd);
  if (!c) throw new Error(`no DE440 chunk holds JD ${jd}`);
  return c;
}

/** Julian date of an ISO instant (UTC; the chunks are days long, so the scale does not matter). */
const jdOf = (iso: string): number => Date.parse(iso) / 86_400_000 + 2440587.5;

/** The DE440 files the page asks for, in order. */
function watchChunks(page: Page): string[] {
  const names: string[] = [];
  page.on('request', (r) => {
    const m = /\/data\/de440\/([^/]+)$/.exec(new URL(r.url()).pathname);
    if (m) names.push(m[1]!);
  });
  return names;
}

/** The Moon from the solar-system barycentre, from one chunk, evaluated here in Node. */
function moonFrom(file: string, tdb: { jd1: number; jd2: number }): number[] {
  const b = readFileSync(new URL(file, DIR));
  const de = createDe440Provider();
  de.add(parseDe440Chunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  const sum = [0, 0, 0, 0, 0, 0];
  const s = new Float64Array(6);
  // The Moon from Earth, Earth from the Earth–Moon barycentre, that from the barycentre.
  for (const id of ['moon', 'earth', 'emb']) {
    de.state(id, tdb, s);
    for (let k = 0; k < 6; k++) sum[k]! += s[k]!;
  }
  return sum;
}

const jump = (page: Page, iso: string): Promise<void> =>
  page.evaluate((iso) => {
    const a = window.__orrery!;
    a.jumpTo(a.clock.instant.plusSeconds((Date.parse(iso) - a.clock.instant.toUnixMs()) / 1000));
  }, iso);

test('only the chunk the clock is in is fetched, and positions come from it to the millimetre', async ({
  page,
}) => {
  const fetched = watchChunks(page);
  const T = '1997-06-01T12:00:00Z';
  const app = await openApp(page, `?gl=1&t=${T}`);
  const chunk = chunkAt(jdOf(T));
  expect(fetched).toEqual(['manifest.json', chunk.file]);
  expect(await page.evaluate(() => window.__orrery!.precision.heldChunks())).toEqual([chunk.index]);

  // jplephem's states at the fixture's instants in that chunk, against the app's ephemeris.
  const epochs = exact.epochs.filter(
    ({ tdb }) => chunk.startJd <= tdb[0] + tdb[1] && tdb[0] + tdb[1] < chunk.endJd,
  );
  expect(epochs.length).toBeGreaterThanOrEqual(5);
  const errors = await page.evaluate(
    ({ epochs, bodies }) => {
      const eph = window.__orrery!.world.ephemeris;
      return bodies.map((body) => {
        let km = 0;
        let kmS = 0;
        const sources = new Set<string>();
        for (const { tdb, states } of epochs) {
          const t = { jd1: tdb[0], jd2: tdb[1] };
          const s = eph.baryState(body, t);
          const r = states[body]!;
          km = Math.max(km, Math.hypot(s[0]! - r[0]!, s[1]! - r[1]!, s[2]! - r[2]!));
          kmS = Math.max(kmS, Math.hypot(s[3]! - r[3]!, s[4]! - r[4]!, s[5]! - r[5]!));
          const src = eph.sourceOf(body, t);
          sources.add(`${src.provider} ${src.tier}`);
        }
        return { body, km, kmS, sources: [...sources] };
      });
    },
    { epochs, bodies: exact.bodies },
  );
  for (const e of errors) {
    expect.soft(e.sources, e.body).toEqual(['de440 P']);
    expect.soft(e.km, e.body).toBeLessThan(TOL.ephemeris.precision.exactKm);
    expect.soft(e.kmS, e.body).toBeLessThan(TOL.ephemeris.precision.exactKmS);
  }
  expect(app.problems).toEqual([]);
});

test('a jump in time fetches that decade’s chunk; outside the chunks, astronomy-engine, as the panel says', async ({
  page,
}) => {
  const fetched = watchChunks(page);
  const NOW = '2026-12-13T21:00:00Z';
  const app = await openApp(page, `?gl=1&t=${NOW}&focus=moon`);
  const now = chunkAt(jdOf(NOW));
  const provider = page.locator('[data-tm="info-tier"]');
  const tier = page.locator('[data-tm="info-tier-level"]');
  await expect(provider).toHaveText('JPL DE440');
  await expect(tier).toHaveText('Tier P · numerical integration');
  await page.evaluate(() => window.__orrery!.clock.pause());

  // 1650 is before DE440's chunks (they start in 1890): nothing to fetch.
  await jump(page, '1650-06-01T12:00:00Z');
  await expect(provider).toHaveText('astronomy-engine');
  await expect(tier).toHaveText('Tier B · analytic theory');
  expect(fetched).toEqual(['manifest.json', now.file]);

  // 1997: the clock stays stopped there while that decade's chunk comes in.
  const T = '1997-06-01T12:00:00Z';
  const then = chunkAt(jdOf(T));
  await jump(page, T);
  await expect
    .poll(() => page.evaluate(() => window.__orrery!.precision.heldChunks()))
    .toEqual([then.index, now.index].sort((a, b) => a - b));
  await expect(provider).toHaveText('JPL DE440');
  await expect(tier).toHaveText('Tier P · numerical integration');
  expect(fetched).toEqual(['manifest.json', now.file, then.file]);

  // The Moon drawn is DE440's, though the frames drawn before the chunk came in, at this same
  // instant, used astronomy-engine's (1,340 km away then): its arrival cleared them.
  await waitFrames(page, 2);
  const { drawn, tdb } = await page.evaluate(() => {
    const a = window.__orrery!;
    const t = a.clock.instant.tdb;
    return { drawn: [...a.world.get('moon').state], tdb: { jd1: t.jd1, jd2: t.jd2 } };
  });
  const ref = moonFrom(then.file, tdb);
  const km = Math.hypot(drawn[0]! - ref[0]!, drawn[1]! - ref[1]!, drawn[2]! - ref[2]!);
  expect(km).toBeLessThan(TOL.ephemeris.precision.exactKm);
  expect(app.problems).toEqual([]);
});
