/**
 * Size budgets for the production build: fails when the code someone downloads, or what the
 * service worker keeps for offline use, grows past them. Run after `pnpm build`:
 * `pnpm budgets` (CI does, after its build).
 *
 * A budget is a tripwire, not a goal: raise one on purpose, in the same commit as the
 * growth, with the reason next to it. Sizes are gzipped (level 9) where the file travels
 * compressed, as Vite's build summary reports them.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

interface Budget {
  readonly name: string;
  /** Files in dist/ it covers. */
  readonly files: () => string[];
  readonly limitKiB: number;
  readonly gzip: boolean;
  /** Why the limit is where it is. */
  readonly why: string;
}

const assets = (re: RegExp) => () =>
  readdirSync(dist + 'assets')
    .filter((f) => re.test(f))
    .map((f) => 'assets/' + f);

/** What the service worker keeps at install: the URLs in its precache list. */
function precached(): string[] {
  const sw = readFileSync(dist + 'sw.js', 'utf8');
  return [...new Set([...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]!))];
}

const BUDGETS: readonly Budget[] = [
  {
    name: 'Main bundle',
    files: assets(/^index-.*\.js$/),
    limitKiB: 500,
    gzip: true,
    why: '471 KiB on 2026-12-13; three.js is about two thirds of it',
  },
  {
    name: 'Styles',
    files: assets(/^index-.*\.css$/),
    limitKiB: 8,
    gzip: true,
    why: '5.8 KiB on 2026-12-13',
  },
  {
    name: 'Orbit worker',
    files: assets(/^orbitWorker-.*\.js$/),
    limitKiB: 110,
    gzip: true,
    why: 'the ephemerides it samples; 98 KiB on 2026-12-13',
  },
  {
    name: 'Events worker',
    files: assets(/^eventsWorker-.*\.js$/),
    limitKiB: 55,
    gzip: true,
    why: "astronomy-engine's searches; 47 KiB on 2026-12-13",
  },
  {
    name: 'Kept for offline use',
    files: precached,
    limitKiB: 11 * 1024,
    gzip: false,
    why: '10.5 MiB on 2026-12-13, 0.7 of it DE440 for the present decade and 0.1 the small bodies for it: what a first visit fetches in the background',
  },
];

let failed = false;
const rows: string[] = [];
for (const b of BUDGETS) {
  const files = b.files();
  if (files.length === 0) {
    rows.push(`✗ ${b.name}: no files (has the build run?)`);
    failed = true;
    continue;
  }
  let bytes = 0;
  for (const f of files) {
    bytes += b.gzip
      ? gzipSync(readFileSync(dist + f), { level: 9 }).length
      : statSync(dist + f).size;
  }
  const kib = bytes / 1024;
  const ok = kib <= b.limitKiB;
  failed ||= !ok;
  const size = `${kib.toFixed(1)} KiB${b.gzip ? ' gzipped' : ''}`;
  rows.push(
    `${ok ? '✓' : '✗'} ${b.name}: ${size} of ${b.limitKiB} KiB (${files.length} files; ${b.why})`,
  );
}
console.log(rows.join('\n'));
if (failed) {
  console.error(
    '\nOver budget: shrink it, or raise the budget in scripts/check-budgets.ts and say why.',
  );
  process.exit(1);
}
