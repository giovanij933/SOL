/**
 * Screen-space labels (DOM) and picking.
 *
 * Each frame every body is projected in float64. Labels are placed greedily in priority order
 * (focus, then its family, then catalogue importance), skipping any that would overlap one
 * already placed, that sit behind a nearer body's disk, that (for moons) crowd their
 * primary, or that belong to a body far behind the focused system and fall within it on
 * screen. Positions are written straight to `style.transform`: no React in the frame loop.
 * Visibility changes fade through CSS.
 */

import type { CameraPose } from '@/sim/camera';
import type { ScaleModel } from '@/sim/scale';
import type { BodyRuntime, World } from '@/sim/world';

export interface Projected {
  /** CSS pixels from the top-left of the viewport. */
  x: number;
  y: number;
  /** Distance along the view direction (km); ≤ 0 means behind the camera. */
  depth: number;
  /** Radius of the displayed disk, CSS pixels. */
  diskPx: number;
  onScreen: boolean;
}

interface LabelEl {
  readonly body: BodyRuntime;
  readonly el: HTMLButtonElement;
  width: number;
  shown: boolean;
}

const LABEL_HEIGHT = 18;
const GAP = 6;
/** Margin around the focused system's footprint on screen (CSS px). */
const FOOTPRINT_MARGIN = 30;

/**
 * The focused system on screen: its primary (the focus, or the planet a focused moon
 * orbits), a circle holding the primary's disk and its moons, and the depth beyond which a
 * body counts as far behind it.
 */
/** The sky view: which bodies may be labelled and picked, and the body the eye stands on. */
export interface SkyLabelFilter {
  /** Above the horizon and bright enough to see (or the focus). */
  readonly allow: (b: BodyRuntime) => boolean;
  /** Never labelled, and never hides or crowds a label: it is the ground. */
  readonly groundId: string;
}

interface Footprint {
  readonly primary: BodyRuntime;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly farDepth: number;
}

export class LabelLayer {
  readonly projected: Projected[];
  private readonly labels: LabelEl[] = [];
  private width = 1;
  private height = 1;
  /** The camera's position at the last `project` (SSB ICRF km). */
  private readonly camera = new Float64Array(3);

  constructor(
    private readonly container: HTMLElement,
    private readonly world: World,
    private readonly scale: ScaleModel,
    onPick: (id: string) => void,
  ) {
    this.projected = world.bodies.map(() => ({
      x: 0,
      y: 0,
      depth: -1,
      diskPx: 0,
      onScreen: false,
    }));
    for (const body of world.bodies) {
      if (!body.renderable) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'body-label';
      el.textContent = body.body.name;
      el.tabIndex = -1;
      el.setAttribute('aria-hidden', 'true');
      el.dataset.kind = body.body.kind;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onPick(body.id);
      });
      container.appendChild(el);
      this.labels.push({ body, el, width: 0, shown: false });
    }
  }

  setViewport(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  /** Project every body; call before `update` and `pick`. */
  project(pose: CameraPose, diskPx: Float64Array): void {
    const { position: c, forward: f, up: u } = pose;
    const r: [number, number, number] = [
      f[1] * u[2] - f[2] * u[1],
      f[2] * u[0] - f[0] * u[2],
      f[0] * u[1] - f[1] * u[0],
    ];
    const k = this.height / 2 / Math.tan(pose.fovY / 2);
    const disp = this.scale.displayPos;
    this.camera.set(c);
    for (const b of this.world.bodies) {
      const p = this.projected[b.index]!;
      if (!b.available || !b.renderable) {
        p.onScreen = false;
        p.depth = -1;
        continue;
      }
      const o = 3 * b.index;
      const dx = disp[o]! - c[0];
      const dy = disp[o + 1]! - c[1];
      const dz = disp[o + 2]! - c[2];
      const vz = dx * f[0] + dy * f[1] + dz * f[2];
      const vx = dx * r[0] + dy * r[1] + dz * r[2];
      const vy = dx * u[0] + dy * u[1] + dz * u[2];
      p.depth = vz;
      p.diskPx = diskPx[b.index]!;
      if (vz <= 0) {
        p.onScreen = false;
        continue;
      }
      p.x = this.width / 2 + (vx / vz) * k;
      p.y = this.height / 2 - (vy / vz) * k;
      const m = p.diskPx + 40;
      p.onScreen = p.x > -m && p.x < this.width + m && p.y > -m && p.y < this.height + m;
    }
  }

  /**
   * Screen rectangles (CSS px, [x0, y0, x1, y1]) covered by interface panels. Labels avoid
   * them as if they were already-placed labels, so a name never sits under the clock.
   */
  obstacles: [number, number, number, number][] = [];

  /** Every rectangle taken this frame (CSS px): the obstacles and the labels placed. */
  readonly placed: [number, number, number, number][] = [];

  /** The sky view's filter, or null in space. */
  private sky: SkyLabelFilter | null = null;
  private allow: ((b: BodyRuntime) => boolean) | null = null;

  update(focusId: string, visible: boolean, sky: SkyLabelFilter | null = null): void {
    this.sky = sky;
    const allow = sky ? sky.allow : null;
    this.allow = allow;
    const placed: [number, number, number, number][] = [...this.obstacles];
    const focus = this.world.has(focusId) ? this.world.get(focusId) : null;
    const order = [...this.labels].sort(
      (a, b) => this.priority(b.body, focus) - this.priority(a.body, focus),
    );
    const footprint = this.footprint(focus);
    for (const lab of order) {
      const p = this.projected[lab.body.index]!;
      let show =
        visible &&
        p.onScreen &&
        (allow === null || allow(lab.body)) &&
        !this.occluded(lab.body) &&
        !this.crowded(lab.body, focus) &&
        !this.behind(lab.body, footprint);
      let x = 0;
      let y = 0;
      if (show) {
        if (lab.width === 0) lab.width = lab.el.offsetWidth || 8 * lab.body.body.name.length;
        // Right of the body, then left, above, below: the first spot that is free. Beside
        // the disk, the label clears the limb over its whole height (at 0.72 r it overlapped
        // a large disk's edge: 16 px of a Sun 190 px across).
        const r = Math.max(p.diskPx, 3);
        const lift = r * 0.55;
        const near = Math.max(lift - LABEL_HEIGHT / 2, 0);
        const side = Math.max(r * 0.72, Math.sqrt(r * r - near * near));
        const candidates: [number, number][] = [
          [p.x + side + GAP, p.y - LABEL_HEIGHT / 2 - lift],
          [p.x - side - GAP - lab.width, p.y - LABEL_HEIGHT / 2 - lift],
          [p.x - lab.width / 2, p.y - r - GAP - LABEL_HEIGHT],
          [p.x - lab.width / 2, p.y + r + GAP],
        ];
        show = false;
        for (const [cx, cy] of candidates) {
          const rect: [number, number, number, number] = [
            cx,
            cy,
            cx + lab.width,
            cy + LABEL_HEIGHT,
          ];
          if (
            placed.some((q) => rect[0] < q[2] && rect[2] > q[0] && rect[1] < q[3] && rect[3] > q[1])
          )
            continue;
          placed.push(rect);
          x = cx;
          y = cy;
          show = true;
          break;
        }
      }
      if (show) {
        lab.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      }
      if (show !== lab.shown) {
        lab.shown = show;
        lab.el.classList.toggle('is-visible', show);
      }
      lab.el.classList.toggle('is-focus', lab.body.id === focusId);
    }
    this.placed.length = 0;
    this.placed.push(...placed);
  }

  /** The body under a CSS-pixel position, preferring the nearest disk that contains it. */
  pick(x: number, y: number): string | null {
    let best: { id: string; score: number } | null = null;
    for (const b of this.world.bodies) {
      const p = this.projected[b.index]!;
      if (!p.onScreen || p.depth <= 0) continue;
      if (this.allow && !this.allow(b)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      const reach = Math.max(p.diskPx, 14);
      if (d > reach) continue;
      // Inside a disk beats near a point; then nearer to the camera, then importance.
      const inside = d <= p.diskPx;
      const score = (inside ? 1e6 : 0) - (inside ? p.depth * 1e-12 : d) + b.body.importance;
      if (!best || score > best.score) best = { id: b.id, score };
    }
    return best?.id ?? null;
  }

  private priority(b: BodyRuntime, focus: BodyRuntime | null): number {
    let p = b.body.importance;
    if (focus) {
      if (b === focus) p += 10;
      else if (b.parent === focus || focus.parent === b) p += 1;
      else if (b.parent && b.parent === focus.parent && b.parent.body.kind !== 'star') p += 0.5;
    }
    return p;
  }

  private occluded(b: BodyRuntime): boolean {
    const p = this.projected[b.index]!;
    for (const o of this.world.bodies) {
      // The ground hides what is below the horizon, which the sky filter has already left out.
      if (o === b || o.id === this.sky?.groundId) continue;
      const q = this.projected[o.index]!;
      if (q.depth <= 0 || q.diskPx < 2 || q.depth >= p.depth) continue;
      if (Math.hypot(q.x - p.x, q.y - p.y) < q.diskPx) return true;
    }
    return false;
  }

  /**
   * Where the focused system lies on screen, while the camera is outside it (inside, as on a
   * surface, the system surrounds the view and labels of the planets in the sky stay). Null
   * for the Sun, whose system is everything.
   */
  private footprint(focus: BodyRuntime | null): Footprint | null {
    if (!focus || focus.body.kind === 'star') return null;
    const primary = focus.parent && focus.parent.body.kind !== 'star' ? focus.parent : focus;
    if (primary.id === this.sky?.groundId) return null;
    const p = this.projected[primary.index]!;
    if (!primary.available || p.depth <= 0) return null;
    const disp = this.scale.displayPos;
    const o = 3 * primary.index;
    let rKm = 0;
    let rPx = p.diskPx;
    for (const b of this.world.bodies) {
      if (b.parent !== primary || !b.available || !b.renderable) continue;
      const i = 3 * b.index;
      rKm = Math.max(
        rKm,
        Math.hypot(disp[i]! - disp[o]!, disp[i + 1]! - disp[o + 1]!, disp[i + 2]! - disp[o + 2]!),
      );
      const q = this.projected[b.index]!;
      if (q.depth > 0) rPx = Math.max(rPx, Math.hypot(q.x - p.x, q.y - p.y));
    }
    const c = this.camera;
    if (Math.hypot(disp[o]! - c[0]!, disp[o + 1]! - c[1]!, disp[o + 2]! - c[2]!) <= rKm) {
      return null;
    }
    return { primary, x: p.x, y: p.y, r: rPx + FOOTPRINT_MARGIN, farDepth: 2 * (p.depth + rKm) };
  }

  /** A body far behind the focused system whose place on screen falls within it. */
  private behind(b: BodyRuntime, f: Footprint | null): boolean {
    if (!f || b === f.primary || b.parent === f.primary) return false;
    const p = this.projected[b.index]!;
    return p.depth > f.farDepth && Math.hypot(p.x - f.x, p.y - f.y) < f.r;
  }

  /**
   * Moons stay unlabelled while their system is a dot: in the focused system once they clear
   * the planet's disk, elsewhere only once the planet itself is resolved (≥ 6 px) and the
   * moon is well clear of it.
   */
  private crowded(b: BodyRuntime, focus: BodyRuntime | null): boolean {
    const parent = b.parent;
    if (!parent || parent.body.kind === 'star' || b === focus) return false;
    // Standing on the planet, its moons are in the sky overhead, not beside its disk.
    if (parent.id === this.sky?.groundId) return false;
    const pp = this.projected[parent.index]!;
    const p = this.projected[b.index]!;
    const sep = Math.hypot(pp.x - p.x, pp.y - p.y);
    if (focus && (focus === parent || focus.parent === parent)) return sep < pp.diskPx + 10;
    return pp.diskPx < 6 || sep < Math.max(pp.diskPx + 24, 40);
  }

  dispose(): void {
    for (const l of this.labels) l.el.remove();
    void this.container;
  }
}
