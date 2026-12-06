/**
 * The shipped catalogue must match the schema and be internally consistent. This is the
 * gate that lets the app skip runtime schema validation (src/catalog/index.ts).
 */
import { describe, expect, it } from 'vitest';
import { getCatalog, RAW_BODY_FILES, RAW_ELEMENTS, RAW_SOURCES } from '@/catalog';
import { BodyFile, ElementsFile, Sources } from '@/catalog/schema';
import { CHANNEL_WAVELENGTHS_NM } from '@/core/optics/atmosphere';

describe('catalogue', () => {
  it.each(Object.entries(RAW_BODY_FILES))('%s matches the schema', (_name, raw) => {
    const r = BodyFile.safeParse(raw);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it('sources and generated elements match the schema', () => {
    expect(Sources.safeParse(RAW_SOURCES).success).toBe(true);
    const r = ElementsFile.safeParse(RAW_ELEMENTS);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it('builds without cross-reference problems', () => {
    expect(() => getCatalog()).not.toThrow();
  });

  it('contains every body in the v1 scope', () => {
    const c = getCatalog();
    const required = [
      'sun',
      'mercury',
      'venus',
      'earth',
      'moon',
      'mars',
      'phobos',
      'deimos',
      'jupiter',
      'io',
      'europa',
      'ganymede',
      'callisto',
      'saturn',
      'mimas',
      'enceladus',
      'tethys',
      'dione',
      'rhea',
      'titan',
      'hyperion',
      'iapetus',
      'uranus',
      'miranda',
      'ariel',
      'umbriel',
      'titania',
      'oberon',
      'neptune',
      'triton',
      'pluto',
      'charon',
      'ceres',
      'eris',
      'haumea',
      'makemake',
      'halley',
      '3i-atlas',
    ];
    for (const id of required) expect(c.has(id), id).toBe(true);
  });

  it('every non-barycentre body has a shape, and planets and the Moon a rotation model', () => {
    const c = getCatalog();
    for (const b of c.bodies) {
      if (b.kind === 'barycentre') continue;
      if (b.kind === 'planet' || b.id === 'moon' || b.id === 'sun') {
        // Earth's orientation comes from core/frames (IERS conventions), not WGCCRE.
        if (b.id !== 'earth') expect(b.rotation, b.id).toBeDefined();
      }
      // Comet nuclei and interstellar objects often have no measured size.
      if (b.kind !== 'comet' && !b.tags?.includes('interstellar')) {
        expect(b.shape, b.id).toBeDefined();
      }
    }
  });

  it('system GM exceeds the primary plus its listed satellites', () => {
    const c = getCatalog();
    for (const b of c.bodies) {
      if (!b.system || !b.gm) continue;
      const sats = c.children(b.id).reduce((s, m) => s + (m.gm?.value ?? 0), 0);
      // Equality within 0.01 % allows for unlisted small moons and rings.
      expect(b.gm.value + sats, b.id).toBeLessThanOrEqual(b.system.gm.value * 1.0001);
      expect(b.gm.value + sats, b.id).toBeGreaterThanOrEqual(b.system.gm.value * 0.999);
    }
  });

  it('flags every value from the "illustrative" source as provisional', () => {
    const c = getCatalog();
    const walk = (v: unknown, path: string): void => {
      if (!v || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      if (o.source === 'illustrative') expect(o.provisional, path).toBe(true);
      for (const [k, x] of Object.entries(o)) walk(x, `${path}.${k}`);
    };
    for (const b of c.bodies) walk(b, b.id);
  });
});

describe('atmosphere data', () => {
  const earth = getCatalog().get('earth').render.atmosphere!;

  it('Earth’s Rayleigh optical depths follow Hansen & Travis (1974) at the channel wavelengths', () => {
    const tau = (nm: number) => {
      const l = nm / 1000;
      return 0.008569 * l ** -4 * (1 + 0.0113 * l ** -2 + 0.00013 * l ** -4);
    };
    CHANNEL_WAVELENGTHS_NM.forEach((nm, k) => {
      expect(earth.rayleigh.opticalDepth.value[k]).toBeCloseTo(tau(nm), 4);
    });
  });

  it('Earth’s aerosol optical depths follow the stated Ångström law (exponent 1.1)', () => {
    const t = earth.mie!.opticalDepth.value;
    CHANNEL_WAVELENGTHS_NM.forEach((nm, k) => {
      expect(t[k]).toBeCloseTo(0.064 * (nm / 550) ** -1.1, 4);
    });
  });
});
