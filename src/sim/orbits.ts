/**
 * Orbit paths sampled from the ephemeris (pure).
 *
 * Each path is a sequence of parent-relative positions (ICRF km, float64) at times chosen
 * from the osculating orbit so the polyline turns by the same small angle at every vertex:
 * closed orbits are sampled uniformly in the direction of the curve's normal (identical to
 * uniform eccentric anomaly for a circle, and dense at both ends of a Hale–Bopp ellipse,
 * where uniform eccentric anomaly would turn 25° per segment), open arcs uniformly in the
 * hyperbolic anomaly. Positions come from the real ephemeris, not the
 * osculating conic: perturbations (the Moon's evection, Triton's precession, Pluto's wobble)
 * are drawn as they are. The renderer appends the body's exact current position, so the line
 * always passes through the body.
 *
 * A planet with moons is sampled through its system barycentre, as JPL draws it: that is the
 * point that orbits the Sun (Earth's centre wobbles ±4,700 km around it every month), and it
 * skips the satellite-reflex sum that makes a planet centre expensive.
 *
 * Evaluation runs in a Web Worker when one is attached (`setBackend`), else inline and
 * time-budgeted (`work(budgetMs)`), with a dedicated ephemeris instance so the per-frame
 * state cache is never thrashed.
 */

import type { Instant, JulianDate } from '@/core/time';
import { AU_KM, GM_SUN } from '@/core/units/constants';
import type { CompositeEphemeris } from '@/ephemeris/composite';
import { stateToElements } from '@/ephemeris/kepler/elements';
import { evaluateOrbitSamples, type OrbitJob, type OrbitJobResult } from './orbitJob';
import type { BodyRuntime, World } from './world';

export interface OrbitPath {
  readonly body: BodyRuntime;
  readonly parent: BodyRuntime;
  /** What is sampled: `body`, or its system barycentre for heliocentric planets. */
  readonly subject: BodyRuntime;
  /** Closed (elliptic) path covering one period, or an open hyperbolic arc. */
  closed: boolean;
  /** Period (days) for closed paths; arc duration for open ones. */
  spanDays: number;
  /** Sample times as days relative to `anchor` (TDB), ascending. */
  readonly t: Float64Array;
  /** Parent-relative positions, 3 per sample. */
  readonly rel: Float64Array;
  count: number;
  /** TDB instant the samples were planned around (null until the first sampling). */
  anchor: JulianDate | null;
  /** Days between the two samples nearest the anchor: resampling threshold. */
  spacingDays: number;
  /** Set while samples are being (re)computed in slices; the old path stays drawn. */
  pending: PendingPlan | null;
  /** The samples follow the osculating conic through the body (`OrbitJob.conicOnly`). */
  conicOnly: boolean;
  /** Largest and smallest sample distance from the centre (km). */
  maxRadiusKm: number;
  minRadiusKm: number;
}

interface PendingPlan {
  readonly job: OrbitJob;
  /** Staging buffer (inline mode): committed to `rel` when complete. */
  readonly rel: Float64Array;
  /** Next sample to evaluate inline. */
  next: number;
  /** Submitted to the worker; waiting for its result. */
  submitted: boolean;
  readonly closed: boolean;
  readonly span: number;
}

/** Where jobs go when a worker is attached. */
export interface OrbitBackend {
  submit(jobs: OrbitJob[]): void;
}

export interface OrbitOptions {
  /** Samples per path. */
  samples: number;
  /** Far limit of hyperbolic arcs, km. */
  hyperbolicReachKm: number;
}

const DEFAULTS: OrbitOptions = { samples: 288, hyperbolicReachKm: 12 * AU_KM };

export class OrbitSampler {
  readonly paths: OrbitPath[] = [];
  /** Body whose system is sampled first. */
  focusId: string | null = null;
  /** Paths that used the conic fallback for at least one sample (diagnostics). */
  readonly conicPaths = new Set<string>();
  private backend: OrbitBackend | null = null;
  private gen = 0;

  constructor(
    private readonly world: World,
    /** A separate instance from the world's: sampling jumps around in time. */
    private readonly ephemeris: CompositeEphemeris,
    private readonly opts: OrbitOptions = DEFAULTS,
  ) {
    for (const b of world.bodies) {
      if (!b.renderable || !b.parent || b.body.kind === 'star') continue;
      const n = opts.samples + 1;
      const baryId = b.parent.body.kind === 'star' ? b.body.system?.barycentre : undefined;
      const subject = baryId && world.has(baryId) ? world.get(baryId) : b;
      this.paths.push({
        body: b,
        parent: b.parent,
        subject,
        closed: true,
        spanDays: 0,
        t: new Float64Array(n),
        rel: new Float64Array(3 * n),
        count: 0,
        anchor: null,
        spacingDays: Infinity,
        pending: null,
        conicOnly: false,
        maxRadiusKm: 0,
        minRadiusKm: 0,
      });
    }
  }

  /** Send jobs to a worker instead of evaluating them inline (null: inline). */
  setBackend(backend: OrbitBackend | null): void {
    this.backend = backend;
    // Jobs already handed to a previous backend will never come back: replan them.
    for (const p of this.paths) if (p.pending?.submitted) p.pending = null;
  }

  /** A worker result. Ignored if the path has been replanned since. */
  receive(result: OrbitJobResult): void {
    const p = this.paths[result.key];
    const pending = p?.pending;
    if (!p || !pending || pending.job.gen !== result.gen) return;
    if (result.conicSamples > 0) this.conicPaths.add(p.body.id);
    this.commit(p, pending, result.rel);
  }

  /** GM for the two-body plan: parent (+ body, or its whole system), km³/s². */
  private mu(p: OrbitPath): number {
    const parent = p.parent;
    const gmParent =
      parent.body.kind === 'star' ? GM_SUN : (parent.body.gm?.value ?? parent.gm ?? 0);
    const own =
      p.subject === p.body
        ? p.body.body.gm?.value
        : (p.body.body.system?.gm.value ?? p.body.body.gm?.value);
    return gmParent + (own ?? 0);
  }

  /** Sampling order: the focus's system, then planets, then everything else. */
  private rank(p: OrbitPath): number {
    const f = this.focusId;
    const b = p.body;
    if (f && (b.id === f || p.parent.id === f || b.parent?.parent?.id === f)) return 0;
    if (f && b.parent && b.parent.id !== 'sun' && b.parent.id === this.parentOf(f)) return 0;
    switch (b.body.kind) {
      case 'planet':
        return 1;
      case 'dwarf-planet':
      case 'comet':
        return 2;
      case 'asteroid':
        return 3;
      default:
        return 4;
    }
  }

  private parentOf(id: string): string | undefined {
    return this.paths.find((p) => p.body.id === id)?.parent.id;
  }

  /**
   * Plan resampling for paths that are stale at `instant`, then either hand the jobs to the
   * worker or spend up to `budgetMs` evaluating samples inline. Returns samples evaluated
   * inline.
   */
  work(instant: Instant, budgetMs: number): number {
    const tdb = instant.tdb;
    const fresh: OrbitPath[] = [];
    for (const p of this.paths) {
      if (p.pending || !p.subject.available || !p.parent.available) continue;
      if (this.isStale(p, tdb) && this.plan(p, tdb)) fresh.push(p);
    }
    if (this.backend) {
      if (fresh.length > 0) {
        fresh.sort((a, b) => this.rank(a) - this.rank(b));
        for (const p of fresh) p.pending!.submitted = true;
        this.backend.submit(fresh.map((p) => p.pending!.job));
      }
      return 0;
    }
    const start = performance.now();
    let done = 0;
    const queue = this.paths.filter((p) => p.pending).sort((a, b) => this.rank(a) - this.rank(b));
    for (const p of queue) {
      while (p.pending && performance.now() - start < budgetMs) {
        done += this.stepInline(p, 8);
      }
      if (performance.now() - start >= budgetMs) break;
    }
    return done;
  }

  /** Sample every path synchronously (tests). */
  sampleAll(instant: Instant): void {
    for (const p of this.paths) {
      if (!p.subject.available || !p.parent.available) continue;
      if (!this.plan(p, instant.tdb)) continue;
      while (p.pending) this.stepInline(p, this.opts.samples + 1);
    }
  }

  private isStale(p: OrbitPath, tdb: JulianDate): boolean {
    if (!p.anchor) return true;
    const dt = tdb.jd1 - p.anchor.jd1 + (tdb.jd2 - p.anchor.jd2);
    // A path that follows the conic through the body's place, or that should start to (a
    // chunk arrived) or stop (none is held now): its trail is the osculating orbit, which
    // the body leaves as perturbations add up, so it is replanned within half a spacing
    // either way. Conics are cheap.
    const conic = this.conicOnly(p, tdb);
    if (conic !== p.conicOnly) return true;
    if (conic) return Math.abs(dt) > 0.5 * p.spacingDays;
    if (p.closed) {
      // Forward: past the newest sample by half a spacing. Backward: along the existing
      // trail is fine until a tenth of the period.
      return dt > 0.5 * p.spacingDays || dt < -0.1 * p.spanDays;
    }
    // Open arcs are planned around perihelion; replan when far outside them.
    return Math.abs(dt) > 0.25 * p.spanDays;
  }

  /**
   * Choose sample times from the osculating orbit at `tdb` using the world's current state,
   * and stage a job for them. Returns false if no orbit can be planned.
   */
  private plan(p: OrbitPath, tdb: JulianDate): boolean {
    const s = p.subject.state;
    const ps = p.parent.state;
    const rel = new Float64Array(6);
    for (let i = 0; i < 6; i++) rel[i] = s[i]! - ps[i]!;
    const mu = this.mu(p);
    const N = this.opts.samples;
    const plan = new Float64Array(N + 1);
    if (!(mu > 0)) {
      p.pending = null;
      return false;
    }
    const el = stateToElements(rel, mu);
    if (el.e < 0.999 && Number.isFinite(el.periodS)) {
      const periodDays = el.periodS / 86400;
      const nRad = (2 * Math.PI) / periodDays;
      const e = el.e;
      const E0 =
        2 *
        Math.atan2(Math.sqrt(1 - e) * Math.sin(el.nu / 2), Math.sqrt(1 + e) * Math.cos(el.nu / 2));
      const M0 = E0 - e * Math.sin(E0);
      const ratio = Math.sqrt(1 - e * e);
      const psi0 = normalAngleAt(E0, ratio);
      // k = 0 is the oldest sample (one period ago), k = N is now.
      for (let k = 0; k < N; k++) {
        const E = eccentricAnomalyAtNormal(psi0 - 2 * Math.PI * (1 - k / N), ratio);
        const M = E - e * Math.sin(E);
        plan[k] = (M - M0) / nRad;
      }
      plan[N] = 0;
      this.stage(p, tdb, plan, rel, mu, true, periodDays);
    } else {
      // Open arc (hyperbolic or near-parabolic) out to `reach` on both sides of perihelion,
      // uniform in true anomaly; times from Kepler's second law, dt = r²/h dν, which holds
      // for every conic and so needs no special case at e ≈ 1 (where a → ∞).
      const e = el.e;
      const pKm = el.qKm * (1 + e);
      const h = Math.sqrt(mu * pKm);
      const rNow = Math.hypot(rel[0]!, rel[1]!, rel[2]!);
      const reach = Math.max(this.opts.hyperbolicReachKm, 1.2 * rNow);
      const nuMax = Math.acos(Math.min(1, Math.max(-1, (pKm / reach - 1) / e)));
      const dtdnu = (nu: number) => {
        const r = pKm / (1 + e * Math.cos(nu));
        return (r * r) / h / 86400; // days per radian
      };
      const step = (2 * nuMax) / N;
      const times = new Float64Array(N + 1);
      for (let k = 0; k < N; k++)
        times[k + 1] = times[k]! + simpson(dtdnu, -nuMax + k * step, -nuMax + (k + 1) * step);
      // The current position, between two samples.
      const nu0 = Math.min(Math.max(el.nu, -nuMax), nuMax);
      const k0 = Math.min(N - 1, Math.floor((nu0 + nuMax) / step));
      const t0 = times[k0]! + simpson(dtdnu, -nuMax + k0 * step, nu0);
      for (let k = 0; k <= N; k++) plan[k] = times[k]! - t0;
      this.stage(p, tdb, plan, rel, mu, false, plan[N]! - plan[0]!);
    }
    return true;
  }

  private stage(
    p: OrbitPath,
    tdb: JulianDate,
    plan: Float64Array,
    state0: Float64Array,
    mu: number,
    closed: boolean,
    span: number,
  ): void {
    const job: OrbitJob = {
      key: this.paths.indexOf(p),
      gen: ++this.gen,
      subject: p.subject.id,
      centre: p.parent.id,
      anchor: { jd1: tdb.jd1, jd2: tdb.jd2 },
      plan,
      state0,
      mu,
      conicOnly: this.conicOnly(p, tdb),
    };
    p.pending = {
      job,
      rel: new Float64Array(plan.length * 3),
      next: 0,
      submitted: false,
      closed,
      span,
    };
  }

  /** Evaluate up to `n` samples of the pending job inline. Returns samples evaluated. */
  private stepInline(p: OrbitPath, n: number): number {
    const pending = p.pending!;
    const total = pending.job.plan.length;
    const to = Math.min(pending.next + n, total);
    const conic = evaluateOrbitSamples(this.ephemeris, pending.job, pending.rel, pending.next, to);
    if (conic > 0) this.conicPaths.add(p.body.id);
    const done = to - pending.next;
    pending.next = to;
    if (to >= total) this.commit(p, pending, pending.rel);
    return done;
  }

  /**
   * Whether the path follows the osculating conic through the world's state alone. The
   * sampler's ephemeris holds no chunks. A body the catalogue gives two-body elements for,
   * placed by the world from a precision chunk (JPL Horizons, ADR-0019), can be AUs from
   * where those elements put it far from their epoch (Halley in 1910 by 1.8 AU): sampled
   * from them, its line would spike out to it. The osculating orbit through its place is
   * the line to draw. Planets' and moons' paths stay sampled from their theories, within
   * 2,900 and 12,000 km of their chunks, and closer to the real path than a conic.
   */
  private conicOnly(p: OrbitPath, tdb: JulianDate): boolean {
    if (p.subject.body.ephemeris.kind !== 'kepler') return false;
    return this.world.ephemeris.sourceOf(p.subject.id, tdb).tier === 'P';
  }

  private commit(p: OrbitPath, pending: PendingPlan, rel: Float64Array): void {
    const { job } = pending;
    const N = job.plan.length - 1;
    p.conicOnly = job.conicOnly;
    p.rel.set(rel);
    p.t.set(job.plan);
    p.count = N + 1;
    p.anchor = job.anchor;
    p.closed = pending.closed;
    p.spanDays = pending.span;
    p.spacingDays = p.closed ? job.plan[N]! - job.plan[N - 1]! : pending.span / N;
    let rMax = 0;
    let rMin = Infinity;
    for (let k = 0; k <= N; k++) {
      const r = Math.hypot(rel[3 * k]!, rel[3 * k + 1]!, rel[3 * k + 2]!);
      rMax = Math.max(rMax, r);
      rMin = Math.min(rMin, r);
    }
    p.maxRadiusKm = rMax;
    p.minRadiusKm = rMin;
    p.pending = null;
  }
}

/**
 * Eccentric anomaly where an ellipse with axis ratio `ratio` = b/a has its outward normal at
 * angle ψ (tan E = (b/a)·tan ψ). Continuous and increasing, E(ψ + 2π) = E(ψ) + 2π, and equal
 * to ψ at every quarter turn; sampling ψ uniformly turns the curve's tangent uniformly.
 */
export function eccentricAnomalyAtNormal(psi: number, ratio: number): number {
  const s = Math.sin(psi);
  const c = Math.cos(psi);
  return psi + Math.atan2((ratio - 1) * s * c, c * c + ratio * s * s);
}

/** Inverse of `eccentricAnomalyAtNormal`: the normal's angle at eccentric anomaly E. */
export function normalAngleAt(E: number, ratio: number): number {
  const s = Math.sin(E);
  const c = Math.cos(E);
  return E + Math.atan2((1 - ratio) * s * c, ratio * c * c + s * s);
}

/** Simpson's rule with 8 intervals: ample for the smooth r²/h integrand between samples. */
function simpson(f: (x: number) => number, a: number, b: number): number {
  const n = 8;
  const hStep = (b - a) / n;
  let sum = f(a) + f(b);
  for (let j = 1; j < n; j++) sum += (j % 2 === 1 ? 4 : 2) * f(a + j * hStep);
  return (sum * hStep) / 3;
}
