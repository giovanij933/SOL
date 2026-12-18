/**
 * Catalogue schema. Bodies are data: adding a moon or a comet means adding an entry here,
 * not code (see ARCHITECTURE.md "How to add a body").
 *
 * Every physical number carries a `source` key that must exist in sources.json; values not
 * yet verified against a primary source carry `provisional: true` (ADR-0007).
 */

import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'kebab-case id');

export const Quantity = z.object({
  value: z.number(),
  /** 1-σ uncertainty, same unit. */
  sigma: z.number().nonnegative().optional(),
  source: z.string().min(1),
  provisional: z.boolean().optional(),
  note: z.string().optional(),
});
export type Quantity = z.infer<typeof Quantity>;

const periodicTerm = z.tuple([
  z.number(), // amplitude (deg)
  z.number(), // phase (deg)
  z.number(), // rate (deg per T or d)
  z.enum(['T', 'd']),
  z.enum(['s', 'c']),
]);

export const RotationSpec = z.object({
  /** α₀ polynomial in T (Julian centuries TDB from J2000), degrees. */
  ra: z.array(z.number()).min(1),
  /** δ₀ polynomial in T, degrees. */
  dec: z.array(z.number()).min(1),
  /** W polynomial in d (days TDB from J2000), degrees. */
  w: z.array(z.number()).min(1),
  wT: z.array(z.number()).optional(),
  raTerms: z.array(periodicTerm).optional(),
  decTerms: z.array(periodicTerm).optional(),
  wTerms: z.array(periodicTerm).optional(),
  source: z.string().min(1),
  provisional: z.boolean().optional(),
  note: z.string().optional(),
});
export type RotationSpec = z.infer<typeof RotationSpec>;

export const Shape = z.object({
  /** Mean (volumetric or cartographic) radius, km. */
  meanKm: z.number().positive(),
  /** Equatorial and polar radius, km (oblate spheroid). */
  equatorialKm: z.number().positive(),
  polarKm: z.number().positive(),
  /** Triaxial semi-axes a ≥ b ≥ c, km, when significantly non-spheroidal. */
  triaxialKm: z.tuple([z.number(), z.number(), z.number()]).optional(),
  source: z.string().min(1),
  provisional: z.boolean().optional(),
  note: z.string().optional(),
});
export type Shape = z.infer<typeof Shape>;

/**
 * Cometary-form osculating elements, ecliptic and mean equinox of J2000 (obliquity
 * 84381.448″). Valid for elliptic (e < 1) and hyperbolic (e > 1) orbits.
 */
export const KeplerElements = z.object({
  /** Body the elements refer to: `sun` (heliocentric) or `ssb` (barycentric, distant bodies). */
  centre: id,
  /** Perihelion distance, AU (au = 149 597 870.7 km). */
  qAu: z.number().positive(),
  e: z.number().nonnegative(),
  iDeg: z.number(),
  nodeDeg: z.number(),
  periDeg: z.number(),
  /** Time of perihelion passage, JD (TDB). */
  tpJdTdb: z.number(),
  /** Epoch of osculation, JD (TDB): accuracy degrades away from it. */
  epochJdTdb: z.number(),
  /** GM the elements were computed with and must be propagated with, km³/s². */
  gm: z.number().positive(),
  source: z.string().min(1),
  provisional: z.boolean().optional(),
  note: z.string().optional(),
});
export type KeplerElements = z.infer<typeof KeplerElements>;

/** How a body's position is computed. */
export const EphemerisSpec = z.discriminatedUnion('kind', [
  /** Built-in providers (DE, astronomy-engine, satellite theories) know this id. */
  z.object({ kind: z.literal('builtin') }),
  /** Derived from the system barycentre and satellite reflex (planet centres). */
  z.object({ kind: z.literal('system-primary') }),
  /** Synchronous satellite positioned by a rotation model (Charon, Triton). */
  z.object({
    kind: z.literal('synchronous'),
    centre: id,
    /** Whose rotation model gives the direction: the satellite's own or the centre's. */
    model: z.enum(['self', 'centre']),
    sign: z.union([z.literal(1), z.literal(-1)]),
    distanceKm: Quantity,
    /**
     * Rotation (deg) about the model's pole added to the model's W for *positions* only,
     * when the cartographic W₀ is offset from the ephemeris (calibrated by the pipeline).
     */
    phaseOffsetDeg: Quantity.optional(),
  }),
  /**
   * Two-body propagation of osculating elements. Elements come from `elements` when given
   * inline (hand-entered, e.g. a newly discovered comet) or else from the pipeline-generated
   * table `data/generated/elements.json`, keyed by body id. Giving both is an error.
   */
  z.object({ kind: z.literal('kepler'), elements: KeplerElements.optional() }),
]);
export type EphemerisSpec = z.infer<typeof EphemerisSpec>;

export const MagnitudeSpec = z.discriminatedUnion('model', [
  /** Planet-specific formulas (Mallama & Hilton 2018), implemented in code. */
  z.object({ model: z.literal('planet') }),
  /** IAU H, G system (asteroids, moons). */
  z.object({
    model: z.literal('HG'),
    H: z.number(),
    G: z.number(),
    source: z.string().min(1),
    provisional: z.boolean().optional(),
    note: z.string().optional(),
  }),
  /**
   * A polynomial phase law: m = V0 + 5·log₁₀((r / 1 au)·(Δ / distanceKm)) + b·α + c2·α² + c·α⁴,
   * α the phase angle in degrees. The Moon's (Allen; Krisciunas & Schaefer 1991, eq. 9) has
   * b and c; Earth's (Mallama & Hilton 2018) b and c2.
   */
  z.object({
    model: z.literal('phase-polynomial'),
    V0: z.number(),
    distanceKm: z.number().positive(),
    b: z.number(),
    c: z.number(),
    c2: z.number().optional(),
    /** B − V colour index: the colour of the light the body reflects (moonlight). */
    bMinusV: Quantity.optional(),
    source: z.string().min(1),
    provisional: z.boolean().optional(),
    note: z.string().optional(),
  }),
  /** Comet total magnitude m = M1 + 5 log Δ + K1 log r. */
  z.object({
    model: z.literal('comet'),
    M1: z.number(),
    K1: z.number(),
    source: z.string().min(1),
    provisional: z.boolean().optional(),
    note: z.string().optional(),
  }),
]);
export type MagnitudeSpec = z.infer<typeof MagnitudeSpec>;

/** A planet's rings, drawn as a flat annulus in its equatorial plane. */
export const RingSpec = z.object({
  /**
   * Radial strip texture in public/textures/manifest.json. Its entry gives the radii the
   * strip spans (`radiiKm`, fitted to published ring features by the pipeline): that is
   * where the rings are drawn.
   */
  texture: z.string(),
  /** Outer edge of the main rings (km), for spacing moons in readable scale. */
  outerKm: Quantity,
});
export type RingSpec = z.infer<typeof RingSpec>;

/** A vector quantity: one value per colour channel (red, green, blue). */
export const ChannelQuantity = z.object({
  value: z.tuple([z.number(), z.number(), z.number()]),
  source: z.string().min(1),
  provisional: z.boolean().optional(),
  note: z.string().optional(),
});
export type ChannelQuantity = z.infer<typeof ChannelQuantity>;

/**
 * An atmosphere for rendering (model and units: core/optics/atmosphere.ts): exponential
 * molecular and aerosol layers, each given by its vertical optical depth per colour channel
 * (at 680, 550 and 440 nm) and its scale height, and an absorbing ozone layer. The pipeline
 * builds each atmosphere's sky table (multiple scattering, ozone air mass) from these values
 * (orrery_pipeline/data/sky.py): change one, and regenerate it.
 */
export const AtmosphereSpec = z.object({
  rayleigh: z.object({ opticalDepth: ChannelQuantity, scaleHeightKm: Quantity }),
  mie: z
    .object({
      /** Extinction optical depth. */
      opticalDepth: ChannelQuantity,
      singleScatteringAlbedo: Quantity,
      /** Asymmetry g of the Cornette–Shanks phase function. */
      asymmetry: Quantity,
      scaleHeightKm: Quantity,
    })
    .optional(),
  ozone: z
    .object({
      /** Vertical absorption optical depth. */
      opticalDepth: ChannelQuantity,
      /**
       * Height of the layer's peak and its half-width: the density rises linearly from zero
       * at centre − halfWidth and falls back to zero at centre + halfWidth.
       */
      centreKm: Quantity,
      halfWidthKm: Quantity,
    })
    .optional(),
  /**
   * Lambertian albedo of the ground under the air, for the light it reflects back into the
   * sky (multiple scattering only: the ground itself is drawn from its maps).
   */
  groundAlbedo: Quantity.optional(),
  /**
   * Airglow (core/optics/airglow.ts): shells of uniform emission between two heights above
   * the top of the scattering air, each with its emission lines and continua as seen at the
   * zenith from below the shell, in rayleighs (10¹⁰ photons m⁻² s⁻¹ of column).
   */
  airglow: z
    .array(
      z.object({
        name: z.string(),
        bottomKm: Quantity,
        topKm: Quantity,
        lines: z.array(
          z.object({
            name: z.string(),
            wavelengthNm: z.number().positive(),
            zenithRayleigh: Quantity,
          }),
        ),
        continua: z.array(
          z.object({
            name: z.string(),
            fromNm: z.number().positive(),
            toNm: z.number().positive(),
            /** Rayleighs per nm, flat between fromNm and toNm. */
            zenithRayleighPerNm: Quantity,
          }),
        ),
      }),
    )
    .optional(),
});
export type AtmosphereSpec = z.infer<typeof AtmosphereSpec>;

export const RenderSpec = z.object({
  /** Base colour (sRGB hex) used when no texture is loaded and for labels/orbits. */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Bond/geometric albedo for shading if no texture. */
  albedo: z.number().min(0).max(1).optional(),
  /** Texture key in public/textures/manifest.json. */
  texture: z.string().optional(),
  /** Visual preset for special materials. */
  material: z
    .enum(['sun', 'earth', 'gas-giant', 'ice-giant', 'rocky', 'icy', 'hazy', 'comet'])
    .optional(),
  rings: RingSpec.optional(),
  atmosphere: AtmosphereSpec.optional(),
  /** Texture of the light the night side emits (city lights), sRGB. */
  night: z.string().optional(),
  /** A cloud layer: coverage texture (linear, 0–1) drawn as a shell at `altitudeKm`. */
  clouds: z.object({ texture: z.string(), altitudeKm: Quantity, albedo: Quantity }).optional(),
  /** Specular water: mask texture (1 = water) and its mean-square wave slope. */
  ocean: z.object({ mask: z.string(), slopeVariance: Quantity }).optional(),
});
export type RenderSpec = z.infer<typeof RenderSpec>;

export const BodyKind = z.enum([
  'star',
  'planet',
  'dwarf-planet',
  'moon',
  'asteroid',
  'comet',
  'barycentre',
]);
export type BodyKind = z.infer<typeof BodyKind>;

export const Body = z.object({
  id,
  name: z.string().min(1),
  /** Official designation when it differs from the name, e.g. "C/2025 N1 (ATLAS)". */
  designation: z.string().optional(),
  kind: BodyKind,
  /** Free-form tags for search and filters, e.g. "interstellar", "near-earth". */
  tags: z.array(z.string()).optional(),
  /** Body this one orbits, for hierarchy and UI (moon → planet, planet → sun). */
  parent: id.optional(),
  naifId: z.number().int().optional(),
  /** Importance 0–1 for label priority and search ranking. */
  importance: z.number().min(0).max(1),
  ephemeris: EphemerisSpec,
  /** For a system primary: its barycentre and the system's total GM. */
  system: z.object({ barycentre: id, gm: Quantity }).optional(),
  /** GM of the body alone, km³/s². */
  gm: Quantity.optional(),
  shape: Shape.optional(),
  rotation: RotationSpec.optional(),
  magnitude: MagnitudeSpec.optional(),
  render: RenderSpec,
  /** One-line description for the info panel. */
  summary: z.string().optional(),
});
export type Body = z.infer<typeof Body>;

export const Source = z.object({
  title: z.string(),
  url: z.string().url().optional(),
  license: z.string().optional(),
});
export const Sources = z.record(z.string(), Source);
export type Sources = z.infer<typeof Sources>;

export const BodyFile = z.object({ bodies: z.array(Body) });

/** Pipeline-generated element table (data/generated/elements.json). */
export const ElementsFile = z.object({ elements: z.record(z.string(), KeplerElements) });
