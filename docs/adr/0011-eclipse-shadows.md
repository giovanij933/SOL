# ADR-0011: Eclipse shadows: two disks, a table of the exact fraction, light time

- Status: Accepted · Date: 2026-12-06

## Context

Every body can shadow every other: the Moon on Earth and Earth on the Moon, the Galilean
moons on Jupiter, Titan on Saturn, Jupiter on its moons. What has to be right:

- **Placement to kilometres.** The 2024-04-08 eclipse path is a milestone 3 test, and a
  total eclipse's umbra is only about 200 km across.
- **The penumbra's light curve.** The light left is the visible part of a limb-darkened
  Sun behind a disk. Taking the Sun as a uniform disk is wrong by several percent in the
  partial phases.
- **Oblate occulters.** Jupiter and Saturn are 6–10 % flattened. Their shadows on their
  moons are not circles.
- **Readable scale.** Bodies are drawn magnified (ADR-0008), but a shadow must still fall
  where it really does.
- **Cost.** Every lit pixel of every body, on phones, on WebGPU and on WebGL 2.

The exact visible fraction (`sunVisibleFraction`, core/optics/eclipse.ts) integrates the
limb-darkened disk over the lens the occulter cuts out. That is too costly per pixel and per
occulter.

## Options

1. **Shadow maps** rendered from the Sun.
   - A 200 km umbra on a 12,700 km planet needs a very fine map per occulter, at
     planetary distances.
   - The penumbra would come from filtering, not from the Sun's disk.
2. **The uniform-disk lens area in closed form**, per pixel.
   - Cheap and exact for a uniform Sun.
   - Several percent wrong in the partial phases, and no help for oblate occulters.
3. **Reduce each occulter to two disks per pixel and read the exact limb-darkened fraction
   from a table**, with the occulters for each body chosen on the CPU once per frame.

## Decision

Option 3.

- **Two disks.** Seen from a point, an ellipsoid occulter becomes a disk of angular radius
  b. To do this, the occulter is scaled to the unit sphere along its axes:
  - its angular radius there is b;
  - its separation from the Sun is d = 2·asin(|q̂ + p̂|/2), which is stable near
    alignment where an arccosine is not;
  - the Sun's radius a is stretched by the scaling across the limb. The direction across
    the limb is made perpendicular to the Sun twice; once leaves rounding noise on the
    shadow's axis, and the annulus of an annular eclipse read as totality.

  The glare uses the same reduction (`ellipsoidOcculter`).

- **The table.** The visible fraction depends only on two ratios:
  - q = a/(a + b);
  - w, where d lies between the contacts: 0 at second contact, 1 at first, negative
    inside.

  The fraction has kinks at both contacts and, across q, where the disks are equal. Those
  fall on samples, so bilinear filtering never interpolates across one. Samples are even
  in √|w| and in √(2|q − ½|): the light past second contact of nearly equal disks grows as
  δ^1.5, and every solar eclipse is nearly equal disks. The table is 257 × 129 half floats,
  built from the exact formula when the first material needs it. It is within 4.4·10⁻⁴ of
  the exact fraction everywhere. With s = (d − b)/a in place of w the error was 1.7 % at every solar eclipse.

- **Which occulters.** Once per frame on the CPU (`sim/shadows.ts`):
  - an occulter is tested on a body only if its penumbral cone reaches the body's
    bounding sphere, including its air;
  - at most four per body, the largest-looking first.

  Each shader loops over at most four occulters. For a body that no shadow reaches, the
  loop is four uniform branches not taken.

- **Light time.** Light reaching a body passed the occulter r/c earlier, when the occulter
  stood v·r/c back along its path. Occulters and the Sun are placed there, to first order.
  For the Moon's shadow on Earth this is 1.3 s and moves the shadow 38 km on the ground,
  a fifth of a total eclipse's width.
- **True geometry in either scale.** Shaded points are mapped back to true kilometres
  (1/S) and occulters are used at their true size and place, as the Sun's direction is
  (`render/sunlight.ts`). In readable scale a magnified moon's shadow on its planet is
  therefore smaller than the moon is drawn.
- **Where.** Every surface (`bodyMaterial.ts`), every sample of the air's in-scattering
  and the cloud deck (`atmosphereMaterial.ts`). A body drawn as a point is dimmed by the
  light at its centre.
- **The twin.** `tabulatedEllipsoidFraction` (core/optics/shadow.ts) reads the same
  half-float values as the GPU, with the same texel addressing.

## Consequences

- **Evidence.**
  - Accuracy tests (`tests/accuracy/eclipses.test.ts`) against NASA's catalogues (Espenak),
    1901–2100:
    - the shadow axis meets the ground within 10.9 km of greatest eclipse over 264 central
      solar eclipses (mean 4.6 km). Without light time: 47 km;
    - total, annular or hybrid as catalogued, with the Moon's size against the Sun's within
      1.0·10⁻³;
    - the Moon's centre dark in all 166 total lunar eclipses and partly lit in the 118 deep
      penumbral ones.
  - Unit tests check the table against the exact fraction (40,000 random cases and real
    shadows), oblate occulters, and that the occulter test never drops a body any part of
    which is shadowed.
  - End-to-end tests (`tests/e2e/shadows.spec.ts`):
    - Io's and Europa's shadows on Jupiter, each pixel predicted from the frame without
      shadows and the exact model at the point its ray meets: worst 1 of 255 levels, the
      light taken within 1.1·10⁻⁴, the centroid within 0.04 px, on WebGL 2 and WebGPU;
    - the 2024 eclipse's dark core on Earth, through the air and clouds: within 0.5 % of
      the model's size and 0.13 px (0.6 km) of its centre;
    - the Moon in Earth's umbra on 2025-03-14, as a disk and as a point: black until
      2026-12-25, copper since (ADR-0020).
- **Cost.** Per pixel and occulter: about ten dot products, three arcsines, a square root
  and one texture fetch. The air evaluates it at each of its 20 samples per ray, so an
  eclipse on Earth costs the sky about twenty times what it costs the ground. Building the
  table takes 23 ms in Node.
- **Limitations.**
  - Earth's air bends and reddens the sunlight it passes into its umbra since ADR-0020
    (the copper Moon; Earth occults with 80 km of air). Other occulters' air neither bends
    nor dims the light.
  - Rings neither cast these shadows nor receive them. Saturn's shadow on its rings and
    theirs on Saturn are separate (`ringOptics.ts`).
  - Occulters multiply, so where two overlap in front of the Sun the overlap counts twice.
    This is rare, and small when it happens.
  - Single scattering in the air (ADR-0009): the sky inside the umbra is black, where a
    real one keeps the glow of sunlit air beyond the shadow on the horizon.
  - A body drawn as a point takes the light at its centre, not the mean over its disk.
