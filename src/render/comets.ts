/**
 * Comets' comae and tails (ADR-0013): the packets of light sim/comets.ts computes for every
 * catalogue comet with a magnitude law, drawn as physical splats (splats.ts), placed relative
 * to the camera every frame from the nucleus's displayed position.
 *
 * A tail is about 1,500 two-body arcs, some 2.5 ms of work. It is recomputed once time has
 * moved RECOMPUTE_DAYS from the last, so at real-time rates not every frame (a packet moves
 * a few thousand km against the nucleus meanwhile, under a pixel unless the view is within
 * a few million km), and once more as soon as time stops, so a paused frame is exact.
 */

import { Vector3 } from 'three';
import type { JulianDate } from '@/core/time';
import { AU_KM } from '@/core/units/constants';
import type { CameraPose } from '@/sim/camera';
import {
  betaGrid,
  COMA_PACKETS,
  cometPackets,
  DUST_PACKETS,
  ION_PACKETS,
  newPackets,
  type CometMagnitude,
  type Packets,
} from '@/sim/comets';
import type { ScaleModel } from '@/sim/scale';
import type { BodyRuntime, World } from '@/sim/world';
import type { DepthMode } from './bodyMaterial';
import { icrfToRender } from './frame';
import { SplatBatch } from './splats';

/** Linear Rec. 709 colour scaled to unit luminance. */
function unitLuminance(rgb: readonly [number, number, number]): [number, number, number] {
  const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return [rgb[0] / y, rgb[1] / y, rgb[2] / y];
}

/**
 * Dust and coma: sunlight, slightly reddened, as dust's reflectance rises a few per cent per
 * 100 nm. Ions: the blue of CO⁺'s emission (about 400–430 nm), as photographs show it.
 */
export const DUST_RGB = unitLuminance([1.06, 0.99, 0.9]);
export const ION_RGB = unitLuminance([0.3, 0.8, 2.6]);

const J2000 = 2451545;
/** Recompute a tail after time moves this far (days), or as soon as it stops. */
const RECOMPUTE_DAYS = 1e-3;

interface Comet {
  readonly body: BodyRuntime;
  readonly magnitude: CometMagnitude;
  readonly packets: { coma: Packets; dust: Packets; ion: Packets };
  /** TT days since J2000 the packets are for (NaN: not yet). */
  computedAt: number;
}

export class CometLayer {
  readonly batch: SplatBatch;
  /** Draw the comae and tails (tests compare frames with and without). */
  enabled = true;
  private readonly comets: Comet[];
  private readonly grid = betaGrid();
  private readonly helio = new Float64Array(6);
  private readonly rel = new Float64Array(3);
  private readonly tmp = new Vector3();
  /** The time of the previous frame (TT days since J2000). */
  private lastDays = NaN;

  constructor(
    private readonly world: World,
    private readonly scale: ScaleModel,
    depth: DepthMode,
  ) {
    this.comets = world.bodies.flatMap((body) => {
      const m = body.body.magnitude;
      if (m?.model !== 'comet') return [];
      const packets = {
        coma: newPackets(COMA_PACKETS),
        dust: newPackets(DUST_PACKETS),
        ion: newPackets(ION_PACKETS),
      };
      return [{ body, magnitude: { M1: m.M1, K1: m.K1 }, packets, computedAt: NaN }];
    });
    const perComet = COMA_PACKETS + DUST_PACKETS + ION_PACKETS;
    this.batch = new SplatBatch(Math.max(1, this.comets.length * perComet), depth, 'comets');
    // Before the overlays, which clear the meter's mask where they draw.
    this.batch.mesh.renderOrder = 0.5;
  }

  /** The packets last computed for comet `id` (tests). */
  packets(id: string): { coma: Packets; dust: Packets; ion: Packets } | null {
    return this.comets.find((c) => c.body.id === id)?.packets ?? null;
  }

  update(pose: CameraPose, tt: JulianDate, cssWidth: number, cssHeight: number): void {
    this.batch.setView(cssWidth, cssHeight, pose.fovY);
    const sun = this.world.has('sun') ? this.world.get('sun') : null;
    let n = 0;
    if (this.enabled && sun?.available) {
      const tDays = tt.jd1 - J2000 + tt.jd2;
      const stopped = tDays === this.lastDays;
      this.lastDays = tDays;
      for (const c of this.comets) {
        if (!c.body.available) continue;
        const behind = Math.abs(tDays - c.computedAt);
        if (!(behind < RECOMPUTE_DAYS) || (stopped && behind > 0)) {
          for (let k = 0; k < 6; k++) this.helio[k] = c.body.state[k]! - sun.state[k]!;
          cometPackets({ helio: this.helio, tDays, magnitude: c.magnitude }, this.grid, c.packets);
          c.computedAt = tDays;
        }
        n = this.write(c, pose, n);
      }
    }
    this.batch.count = n;
    this.batch.mesh.visible = n > 0;
    this.batch.markDirty();
  }

  private write(c: Comet, pose: CameraPose, n: number): number {
    const o = 3 * c.body.index;
    const disp = this.scale.displayPos;
    const bx = disp[o]! - pose.position[0];
    const by = disp[o + 1]! - pose.position[1];
    const bz = disp[o + 2]! - pose.position[2];
    const { centres, lights, capacity } = this.batch;
    const parts: [Packets, readonly number[]][] = [
      [c.packets.coma, DUST_RGB],
      [c.packets.dust, DUST_RGB],
      [c.packets.ion, ION_RGB],
    ];
    for (const [p, rgb] of parts) {
      for (let k = 0; k < p.count && n < capacity; k++) {
        const J = p.flux[k]! * AU_KM * AU_KM;
        if (!(J > 0)) continue;
        this.rel[0] = bx + p.offset[3 * k]!;
        this.rel[1] = by + p.offset[3 * k + 1]!;
        this.rel[2] = bz + p.offset[3 * k + 2]!;
        icrfToRender(this.rel, this.tmp);
        centres[3 * n] = this.tmp.x;
        centres[3 * n + 1] = this.tmp.y;
        centres[3 * n + 2] = this.tmp.z;
        lights[4 * n] = rgb[0]! * J;
        lights[4 * n + 1] = rgb[1]! * J;
        lights[4 * n + 2] = rgb[2]! * J;
        lights[4 * n + 3] = p.sigma[k]!;
        n++;
      }
    }
    return n;
  }
}
