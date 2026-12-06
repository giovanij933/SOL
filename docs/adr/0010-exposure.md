# ADR-0010: Exposure: physical light, a half-float scene and a meter keyed on the subject

- Status: Accepted · Date: 2026-12-06

## Context

The light in the scene spans fourteen orders of magnitude. Take a white surface lit
face-on by the Sun at 1 au as 1. Then:

| Source                            | Relative brightness |
| --------------------------------- | ------------------- |
| The Sun's disk                    | 4.6 × 10⁴           |
| Sunlit Earth                      | 0.3                 |
| Neptune                           | 3 × 10⁻⁴            |
| City lights                       | 2 × 10⁻⁵            |
| A night side lit by ambient light | 10⁻⁸                |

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
    - markers and orbit lines clear it under themselves;
    - stars leave it as it is.
- **The output pass.** ACES tone mapping, sRGB encoding, a fixed triangular dither of ±1
  code value (dark gradients band without it), alpha 1.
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
    - the dark-sky exposure in deep space;
    - Neptune against Earth;
    - a planet's disk against its magnitude, to 1.5 % (measured: Mercury −0.04 %, Neptune
      −0.56 %, its flattening). The test serves flat maps, so the bodies are uniform Lambert
      spheres, and it multiplies the far-field magnitude by `nearFieldFactor`: seen from 5.5
      radii, a full sphere is 14 % brighter than the far-field formula says.
- **Limitations.**
  - No glare or bloom yet (M2c-2): a small Sun is a burnt-out disk.
  - No local tone mapping: a night side beside a day side is black, as in a photograph.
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
