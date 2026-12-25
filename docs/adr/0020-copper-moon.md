# ADR-0020: The copper Moon: sunlight bent into Earth's umbra by its air

- Status: Accepted · Date: 2026-12-25

## Context

The Moon in Earth's umbra was drawn black (ADR-0011's first limitation). A real totally
eclipsed Moon is copper-red, dimmed some ten-thousandfold. Earth's air refracts sunlight
around the limb into the umbra and reddens it on the way. Light through the upper air keeps
its colour, so the umbra's edge often shows a blue or turquoise rim, where ozone has taken
the orange. The edge itself is the shadow of the air as much as of the solid planet: crater
timings put it 1/85 of the umbra's radius outside the geometric one (Danjon 1951), and
almanacs add 1/50 (Chauvenet's rule). From one eclipse to the next the eclipsed Moon's
brightness varies by a factor of a hundred and more (Danjon's scale, L = 0 to 4). The
stratosphere's volcanic aerosol and the clouds along the terminator cause most of that.

## Options

1. **A tint**: draw the umbra in a fixed copper at a fixed fraction of sunlight. It is
   cheap, but it has no gradient and no rim, and nothing to check it against.
2. **A table computed offline** for the range of the Moon's distance, shipped as data: the
   model's assumptions are frozen in a file, apart from the catalogue's atmosphere.
3. **Trace the limb in the app**: trace rays grazing Earth through a standard atmosphere
   once, then integrate the light reaching each depth in the shadow for the receiver's own
   distance and the Sun's size. It uses the same optical depths that light the sky.

## Decision

Option 3: `core/optics/umbra.ts` (the twin, pure), `sim/shadows.ts` (where it applies) and
`render/eclipseOptics.ts` (`bentLight`, the shaders).

- **The air.**
  - Density: the US Standard Atmosphere 1976 below 86 km, layer by layer with its lapse
    rates. The bending is set by how fast density falls off in the lowest few kilometres.
  - Refractivity: standard air from Edlén (1966) at each channel's wavelength (680, 550 and
    440 nm), scaled with density, dry.
  - Extinction: the catalogue's atmosphere (ADR-0009). That means molecules, with their
    vertical optical depth spread over the standard density; aerosol near the ground; and
    ozone. A stratospheric background aerosol is added: optical depth 0.005 at 525 nm,
    Ångström exponent 1.5, 15–30 km (provisional; SAGE II's non-volcanic levels were
    0.004–0.006).
  - Clouds: the share of rays that clear them rises from 0.2 at the ground to 1 at 15 km
    (provisional: an estimate from cloud cover, for want of measured statistics along the
    limb). It sets the umbra's centre, lit by rays below 6 km. The outer umbra, lit from
    10–30 km, hardly depends on it.
- **The rays.** 200 tangent heights from 0 to 80 km, crowded towards the ground, traced
  once through the spherically symmetric air. Bending is δ = −2p∫(dn/dr)/(n√(n²r² − p²))dr
  and optical depth τ = 2∫σnr/√(n²r² − p²)dr, with p = n(r₀)r₀ (Bouguer's invariant). The
  substitution r = r₀ + u² removes the square root's singularity, and Simpson's rule takes
  200 steps. At the ground δ = 66′, twice the horizon's refraction.
- **The light.** Radiance is conserved along a ray, so a point in the shadow receives
  E/E☉ = (1/Φ)∫∫T·I dΩ over the ring of air it sees. The ring element at angle β from
  Earth's centre shows the Sun's disk at β − δ(h) in the same azimuth. The integral runs
  over heights, and around the ring in closed form for the arc that falls on the
  limb-darkened disk (8-point Gauss–Legendre, smooth through the limb's cusp). Intervals
  where the ring meets the disk's edge are cut finer.
- **The occulter.** For direct light, Earth is its ellipsoid plus 80 km of air
  (`ShadowPlan.occulterRadiiKm`). Every ray below that height is counted as bent and
  dimmed, and none twice. Above it the air bends light by under 0.01″ and dims it by under
  10⁻⁴. The total light does not change with the cutoff (unit tests). The receiver's
  `centreLight` stays the direct light alone.
- **The table.** Each receiver in Earth's shadow gets 512 samples over x = d − b (from the
  shadow's axis to the first contact with the air), built on demand. Samples fall on the
  two kinks where the air's top meets the Sun's limb. The table holds the light to the
  power ⅔ in half floats: linear interpolation then follows the (xMax − x)^1.5 fall to zero
  at first contact, and the table reads within 2 % of the exact integral. A table is
  rebuilt when the receiver's distance from Earth changes by 0.1 % (0.1 % in light) or the
  Sun's angular radius by 0.02 %.
- **The shaders.** `bentLight` reduces Earth's ellipsoid to two disks for the shaded point,
  exactly as the direct light does, and reads the table at x = d − asin(k/pr), with
  k = R/(R + 80 km). The result is added per channel to the direct light's visible
  fraction, under the same cosine: the bent light arrives within a degree of the Sun's
  direction. A body drawn as a point takes its magnitude from direct plus bent light, and
  its colour from the bent light's at the same luminance.
- **Unchanged.** Moonlight on Earth's night sky stays direct-only. The eclipsed Moon's light
  is 10⁻⁴ of the full Moon's, below the night sky's own glow.

## Consequences

- **Evidence** (`core/optics/umbra.test.ts`):
  - the standard atmosphere's layers join, and its column is 8.45 km of sea-level air;
  - Edlén's refractivity is 2.7652·10⁻⁴ at 633 nm;
  - bending at the ground is within 5 % of twice Sæmundsson's horizon refraction (the sky
    view's model) at 1013.25 hPa and 15 °C;
  - energy is conserved to 0.2 %: the light crossing the ring of air equals the light
    reaching the plane behind;
  - without air, the integral fills in exactly the plain planet's shadow past the planet
    with its air (to 10⁻³, the visible-fraction formula's own accuracy);
  - direct plus bent light changes by under 1 % whether the air is cut at 60 or 100 km;
  - the umbra is copper: red over green above 10 at the centre, about 10⁻⁴ of sunlight,
    brightening tenfold towards the edge, with a blue rim just inside it;
  - the visible edge (the steepest fall of light) lies 0.70–0.73′ outside the plain umbra,
    1/56 to 1/58 of its radius, whatever the cutoff above 60 km. The test asks for 1/85 to
    1/50.
- **Against NASA's catalogue** (`tests/accuracy/eclipses.test.ts`). Over all 166 total
  lunar eclipses of 1901–2100, at greatest eclipse the Moon's centre gets 2.8·10⁻⁵ to
  2.7·10⁻⁴ of sunlight (9 to 11.5 magnitudes below the full Moon). Red over green ranges
  from 6 to 30, darker and redder the deeper the eclipse. A sample spread over the umbral
  magnitude is tested.
- **In the app** (`tests/e2e/shadows.spec.ts`, 2025-03-14 at mid-totality):
  - as a disk, the pixels match the twin to 3 % in red and green;
  - as a point, the magnitude comes from the bent light, some ten magnitudes below the
    uneclipsed Moon's.
  - The curated moment "Total lunar eclipse" (7 September 2025) shows it; its claims are
    checked against NASA's catalogue and the twin (`tests/unit/moments.test.ts`).
- **Cost.**
  - Shaders: per pixel of a body in Earth's shadow, one more reduction (about ten dot
    products and two arcsines) and one texture fetch; elsewhere a uniform branch.
  - CPU: about 0.03 s to trace the rays, once per session at the first eclipse, and about
    0.05 s per table (measured in Node).
- **Limitations.**
  - No volcanic aerosol. After a large eruption (El Chichón 1982, Pinatubo 1991) real
    eclipses were ten to a hundred times darker than this (Danjon L = 0). The model is a
    clean stratosphere's, L = 2 to 3.
  - The clouds are one fixed screen (provisional), not the weather along the terminator
    on the night.
  - The air is dry and the same all round the limb: no day–night or latitude differences,
    no humidity in the refractivity.
  - The spectrum is three channels; light scattered rather than refracted into the umbra
    (the aureole) is left out.
  - Earth's flattening enters the geometry (the reduction to disks) but not the bending.
  - Bent light is not dimmed again by a second occulter in front of the Sun (none occurs:
    the Moon is the only body in Earth's umbra).
  - Other planets' air (Venus, Mars, Titan) bends nothing.
