/**
 * Orbit worker: evaluates orbit sampling jobs off the main thread.
 *
 * Owns its own catalogue and ephemeris (both pure). Jobs arrive in priority order; each
 * result is posted as soon as it is ready, with its buffer transferred, not copied.
 */

import { getCatalog } from '@/catalog';
import { createEphemeris } from '@/ephemeris/fromCatalog';
import { evaluateOrbitSamples, type OrbitJob, type OrbitJobResult } from './orbitJob';

const ephemeris = createEphemeris(getCatalog());
const queue: OrbitJob[] = [];
let scheduled = false;

/** Latest generation per path: a queued job that has been superseded is skipped. */
const latest = new Map<number, number>();

function drain(): void {
  scheduled = false;
  const job = queue.shift();
  if (!job) return;
  if (latest.get(job.key) === job.gen) {
    const rel = new Float64Array(3 * job.plan.length);
    const conicSamples = evaluateOrbitSamples(ephemeris, job, rel);
    const result: OrbitJobResult = { key: job.key, gen: job.gen, rel, conicSamples };
    postMessage(result, { transfer: [rel.buffer] });
  }
  // Yield between jobs so newer messages (superseding jobs) are seen promptly.
  if (queue.length > 0) schedule();
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(drain, 0);
}

self.onmessage = (e: MessageEvent<OrbitJob[]>) => {
  for (const job of e.data) {
    latest.set(job.key, job.gen);
    queue.push(job);
  }
  schedule();
};
