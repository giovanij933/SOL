/**
 * Orbit lines with fading trails.
 *
 * Vertices are rebuilt every frame in float64, relative to the camera, from the sampler's
 * parent-relative paths (sim/orbits.ts): v = parent_displayed + S_off · rel − camera. Near
 * the camera the numbers are small, so the line passes through the body to float32 precision
 * at any zoom; the body's exact current position is inserted as a vertex.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  Line,
  Vector3,
} from 'three';
import { LineBasicNodeMaterial } from 'three/webgpu';
import { attribute, uniform, vec4 } from 'three/tsl';
import type { CameraPose } from '@/sim/camera';
import type { OrbitPath, OrbitSampler } from '@/sim/orbits';
import type { ScaleModel } from '@/sim/scale';
import type { Instant } from '@/core/time';
import { icrfToRender } from './frame';
import { overlayAlpha, overlayBlending } from './hdr';

interface OrbitItem {
  readonly path: OrbitPath;
  readonly line: Line;
  readonly pos: Float32Array;
  readonly alpha: Float32Array;
  readonly posAttr: BufferAttribute;
  readonly alphaAttr: BufferAttribute;
  readonly color: { value: Color };
  readonly base: Color;
}

export class OrbitLayer {
  readonly group = new Group();
  private readonly items: OrbitItem[] = [];
  private readonly v = new Vector3();
  /** body id → parent id, for family tests. */
  private readonly parentOf = new Map<string, string>();
  focusId: string | null = null;

  constructor(
    sampler: OrbitSampler,
    private readonly scale: ScaleModel,
  ) {
    this.group.name = 'orbits';
    for (const path of sampler.paths) {
      this.parentOf.set(path.body.id, path.parent.id);
      const cap = path.t.length + 2;
      const pos = new Float32Array(cap * 3);
      const alpha = new Float32Array(cap);
      const g = new BufferGeometry();
      const posAttr = new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage);
      const alphaAttr = new BufferAttribute(alpha, 1).setUsage(DynamicDrawUsage);
      g.setAttribute('position', posAttr);
      g.setAttribute('aAlpha', alphaAttr);
      g.setDrawRange(0, 0);
      const base = new Color(path.body.body.render.color);
      const color = uniform(base.clone());
      const m = new LineBasicNodeMaterial();
      m.transparent = true;
      m.depthWrite = false;
      // Additive; an overlay, kept out of the meter (hdr.ts).
      overlayBlending(m, 'clear');
      m.colorNode = vec4(color.mul(attribute('aAlpha', 'float')), overlayAlpha('clear'));
      const line = new Line(g, m);
      line.frustumCulled = false;
      line.renderOrder = 1;
      line.name = `orbit:${path.body.id}`;
      this.group.add(line);
      this.items.push({ path, line, pos, alpha, posAttr, alphaAttr, color, base });
    }
  }

  /** The focus, its moons, its planet and its sibling moons. */
  private inFamily(path: OrbitPath): boolean {
    const f = this.focusId;
    if (!f) return false;
    const b = path.body;
    if (b.id === f || path.parent.id === f) return true;
    const focusParent = this.parentOf.get(f);
    if (focusParent === undefined) return false;
    if (b.id === focusParent) return true;
    return path.parent.id === focusParent && path.parent.body.kind !== 'star';
  }

  /** Line brightness by role: what is in focus reads first, small bodies stay quiet. */
  private weight(path: OrbitPath, family: boolean): number {
    if (path.body.id === this.focusId) return 0.95;
    if (family) return 0.6;
    switch (path.body.body.kind) {
      case 'planet':
        return 0.5;
      case 'moon':
        return 0.3;
      case 'comet':
        return 0.28;
      default:
        return 0.32;
    }
  }

  update(pose: CameraPose, instant: Instant, viewportHeightCss: number, visible: boolean): void {
    this.group.visible = visible;
    if (!visible) return;
    const cam = pose.position;
    const pxPerRad = viewportHeightCss / pose.fovY;
    const disp = this.scale.displayPos;
    const tdb = instant.tdb;
    for (const it of this.items) {
      const { path } = it;
      const b = path.body;
      const p = path.parent;
      if (!b.available || !p.available || path.count < 2 || !path.anchor) {
        it.line.visible = false;
        continue;
      }
      const k = this.scale.offsetScale[p.index]!;
      const po = 3 * p.index;
      const px = disp[po]!;
      const py = disp[po + 1]!;
      const pz = disp[po + 2]!;
      // Hide orbits smaller than a few pixels on screen.
      const bs = b.state;
      const ps = p.state;
      const rNow = Math.hypot(bs[0]! - ps[0]!, bs[1]! - ps[1]!, bs[2]! - ps[2]!) * k;
      const dParent = Math.hypot(px - cam[0], py - cam[1], pz - cam[2]);
      const sizePx = (rNow / Math.max(dParent, 1e-9)) * pxPerRad;
      const family = this.inFamily(path);
      // Orbits outside the focused family appear only once the camera has zoomed out to their
      // scale; close to a planet they would cut across the whole sky.
      const context = family
        ? 1
        : smoothstep(0.04, 0.3, pose.targetDistanceKm / Math.max(rNow, 1e-9));
      if (sizePx < 6 || context <= 0) {
        it.line.visible = false;
        continue;
      }
      it.line.visible = true;
      const fadeIn = Math.min(1, (sizePx - 6) / 30);
      it.color.value.copy(it.base).multiplyScalar(this.weight(path, family) * fadeIn * context);
      // Near-radial paths (near-parabolic comets, interstellar objects) are drawn as their
      // perihelion hairpin: away from the Sun they are straight lines that would spoke out
      // across the whole view. A focused body shows its whole path.
      const reach =
        b.id !== this.focusId && isNearRadial(path) ? HAIRPIN_REACH * path.minRadiusKm : Infinity;

      const dtNow = tdb.jd1 - path.anchor.jd1 + (tdb.jd2 - path.anchor.jd2);
      const span = path.spanDays;
      let n = 0;
      let inserted = false;
      const put = (x: number, y: number, z: number, a: number) => {
        icrfToRender([px + k * x - cam[0], py + k * y - cam[1], pz + k * z - cam[2]], this.v);
        it.pos[3 * n] = this.v.x;
        it.pos[3 * n + 1] = this.v.y;
        it.pos[3 * n + 2] = this.v.z;
        it.alpha[n] = a;
        n++;
      };
      const alphaOf = (tk: number, j: number) => {
        const age = dtNow - tk;
        let a: number;
        if (age < 0) a = path.closed ? 0.12 : 0.22;
        else a = 1 - 0.88 * Math.pow(Math.min(age / (path.closed ? span : 0.5 * span), 1), 0.7);
        if (reach < Infinity) {
          const r = Math.hypot(path.rel[3 * j]!, path.rel[3 * j + 1]!, path.rel[3 * j + 2]!);
          a *= 1 - smoothstep(0.6 * reach, reach, r);
        }
        return a;
      };
      const cur = () => put(bs[0]! - ps[0]!, bs[1]! - ps[1]!, bs[2]! - ps[2]!, 1);
      for (let j = 0; j < path.count; j++) {
        const tj = path.t[j]!;
        if (!inserted && tj > dtNow) {
          cur();
          inserted = true;
        }
        put(path.rel[3 * j]!, path.rel[3 * j + 1]!, path.rel[3 * j + 2]!, alphaOf(tj, j));
      }
      if (!inserted) cur();
      it.line.geometry.setDrawRange(0, n);
      it.posAttr.needsUpdate = true;
      it.alphaAttr.needsUpdate = true;
    }
  }
}

/** Eccentricity beyond which a closed path counts as near-radial (Hale–Bopp yes, Halley no). */
const NEAR_RADIAL_E = 0.98;
/** Near-radial paths fade out by this many perihelion distances from their centre. */
const HAIRPIN_REACH = 5;

/** Open arcs (hyperbolic, near-parabolic) and very eccentric ellipses. */
function isNearRadial(path: OrbitPath): boolean {
  if (!path.closed) return true;
  const e = (path.maxRadiusKm - path.minRadiusKm) / (path.maxRadiusKm + path.minRadiusKm);
  return e >= NEAR_RADIAL_E;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}
