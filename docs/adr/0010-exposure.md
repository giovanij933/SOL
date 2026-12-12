# ADR-0010: Exposure: physical light, a half-float scene and a meter keyed on the subject

- Status: Accepted · Date: 2026-12-06

## Context

The light in the scene spans fourteen orders of magnitude. Take a white surface lit
face-on by the Sun at 1 au as 1. Then:

| Source                        | Relative brightness |
| ----------------------------- | ------------------- |
| The Sun's disk                | 4.6 × 10⁴           |
| Sunlit Earth                  | 0.3                 |
| Neptune                       | 3 × 10⁻⁴            |
| City lights                   | 2 × 10⁻⁵            |
| A night side lit by starlight | 10⁻⁹                |

Stars are point sources, from magnitude −1.5 to 9.

Up to M2b the shaders wrote I/F with no inverse-square term. Neptune looked as bright as
Earth only by omission. The Sun was a texture at an arbitrary brightness. The stars showed
everywhere: beside a sunlit planet, and in the noon sky seen from the ground. No camera and
no eye sees them there.

What the app has to do:

- **Physical brightness.** Planets lit by the sunlight at their distance; the Sun's disk at
  its real brightness relative to them; city lights at their real luminance.
- **Every view well exposed.** A Neptune close-up, the night sky, the Sun up close,
  daylight on the ground.
- **No per-body tuning.** Bodies are catalogue data.

Constraints: three.js r187 with TSL on WebGPU and WebGL 2, a half-float render target
(maximum 65 504), multisampling, and phones.

## Options

1. **A fixed exposure per kind of view or per focused body.**
   - Simple.
   - Wrong for mixed views: the Sun beside Earth, dusk on the ground, a planet off-centre.
   - Needs tuning for each body.
2. **An analytic exposure from the scene description**: the focused body's sunlight and
   albedo.
   - No GPU readback.
   - Blind to what is actually in view: the night side, the sky from the ground, a target
     that is off-screen.
3. **Physical units and automatic exposure by metering the rendered frame**, as cameras
   and game engines do.
   - The usual meters do not fit this scene. A log-average of the whole frame or a
     histogram is dominated by black space. A metered fraction of lit pixels keys on the
     scatter of small magnified disks that the readable scale draws (ADR-0008), and that
     hides the stars in the overview.

## Decision

Option 3, with a meter designed for this scene. The pure logic is in `sim/exposure.ts`,
with unit tests. The GPU side is in `render/postprocess.ts` and `render/hdr.ts`.

- **Units.**
  - Every physical shader computes luminance relative to E☉/π and writes it times the
    frame's exposure E (`expose()`), clamped to 6 × 10⁴.
  - Pre-exposing keeps the half-float target in range. Unexposed values would overflow at
    the Sun and underflow on night sides.
  - Overlays (orbit lines, markers) write display values directly.
- **The scene pass.**
  - Half float, 4× MSAA.
  - The alpha channel marks physical pixels for the meter:
    - cleared to 0;
    - bodies write coverage;
    - air sets it to 1 (max blending);
    - markers and orbit lines write −1024 under themselves: a pixel they only partly
      cover (the multisampled edges of a line across a planet), and any meter tap that
      touches it, still reads as non-physical instead of as the planet plus the line.
      three.js clamps a node material's output at zero, so the value is set as the
      material's output node, after that clamp (`overlayBlending`);
    - stars leave it as it is.
- **The output pass.** Adds the Sun's glare (below), then ACES tone mapping, sRGB encoding,
  a fixed triangular dither of ±1 code value (dark gradients band without it), alpha 1.
- **The meter.**
  - Every 4 frames, 128 × 64 blocks of 4 × 4 bilinear taps, read back asynchronously.
  - Taps on the Sun's disk are found by direction (its angular radius plus 2 px) and
    counted apart.
  - The exposure keys on the **largest 4-connected object** of lit blocks: the subject, for
    example a planet with its night side and rings. Within that object it keys on the
    log-mean of the blocks within 6 stops of its brightest, bringing it to display value
    0.15.
  - That key is weighted by the object's coverage: none below a disk about 20 px across,
    full above about 40 px.
  - Bodies drawn magnified for readability (ADR-0008), other than the one in focus, are
    found by direction too and weigh 1/S², S their magnification: they show true surface
    brightness over S² times their true area. Without this, the inner planets, magnified
    a thousandfold beside the crescent of an outer planet, set the exposure.
  - From the ground, bodies' disks other than the Sun's (the Moon, the planets), drawn a
    pixel or more in radius, are found by direction and **metered apart**. The air joins
    everything in view into one object, and a small Moon's few blocks would be its bright
    part: the night would be exposed for them and the stars would go out. Apart, the disks
    count as an object in space does: their key, on their bright part, weighs in by their
    coverage of the frame, none below a disk about 20 px across, fully from about 40 px (a
    telescope's view of the Moon). Smaller bodies are drawn as point sprites, which clear
    the mask under themselves.
  - Otherwise the exposure rests at **E_dark**, the exposure at which point sources are
    physical.
  - The Sun has its own term, by its coverage:
    - ignored below 0.3 % of the frame (a photographer exposes for the scene and lets it
      burn out);
    - the subject from 3 %, with its disk's mean at display value 1.
- **Adaptation.** In log space, with time constants of 0.25 s towards brighter and 0.6 s
  towards darker. The first reading is applied at once.
- **Point sources.**
  - At E_dark, a magnitude-3.5 star's sprite carries its physical flux.
  - The night-sky style compresses brightness (flux^0.55, capped) and widens the halo of
    bright stars. This is an aesthetic deviation, and it applies at the dark-sky exposure
    only.
  - Below E_dark, sprites dim linearly with E, as on a sensor, and the cap applies after
    that.
  - So: no star by day or beside a sunlit planet; the brightest at dusk; all of them at
    night and in deep space.
- **The Sun.**
  - Emissive at its centre luminance (AU/R☉)² / 0.805, with quadratic limb darkening
    (0.47, 0.23), whose mean over the disk is 0.805.
  - Its texture's luminance pattern is shown at 25 % contrast about the map's mean, times
    the catalogue colour.
- **The Sun's glare.** Light scattered in the camera's optics about an overexposed Sun
  (`sim/glare.ts`, `render/glare.ts`):
  - Strength x: the Sun's light at the frame's exposure in units of the reference star's
    sprite, times the fraction of its disk in view and the transmittance of the air in the
    way. It starts where the night style stops growing a point (x ≈ 5900), so a Sun seen
    from far away swells continuously from a star into a glare.
  - Energy Q = 1274 · ((x/x_on)^0.3 − 1) display value × px², compressed like the stars'
    night style: an aesthetic choice, as linear energy would fill the screen. About 100 px
    of reach with the exposure set for a sunlit planet at 1 au, a few hundred in the dark.
  - Profile (1 + (ρ/1.5 px)²)^(−3/2) of the distance ρ from the disk's edge, a Moffat
    function: the wings of a lens's point-spread function fall about as ρ⁻³.
  - Added in the output pass, after the meter: compressed, it is not physical light, and
    metered it would set the exposure that sets it.
  - Dimmed by the visible fraction of the limb-darkened disk behind every displayed
    ellipsoid (`ellipsoidVisibleFraction`), and by the air's transmittance averaged over
    the part of the disk seen (`sunPastAtmosphere`). One ray to the Sun's centre is not
    enough: from orbit the disk spans many scale heights, and the ray to the centre of a
    Sun half set crosses the whole atmosphere while the half above it is clear.
- **Night sides.** Lit by an ambient 10⁻⁸ of 1 au sunlight (starlight and airglow), which
  shows as a dim disk at the dark-sky exposure. Ten times that, as before, drew the
  exposure at Neptune, where it nears the sunlight: a thin crescent's blocks were only a
  few times brighter than its night side, and the night side looked lit.
- **Albedo.** Bodies are shaded with the Lambert albedo A = 3p/2 of the catalogue's
  geometric albedo p (`lambertAlbedo`). A Lambert sphere with that albedo sends exactly the
  light of the magnitude formula, at every phase.
  - Maps are scaled by A / mean. The mean is each shipped file's linear luminance,
    area-weighted, measured by the pipeline on the JPEG as written: every pixel is decoded
    before averaging, because averaging encoded values reads a textured map darker.
  - Untextured bodies take the catalogue colour, scaled to luminance A.
  - Earth (clouds) and the Sun are excluded.

## Consequences

- **Brightness is consistent across the system.** Neptune gets about 900 times Earth's
  exposure and so reads as bright on screen, as in Voyager's images. The tests check
  both.
- **Stars behave as in photographs.** They vanish beside sunlit bodies and in daylight,
  thin out at dusk, and fill the night and deep space.
- **Transitions take about a second.** The readback arrives a frame or two late, then the
  exposure adapts. It lags fast camera moves a little; that is deliberate, and eye-like.
- **Readback cost.** 128 KB every 4 frames, asynchronous: a pixel buffer and fence on
  WebGL 2, a mapped buffer on WebGPU.
- **Tests.**
  - The metering logic is unit-tested.
  - The sky twin test holds the exposure at 1, with dither off.
  - End-to-end tests check:
    - the meter's Sun cone against float64 geometry, and that no Sun-bright pixel falls
      outside it, on both backends;
    - no stars by day and stars at night, from the ground;
    - from the ground, the Moon: the night at the dark-sky exposure with a full Moon in a
      70° and a 30° view and with a Moon rising at the edge of a 70° view; at dusk, the
      exposure the same to 2 % with the Moon drawn and not; keyed on the Moon in a 1.5°
      view. And the mask read back over the air: no pixel a line touches reads as even
      partly physical;
    - the dark-sky exposure in deep space;
    - Neptune against Earth;
    - a planet's disk against its magnitude, to 1.5 % (measured: Mercury −0.04 %, Neptune
      −0.56 %, its flattening). The test serves flat maps, so the bodies are uniform Lambert
      spheres, and it multiplies the far-field magnitude by `nearFieldFactor`: seen from 5.5
      radii, a full sphere is 14 % brighter than the far-field formula says;
    - the glare, photographed with and without it, against the model's profile and energy
      from the Sun's magnitude and the exposure: brightness to 1 % per channel, shape to
      2 % rms, centroid to 0.1 px (measured 3 × 10⁻⁴, 0.5 % and 0.002 px). Beside Earth on
      both backends; half set behind Earth's limb, reddened; half behind the Moon, its
      visible fraction against a sphere's and the ellipsoid's; and nothing at all when the
      Moon hides the Sun.
  - The visible fraction behind an ellipsoid is checked against ray casting, and the
    transmittance over the disk against a brute-force sum over it, to 3 × 10⁻⁴.
- **Limitations.**
  - Only the Sun has a glare; no bloom of other bright sources.
  - The glare's energy is compressed, not physical. Rings do not dim it, and occulters
    multiply, which counts twice the part where two overlap in front of the Sun.
  - A thin crescent is overexposed: the meter's blocks (10 px) average it with the night
    side around it.
  - A small Sun in the frame does not move the exposure, so at the dark-sky exposure its
    glare is a few hundred pixels across.
  - No local tone mapping: a night side beside a day side is black, as in a photograph.
    From the ground the Moon burns out white until it is some 40 px across, as in a
    photograph of the night sky; between 20 and 40 px the stars dim while it is still
    white.
  - The night sky from the ground has no light of its own yet (no airglow, no moonlight
    in the air): it is the stars' light through the air that the meter sees, and a
    moonlit night shows as many stars as a moonless one.
  - The Sun-miss diagnostic works only up to E = 30. At higher exposures sunlit planets
    reach the clamp too, and it reports NaN.
  - HDR displays are not targeted.
  - A single view of a real map differs from the magnitude formula by the map's own
    structure. The calibration matches the global mean; the hemisphere in view is
    brighter or darker. Range of the full-phase disk mean over all viewpoints, relative to
    the global mean:

    | Body    | Range     |
    | ------- | --------- |
    | Moon    | 0.60–1.39 |
    | Mars    | 0.74–1.34 |
    | Io      | 0.66–1.32 |
    | Neptune | 0.65–1.21 |
    | Uranus  | 0.74–1.20 |
    | Mercury | 0.82–1.20 |
    | Jupiter | 0.78–1.13 |

    Measured on 2026-12-05 from 5.5 radii at 10° phase, after the near-field factor:

    | Body    | Rendered vs magnitude | Why                                  |
    | ------- | --------------------- | ------------------------------------ |
    | Neptune | +16 %                 | bright equatorial bands face the Sun |
    | Uranus  | +19 %                 | bright north faces the Sun           |
    | Mars    | −23 %                 | dark hemisphere in view              |

    The maps are artists' composites, and their contrast is not calibrated photometry.
- **three.js gotcha.** `renderOutput()` un-premultiplies by alpha by default. The output
  pass passes alpha 1, because alpha here is the meter's mask, not coverage; otherwise
  every overlay on empty sky turns black.
- The alpha-fill pass of ADR-0001's notes is gone: the output pass writes alpha 1.

## Revisions

- 2026-12-12: overlays' −1024 had never reached the target. three.js clamps a node
  material's output at zero, and the lines' and markers' antialiased edges over air or a
  planet were metered as light, their display value divided by the exposure: as the
  exposure fell they read brighter (zoomed on the Moon from the ground, the constellation
  lines set the key). The value is now the material's output node. Also, from the ground,
  bodies' disks are metered apart (above): a rising Moon had put the night 445× below the
  dark-sky exposure.
