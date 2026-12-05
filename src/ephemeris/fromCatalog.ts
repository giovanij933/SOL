/**
 * Assemble the default CompositeEphemeris from the catalogue.
 *
 * Provider priority (first that covers a body wins):
 *   P  precision chunks (JPL DE), when loaded — passed in by the caller
 *   B  astronomy-engine: Sun, planets / system barycentres, Moon, Galilean moons
 *   M  satellite theories (TASS 1.7, GUST86, MarsSat) and synchronous satellites
 *   K  two-body propagation of catalogue elements (asteroids, dwarf planets, comets)
 * Planet centres of multi-body systems are derived from their barycentre and satellites.
 */

import type { Catalog } from '@/catalog';
import type { RotationModel } from '@/core/frames/iauRotation';
import { DEG } from '@/core/math/angles';
import { AU_KM } from '@/core/units/constants';
import { makeJD } from '@/core/time';
import type { RotationSpec } from '@/catalog/schema';
import { CompositeEphemeris } from './composite';
import { createAstronomyEngineProvider } from './providers/astronomyEngine';
import { createKeplerProvider, type KeplerBody } from './providers/kepler';
import {
  createGust86Provider,
  createMarsSatProvider,
  createTass17Provider,
} from './providers/satelliteTheories';
import { createSynchronousProvider, type SynchronousSatellite } from './providers/synchronous';
import type { EphemerisProvider, SystemDefinition } from './types';

export interface EphemerisOptions {
  /** Higher-priority providers (e.g. DE precision chunks), consulted first. */
  readonly precision?: readonly EphemerisProvider[];
}

export function rotationModelOf(spec: RotationSpec): RotationModel {
  const m: RotationModel = { ra: spec.ra, dec: spec.dec, w: spec.w };
  if (spec.wT) m.wT = spec.wT;
  if (spec.raTerms) m.raTerms = spec.raTerms;
  if (spec.decTerms) m.decTerms = spec.decTerms;
  if (spec.wTerms) m.wTerms = spec.wTerms;
  return m;
}

export function keplerBodiesOf(catalog: Catalog): KeplerBody[] {
  const out: KeplerBody[] = [];
  for (const b of catalog.bodies) {
    if (b.ephemeris.kind !== 'kepler') continue;
    const el = catalog.elementsOf(b.id);
    out.push({
      id: b.id,
      centre: el.centre,
      elements: {
        qKm: el.qAu * AU_KM,
        e: el.e,
        i: el.iDeg * DEG,
        node: el.nodeDeg * DEG,
        peri: el.periDeg * DEG,
        tp: makeJD(el.tpJdTdb),
        mu: el.gm,
      },
    });
  }
  return out;
}

export function synchronousSatellitesOf(catalog: Catalog): SynchronousSatellite[] {
  const out: SynchronousSatellite[] = [];
  for (const b of catalog.bodies) {
    const eph = b.ephemeris;
    if (eph.kind !== 'synchronous') continue;
    const owner = eph.model === 'self' ? b : catalog.get(eph.centre);
    if (!owner.rotation) throw new Error(`"${owner.id}" needs a rotation model for "${b.id}"`);
    const model = rotationModelOf(owner.rotation);
    const offset = eph.phaseOffsetDeg?.value ?? 0;
    if (offset) model.w = [model.w[0]! + offset, ...model.w.slice(1)];
    out.push({
      id: b.id,
      centre: eph.centre,
      model,
      sign: eph.sign,
      distanceKm: eph.distanceKm.value,
    });
  }
  return out;
}

export function systemsOf(catalog: Catalog): SystemDefinition[] {
  const out: SystemDefinition[] = [];
  for (const b of catalog.bodies) {
    if (!b.system) continue;
    const satellites = catalog
      .children(b.id)
      .filter((c) => c.gm !== undefined)
      .map((c) => ({ id: c.id, gm: c.gm!.value }));
    out.push({
      barycentre: b.system.barycentre,
      primary: b.id,
      gmSystem: b.system.gm.value,
      satellites,
    });
  }
  return out;
}

export function createEphemeris(
  catalog: Catalog,
  options: EphemerisOptions = {},
): CompositeEphemeris {
  const providers: EphemerisProvider[] = [
    ...(options.precision ?? []),
    createAstronomyEngineProvider(),
    createTass17Provider(),
    createGust86Provider(),
    createMarsSatProvider(),
    createSynchronousProvider(synchronousSatellitesOf(catalog)),
    createKeplerProvider(keplerBodiesOf(catalog)),
  ];
  const ephemeris = new CompositeEphemeris(providers, systemsOf(catalog));
  // Every catalogue body must be computable by something.
  const known = ephemeris.knownBodies();
  const missing = catalog.bodies.filter((b) => !known.has(b.id)).map((b) => b.id);
  if (missing.length) throw new Error(`No ephemeris for: ${missing.join(', ')}`);
  return ephemeris;
}
