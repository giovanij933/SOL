/**
 * The body catalogue: every body the app knows, as validated data.
 *
 * Data lives in `data/*.json` (hand-curated, every number sourced) and
 * `data/generated/elements.json` (two-body elements written by the pipeline). This module
 * merges them and checks cross-references on load; the full schema validation (zod) runs in
 * tests/unit/catalog.test.ts so the app bundle does not carry the schema library.
 */

import type { Body, KeplerElements, Sources } from './schema';
import sourcesJson from './data/sources.json';
import innerJson from './data/inner.json';
import earthJson from './data/earth.json';
import marsJson from './data/mars.json';
import jupiterJson from './data/jupiter.json';
import saturnJson from './data/saturn.json';
import uranusJson from './data/uranus.json';
import neptunePlutoJson from './data/neptune-pluto.json';
import smallBodiesJson from './data/small-bodies.json';
import cometsJson from './data/comets.json';
import elementsJson from './data/generated/elements.json';

export type { Body, BodyKind, KeplerElements, Quantity, RotationSpec, Shape } from './schema';

/** Raw inputs, exported for the schema test. Order defines the default listing order. */
export const RAW_BODY_FILES: Readonly<Record<string, unknown>> = {
  'inner.json': innerJson,
  'earth.json': earthJson,
  'mars.json': marsJson,
  'jupiter.json': jupiterJson,
  'saturn.json': saturnJson,
  'uranus.json': uranusJson,
  'neptune-pluto.json': neptunePlutoJson,
  'small-bodies.json': smallBodiesJson,
  'comets.json': cometsJson,
};
export const RAW_SOURCES: unknown = sourcesJson;
export const RAW_ELEMENTS: unknown = elementsJson;

export class CatalogError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Catalogue is inconsistent:\n  - ${problems.join('\n  - ')}`);
  }
}

export interface Catalog {
  /** All bodies, in catalogue order. Kepler bodies always carry resolved `elements`. */
  readonly bodies: readonly Body[];
  readonly sources: Sources;
  has(id: string): boolean;
  /** The body with this id; throws if unknown. */
  get(id: string): Body;
  /** Bodies whose `parent` is `id` (barycentres excluded). */
  children(id: string): readonly Body[];
  /** Two-body elements for a `kepler` body. */
  elementsOf(id: string): KeplerElements;
}

/** Ids that are valid centres without being catalogue bodies. */
const BUILTIN_CENTRES = new Set(['ssb']);

/**
 * Merge body files and generated elements, and check every cross-reference. Pure: the
 * inputs are assumed to match the schema (the unit test proves that for the shipped data).
 */
export function buildCatalog(
  files: readonly { bodies: readonly Body[] }[],
  sources: Sources,
  generated: { elements: Readonly<Record<string, KeplerElements>> },
): Catalog {
  const problems: string[] = [];
  const byId = new Map<string, Body>();
  const bodies: Body[] = [];

  for (const file of files) {
    for (const raw of file.bodies) {
      if (byId.has(raw.id)) problems.push(`duplicate id "${raw.id}"`);
      let body = raw;
      if (raw.ephemeris.kind === 'kepler') {
        const gen = generated.elements[raw.id];
        if (raw.ephemeris.elements && gen) {
          problems.push(`"${raw.id}" has inline elements and generated ones; remove one`);
        } else if (!raw.ephemeris.elements && !gen) {
          problems.push(`"${raw.id}" is a kepler body without elements (inline or generated)`);
        } else if (gen) {
          body = { ...raw, ephemeris: { kind: 'kepler', elements: gen } };
        }
      }
      byId.set(body.id, body);
      bodies.push(body);
    }
  }

  const exists = (id: string) => byId.has(id) || BUILTIN_CENTRES.has(id);
  for (const b of bodies) {
    if (b.parent && !exists(b.parent)) problems.push(`"${b.id}": unknown parent "${b.parent}"`);
    if (b.system && !byId.has(b.system.barycentre)) {
      problems.push(`"${b.id}": unknown system barycentre "${b.system.barycentre}"`);
    }
    const eph = b.ephemeris;
    if (eph.kind === 'synchronous' && !byId.has(eph.centre)) {
      problems.push(`"${b.id}": unknown synchronous centre "${eph.centre}"`);
    }
    if (eph.kind === 'kepler' && eph.elements && !exists(eph.elements.centre)) {
      problems.push(`"${b.id}": unknown elements centre "${eph.elements.centre}"`);
    }
    if (eph.kind === 'system-primary' && !b.system) {
      problems.push(`"${b.id}": system-primary without a "system" block`);
    }
  }
  for (const id of Object.keys(generated.elements)) {
    const b = byId.get(id);
    if (!b || b.ephemeris.kind !== 'kepler') {
      problems.push(`generated elements for "${id}", which is not a kepler body`);
    }
  }
  for (const key of collectSourceKeys(bodies)) {
    if (!(key in sources)) problems.push(`unknown source "${key}"`);
  }
  if (problems.length) throw new CatalogError(problems);

  const childrenOf = new Map<string, Body[]>();
  for (const b of bodies) {
    if (!b.parent || b.kind === 'barycentre') continue;
    const list = childrenOf.get(b.parent) ?? [];
    list.push(b);
    childrenOf.set(b.parent, list);
  }

  return {
    bodies,
    sources,
    has: (id) => byId.has(id),
    get(id) {
      const b = byId.get(id);
      if (!b) throw new Error(`Unknown body "${id}"`);
      return b;
    },
    children: (id) => childrenOf.get(id) ?? [],
    elementsOf(id) {
      const eph = this.get(id).ephemeris;
      if (eph.kind !== 'kepler' || !eph.elements) throw new Error(`"${id}" has no elements`);
      return eph.elements;
    },
  };
}

/** Every value of a `source` property anywhere inside the bodies. */
function collectSourceKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const v of value) collectSourceKeys(v, out);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'source' && typeof v === 'string') out.add(v);
      else collectSourceKeys(v, out);
    }
  }
  return out;
}

let shared: Catalog | undefined;

/** The shipped catalogue (built once, lazily). */
export function getCatalog(): Catalog {
  shared ??= buildCatalog(
    Object.values(RAW_BODY_FILES) as { bodies: Body[] }[],
    RAW_SOURCES as Sources,
    RAW_ELEMENTS as { elements: Record<string, KeplerElements> },
  );
  return shared;
}
