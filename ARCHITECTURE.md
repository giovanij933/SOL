# Architecture

How Orrery is put together, where things live, and how to extend it. The reasons behind
the big choices are in [docs/adr/](docs/adr/); the plan and milestones in
[PLAN.md](PLAN.md); the current state in [PROGRESS.md](PROGRESS.md).

## Layers

Dependencies point downward only. ESLint enforces the rules marked ✱.

```
 main.tsx        reads the link (sim/viewState.ts), mounts React, starts the app
   │
 app/            OrreryApp: wires everything, owns the frame loop, input, telemetry
   │
 ui/             React components (toolbar, info panel, search, time bar, help)
 render/         three.js: engine, ray-traced bodies, rings and atmospheres, eclipse shadows,
                 sprites, orbits, minor-planet belts, comets' comae and tails, stars, labels
   │
 sim/            clock, world state, camera, sky view, readable scale, shadow plan, orbit
                 sampling, comets' light, store
   │
 catalog/        body data (JSON + zod schema) → ephemeris assembly
 events/     ✱   almanac events: rise, set, twilight, phases, seasons, eclipses, planets
 ephemeris/  ✱   providers behind one interface, composite router
   │
 core/       ✱   time scales, frames, math, optics, belts, places and time zones: pure
                 functions, no DOM
```

✱ `core/`, `ephemeris/` and `events/` import nothing from three.js, React, the DOM,
`sim/`, `render/` or `ui/`, so they run unchanged in a Web Worker and in Node tests. No
file under `src/` (tests aside) may use Node built-ins.

| Path                   | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/time`        | Two-part Julian dates, calendar, UTC ↔ TAI ↔ TT ↔ TDB, ΔT, `Instant`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/core/frames`      | Precession–nutation (IAU 2006/2000B), sidereal time, ecliptic, topocentric, IAU rotation models; apparent places (`apparent.ts`: light time, aberration, light deflection, refraction and its inverse)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/core/astrology`   | Astrology's coordinates (ADR-0015): signs, the Lahiri ayanamsa, the ecliptic of date, the ascendant, midheaven and houses (Placidus, whole-sign, equal), aspects, the Moon's mean node. Checked in `tests/accuracy/astrology.test.ts`. `reading.ts` composes a natal reading from a chart and the text library in `text/en/` (ADR-0016)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/core/math`        | `vec3`, row-major `mat3` (SOFA conventions), angles, root finding, Chebyshev, `sinCos32` (the shaders' polynomial sine and cosine, as float32 computes them)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/core/optics`      | Plain-math twins of shaders, tested in Node: rings (`rings.ts`), atmospheric scattering, with a second, nearer light for the Moon (`atmosphere.ts`), the airglow's emitting shells (`airglow.ts`), spectra and colour indices to white-balanced linear sRGB (`colour.ts`), sun glint (`ocean.ts`), the Sun seen past bodies and air (`eclipse.ts`), eclipse shadows' table and occulter test (`shadow.ts`), sunlight bent into Earth's umbra (`umbra.ts`, ADR-0020)                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/core/belts`       | The belt files (`format.ts`), the twin of the belt shader's two-body motion (`propagate.ts`), each orbit class's crowding (`density.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/core/geomag`      | The World Magnetic Model 2025 (`wmm.ts`, coefficients in `generated/wmm2025.ts`): the magnetic declination that turns a phone compass's north into true north (ADR-0017). Checked against NOAA's test values in `tests/accuracy/geomag.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/core/orientation` | Where a phone points from its sensors' α, β, γ and the screen's rotation (`device.ts`, W3C DeviceOrientation conventions); iOS's compass heading made into an absolute α                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/core/place`       | Places and civil time: `Place` (latitude, longitude, height, IANA zone, how it was chosen) and typed coordinates (`place.ts`), zone offsets and the start of a local day from the runtime's time-zone data, midnight DST gaps included (`zone.ts`), the offline city list and its search (`cities.ts`, `fold.ts`), each zone's largest city as a first guess (`generated/zonePlaces.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/ephemeris`        | `EphemerisProvider` interface, providers (tiers P, B, M, K; P is `providers/de440.ts`, DE440's own Chebyshev records, `providers/jplMoons.ts`, fits to JPL's satellite ephemerides in chunks of the same layout, float32, ADR-0018, and `providers/jplSmallBodies.ts`, fits to JPL Horizons' asteroids and comets, float64, ADR-0019), composite router (memoised per instant; `invalidate()` when a provider's coverage changes), frames                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/events`           | Almanac events from astronomy-engine with our ΔT, refined where its conventions differ from the almanacs' (Moon phases on apparent longitudes): rise, set, transit, twilight (`sky.ts`), phases and lunar apsides (`moon.ts`), seasons and Earth's apsides (`seasons.ts`), oppositions, conjunctions, elongations, approaches (`planets.ts`), solar and lunar eclipses with local circumstances (`eclipses.ts`). Tested against DE440, USNO and NASA (`tests/accuracy/events.test.ts`). `today.ts` builds the Today tab's report from them (the local day, tonight's planet visibility, the month's events, the next eclipses), run in `eventsWorker.ts`                                                                                                                                                                                                                |
| `src/catalog`          | `data/*.json` bodies with sources, zod `schema.ts`, `createEphemeris(catalog)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/sim`              | `clock`, `world` (float64 state of every body), `camera`, `scale` (readable scale), `shadows` (which bodies shadow which, light-time corrected), `orbits` (path sampling, in a worker), `comets` (comae and tails as packets of light: Finson–Probstein dust, the ion tail, brightness from the magnitude law), `sky` (the view from the ground), `apparent` (the sky view's apparent places), `moonlight` (the Moon's light on a body: phase law and colour) and `airglowSpec` (the catalogue's airglow lines as shells), `constellations` (figures as great-circle pieces on the stars) and `altAzGrid` (the grid and compass points), `viewState` (the view as a link: what a URL, a saved view and a moment hold, read leniently and written in a fixed order), `moments` (the curated moments, from `catalog/data/moments.json`), `store` (zustand)                |
| `src/render`           | `engine` (renderer bootstrap, device loss), `dynamicResolution` (fewer pixels while frames are slow), `postprocess` + `hdr` (HDR and exposure), `scene` (one frame), body layers, `rings`, `atmosphere`, `airglowOptics` (the airglow in the sky shader), `moonlight` (when the Moon's light can show), `eclipseOptics` (shadows in the shaders), `orbits`, `belts` (minor-planet belts moved on the GPU), `splats` (physical Gaussian blobs of light) and `comets`, `tslMath` (shader functions independent of the platform's), `skyOptics` (refraction and aberration in the shaders), `stars`, `labels`, `skyLines` and `skyText` (the sky view's figures and grid, names and compass points), `textures`                                                                                                                                                            |
| `src/app`              | `OrreryApp` (frame loop, recovery), `input` (pointer, keys), `telemetry` (DOM writes), `place` (the place kept in localStorage, never replaced by a link's; the city list fetched on first use), `urlSync` (the address bar follows the view), `savedViews` (views kept on this device), `pointing` (the sky view follows the phone's sensors, from true north; ADR-0017), `pwa` (the service worker's registration and news), `precision` (DE440's chunks, the moons' and the small bodies', fetched as the clock needs them; Mars's moons' only while the focus is in Mars's system), `today` (asks the events worker for a Today report when the place, the local day or the hour changes)                                                                                                                                                                           |
| `src/ui`               | React UI; never re-renders per frame. The right-hand panel has three tabs: the focused body (`InfoPanel.tsx`), Today (`TodayPanel.tsx`, worded by `todayText.ts`) and the astrological chart (`ChartPanel.tsx`, from `sim/chart.ts` and `core/astrology`, ADR-0015); `ReadingPanel.tsx`, loaded lazily from the Chart tab, reads a birth chart (`sim/reading.ts`); `ViewsPanel.tsx` shares the view, keeps saved views and opens moments; `PwaNotice.tsx` says when the app works offline or a new version is ready; `Toolbar.tsx` holds the toolbar, which on a phone (`useMediaQuery.ts`, 760 px wide or less) keeps search, views and the camera modes and puts the rest behind More; dialogs keep the focus while open and give it back (`useModalFocus.ts`), and a sentence in the view describes the scene for screen readers (`SceneDescription` in `Shell.tsx`) |
| `pipeline/`            | Python (uv): fetches raw data, writes tables, fixtures and static data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `tests/accuracy`       | Accuracy tests against fixtures, with `tolerances.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tests/e2e`            | Playwright: precision, placement, controls, the place and the Today panel, links, saved views and moments, device loss, rings, sky, eclipse shadows, belt dots and comets' light against their twins, exposure, glare, DE440 in the app (`ephemeris.spec.ts`), WebGPU                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## One frame

`OrreryApp` runs the loop (`renderer.setAnimationLoop`); React is not involved.

1. **Clock** advances the simulation `Instant` by wall time × rate (`sim/clock.ts`).
2. **World** asks the composite ephemeris for every body's state at that instant: float64
   positions and velocities, km and km/s, ICRF axes, relative to the solar-system barycentre
   (`sim/world.ts`): DE440 where its chunk for that decade is held, which
   `app/precision.ts` fetches as the clock needs it. Rotation matrices come from the IAU
   models in the catalogue.
3. **Scale** computes each body's radius magnification and each satellite system's offset
   magnification for the current camera distance (`sim/scale.ts`, ADR-0008), and the
   displayed positions `displayPos`.
4. **Camera** turns its mode (orbit, track, lock), view angles and any flight in progress
   into a float64 pose: position, forward, up, field of view (`sim/camera.ts`). In the sky
   view `sim/sky.ts` gives the pose instead: the eye 1.7 m above the drawn ellipsoid at the
   place, turned with Earth, looking along an azimuth and altitude in the local horizon
   frame; arriving and leaving are paths in Earth's frame, logarithmic in altitude, with
   the turn from ground to sky slerped (`core/math/quat.ts`). The sky view forces true
   scale, so what is drawn is where things are.
   Then, in the sky view, **apparent places** (`sim/apparent.ts`): every body but the
   ground is moved in `displayPos` to where the eye sees it (back along its motion by the
   light time, tilted by the eye's own motion, lifted by the air at the eye, whose density
   falls off with height), so labels, points, picking, the glare and the readouts follow.
   The places before refraction are kept (`airless`) for the shaders; the stars get the
   same on the GPU (`render/skyOptics.ts`).
5. **Scene** (`render/scene.ts`) first works out which bodies' shadows fall on which
   (`sim/shadows.ts`) and takes the frame's exposure (it decides how faint the point
   sources are drawn), then places everything relative to the camera, in
   float64, rounding to float32 once: point sprites, ray-traced bodies, orbit lines,
   labels. The near plane follows the nearest displayed surface; then it draws into the
   HDR scene pass, meters it every fourth frame, adds the Sun's glare and tone-maps it
   (ADR-0010).
6. **Telemetry** writes HUD and clock values straight into DOM nodes marked `data-tm`,
   throttled; React components only subscribe to slow-changing store state.

The Today tab's report (`events/today.ts`, about 0.2 s of searches) is built in a second
worker (`events/eventsWorker.ts`), asked by `app/today.ts` only when the place, the local
day or the simulated hour changes; replies to superseded requests are dropped. It has no
main-thread fallback: that would pull the eclipse searches and the constellation
boundaries into the main bundle (48 kB).

Orbit paths are sampled in a Web Worker (`sim/orbitWorker.ts`) from the full ephemeris
without DE440's chunks (the B tier: arcseconds, invisible along a path, and the renderer
ends each path at the body itself) and resampled only when time runs past the sampled span (half a sample spacing ahead, a tenth
of a period back along the trail); the frame loop only transforms them.

## Precision (ADR-0002)

The claim: no jitter or z-fighting from 1 m above a surface to 100 AU out. How:

- **Floating origin.** The camera sits at the render origin. Every object's position is
  `(world − camera)` computed in float64 and rounded once (`render/frame.ts`). Nothing that
  reaches the GPU carries a world coordinate.
- **Ray-traced bodies.** Planets, moons and the Sun are exact ellipsoids, intersected per
  pixel inside a 12-triangle proxy box (`render/bodyMaterial.ts`). The one
  cancellation-prone quantity, c = |o|² − 1 in unit-sphere space, is computed on the CPU in
  float64; the shader uses the stable root t = c / (−b + √(b² − a·c)). The hit distance has
  float32 _relative_ precision even 1 m above the ground, and the depth written is exact.
  This replaced the cube-sphere tile quadtree in the original ADR (see its notes).
- **Bounded rasterizer inputs.** Proxy boxes farther than 10⁷ km are drawn scaled towards
  the camera along the line of sight (projection unchanged; the shader writes the true
  depth). Sprites divide by w themselves and emit w = 1, so no triangle is interpolated with
  w ≈ 10¹² (stars sit at 10¹² km). Software and low-precision GPUs tear such triangles.
- **Depth.** Reversed-Z with a float depth buffer on WebGPU, and on WebGL2 with
  `EXT_clip_control`; otherwise a logarithmic depth buffer (`?depth=log` forces it). Far
  plane 10¹⁵ km; near plane half the distance to the nearest displayed surface, at least 1 mm.

**One exception: the belts' dots** (ADR-0012). The 150,000 minor planets are moved on the
GPU, from orbital elements uploaded once, by a vertex shader that solves Kepler's equation
in float32. The heliocentric position this forms is added to the Sun's camera-relative
position, which is float64 rounded once. Float32 puts a dot within 2,000 km of the float64
twin (`core/belts/propagate.ts`) at 2026 for the main belt, and within 17,000 km anywhere in
1900–2100. The two-body method's own error is 10⁶–10⁷ km. Dots stay steady to a pixel until
the camera is within about 30,000 km of one. The shader computes its sines and cosines by
polynomial (`render/tslMath.ts`). The platform's own can be off by 2 × 10⁻⁴, which is
10⁵ km at the main belt. A unit test simulates the shader's float32 arithmetic step by step
over 1900–2100. An end-to-end test finds every isolated dot within 0.05 px of its
projection.

Proof, in `tests/e2e/precision.spec.ts` (both depth modes) and `webgpu.spec.ts`: standing
1 m above Earth with time running (Earth moves 30 km/s) the horizon moves less than 0.1 px
between frames (measured: under 0.002 px); the same 1 m above Eris, 96 AU out; and at 100 AU
fewer than 0.05 % of pixels change between frames. `placement.spec.ts` checks that planets
are drawn within 0.75 px of the float64 projection of their ephemeris positions (measured:
under 0.1 px).

## Time (ADR-0006)

An `Instant` holds a two-part Julian date in TT. UTC is for input and display only (POSIX
leap-second convention; the 1960s "rubber second" offsets are modelled); TDB feeds the
ephemerides. ΔT = TT − UT1 comes from IERS tables over 1962–now and Espenak–Meeus
polynomials outside, with astronomy-engine told to use ours. All of it is checked against
ERFA (`tests/accuracy`).

## Ephemerides (ADR-0003)

Every source of positions implements `EphemerisProvider` (`ephemeris/types.ts`). The
composite router (`ephemeris/composite.ts`) chains each body to the barycentre through its
parents and derives planet centres from system barycentres minus the satellites' μ-weighted
reflex. Precision providers come first wherever they cover the instant
(`createEphemeris(catalog, { precision: [de440] })`); elsewhere each body's own tier
answers, and `sourceOf(body, tdb)` says which did (the information panel shows it).

| Tier | Provider                                  | Bodies                                                                                                  | Accuracy (1900–2100)                                         |
| ---- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| P    | JPL DE440, its own Chebyshev records      | Sun, Mercury, Venus, Earth, Moon, the Mars to Pluto system barycentres, 1890–2101 where a chunk is held | 1.2 × 10⁻⁶ km vs jplephem; 3.5 m Moon vs Horizons (DE441)    |
| P    | JPL satellite ephemerides, Chebyshev fits | the catalogue's 21 moons of Mars to Pluto, 1890–2101 where a chunk is held (Uranus's 1900–2100)         | 0.83 km per axis vs JPL                                      |
| P    | JPL Horizons, Chebyshev fits              | the catalogue's asteroids, comets and dwarf planets, 1890–2101 where a chunk is held (Bennu from 1900)  | 0.42 km vs Horizons                                          |
| B    | astronomy-engine 2.1.19                   | Sun, planets, Moon, Pluto system, Galilean moons                                                        | ≤ 21.5″ planets, 15 km Moon (geocentric), ≤ 670 km Galileans |
| M    | TASS 1.7, GUST86, Mars satellites (ports) | Saturn I–VIII, Uranus I–V, Phobos, Deimos                                                               | bit-close to the original C (1 mm)                           |
| —    | synchronous (IAU rotation + phase)        | Charon, Triton                                                                                          | Triton ≤ 949 km vs nep098, Charon ≤ 150 km vs plu060         |
| K    | universal-variable Kepler                 | asteroids, comets, interstellar objects, Eris/Haumea/Makemake (about the SSB)                           | 49″ main belt within a year of epoch; degrades with time     |

Measured errors and the reason for every bound: `tests/accuracy/tolerances.ts`.

## Catalogue (ADR-0007)

Bodies are data: `src/catalog/data/*.json`, validated by `schema.ts` at start-up and in
tests. Each physical number carries a `source` (keys in `sources.json`); values not
checked against a primary source carry `"provisional": true`. Two-body elements for small
bodies are generated by the pipeline into `data/generated/elements.json` (Horizons or MPC
via Stellarium, with epoch and provenance).

## Rendering

- **Engine** (`render/engine.ts`): three.js r187 `WebGPURenderer`, which falls back to its
  WebGL2 backend (`?gl=1` forces it). If the GPU device or context is lost the app rebuilds
  the engine and scene on a new canvas: on WebGPU again if it ran for more than 10 s,
  otherwise on WebGL2. After more than three losses within a minute it stops and says so.
- **Resolution** (`render/dynamicResolution.ts`): the engine draws at the device pixel
  ratio (at most 2) times a scale, which by default follows the frame rate. The median
  interval over each second of frames steps it down a level (1, 0.8, 0.64 and 0.5 of the
  pixels each way) below 25 frames/s, and back up above 50; the first two seconds after a
  start or a tab's return are not judged (shaders compile). A step changes the cost less
  than the gap between the thresholds, so it settles instead of hunting. `?res=0.5` fixes
  the scale; tests draw at full resolution (`debug=1` implies `res=1`). Labels and the
  interface are drawn by the page and do not change with it.
- **Body points** (`bodyPoints.ts`): every body is also a point-spread sprite whose
  brightness follows its apparent magnitude from the camera; it fades out once the disk is
  a few pixels wide. In explore mode a floor keeps every body findable.
- **Bodies** (`bodies.ts`, `bodyMaterial.ts`): ray-traced ellipsoids with textures and
  Lambert shading in I/F, times the sunlight at the body's distance; the Sun is emissive
  at its real luminance with quadratic limb darkening. A texture's mean brightness (each
  file's, from the manifest) is scaled to the Lambert albedo 3p/2 of the catalogue's
  geometric albedo p, the model the point photometry uses (`sim/photometry.ts`), so disk
  and point agree;
  Earth's surface map is used as it is, its clouds and air adding the rest. Direct
  sunlight is dimmed where the ray to the Sun crosses rings (e^(−τ/μ₀)), air
  (`sunTransmittance`) or the cloud deck (its shadow). Water adds a Cook–Torrance sun
  glint (`core/optics/ocean.ts`); the night side adds city lights. Texture lookups share
  `equirect.ts` (seam-free mip selection); the Sun's direction and size come from
  `sunlight.ts`, from true positions whatever the display scale. Other bodies' shadows
  scale it by the part of the Sun they leave (below). A moon's night side is also lit by
  its planet (`sim/planetshine.ts`): the planet's apparent magnitude seen from the moon,
  from its catalogue law (Earth's: Mallama & Hilton 2018), against the Sun's there, gives
  the planetshine's share of sunlight, added as a Lambert term from the planet's
  direction (earthshine).
- **Refraction in the shaders** (`skyOptics.ts`; twin `core/optics/skyOptics.ts`): in the
  sky view a body's proxy box sits where it appears, and its shader un-refracts each view
  ray (two Newton steps on Saemundsson's formula) before meeting the body where it is, so
  the air flattens a low Sun or Moon as it does (the Sun by 16 % as its lower edge touches
  the horizon); rings likewise; not the ground, whose bending the app does not model. The
  stars are aberrated and refracted in the vertex stage. The arcsine, sine and cosine are polynomials (`tslMath.ts`): the
  GPU's own are too coarse near the horizon, where refraction changes fastest. The float32
  twin keeps to 0.025″ of the float64 original (`core/frames/apparent.ts`).
- **Atmospheres** (`atmosphere.ts`, `atmosphereMaterial.ts`, `atmosphereOptics.ts`; twin
  `core/optics/atmosphere.ts`; ADR-0009): a ray-traced shell per body with a catalogue
  atmosphere, drawn in two transparent passes after the opaque bodies: the first
  multiplies what is behind (ground or stars) by the transmittance along the view ray,
  the second adds the light scattered towards the camera. Single scattering by two
  exponential species, 20 steps per ray, the path to the Sun in closed form; an ozone layer
  that absorbs; and the light of every later order from the body's sky table (Hillaire's
  multiple-scattering source and the ozone air mass, `public/data/sky-<id>.bin`), read once
  per step. Until the table loads (`SceneRenderer.loadSkyTables`, shared by the layers
  through `Airs`) the air scatters once. One integration also returns the values at the
  cloud deck and at the limb's tangent point: the clouds are composited exactly between
  the air in front of them and the air behind, and a limb pixel mixes its ground and sky
  parts by the ground's analytic coverage.
- **The night sky's own light** (`moonlight.ts`, `airglowOptics.ts`; logic in
  `sim/moonlight.ts` and `sim/airglowSpec.ts`; twins `core/optics/atmosphere.ts` and
  `core/optics/airglow.ts`; ADR-0009). The Moon lights the air, the ground, the clouds
  and the sea as the Sun does: the same scattering, from the Moon's direction (taken
  from each shaded point: the Moon is near enough for a degree of parallax), times its
  light relative to the Sun's per channel, from its phase law and colour index. Once a
  frame `MoonlightPlan` turns that branch off where it could not change a pixel by
  a third of an 8-bit level at the frame's exposure (by day), so a day sky costs nothing
  more. The airglow is light the upper air gives off itself: two thin
  shells above the scattering air (the mesopause's green oxygen and sodium lines and
  continuum, 85–100 km; the red oxygen lines, 200–300 km), crossed analytically per
  pixel. Their light in front of the air is added as it is; their light beyond it is
  dimmed by the air's transmittance and hidden by the ground and the clouds.
- **The night sky's diffuse light** (`diffuseSky.ts`; twins `core/optics/zodiacal.ts` and
  `core/optics/milkyWay.ts`): the zodiacal light (Leinert et al. 1998's Table 17 by
  helioecliptic longitude and latitude, near Earth's orbit only) and the Milky Way's light
  (`public/data/milky-way.bin`, below: the stars too faint to be drawn one by one,
  calibrated to Pioneer 10). A box around the camera at the stars' distance, drawn first
  among the transparent layers; each fragment takes its ray from the screen and the inverse
  projection, un-refracted in the sky view, where the air dims it as it dims the stars. Its
  light goes through `expose()` but stays out of the meter (`overlayBlending(m, 'keep')`):
  in space it covers the frame. The box is not drawn where its brightest light could not
  show at the frame's exposure. The map's textures (log₁₀ brightness, R32F; colour, RGBA)
  are made at full size at start and filled when the file arrives, sampled bilinearly in
  the shader (wrapping in longitude).
- **Eclipse shadows** (`eclipseOptics.ts`; which and where in `sim/shadows.ts`; twin
  `tabulatedEllipsoidFraction` in `core/optics/shadow.ts`; ADR-0011). Once per frame the
  CPU finds, for every body, the bodies whose penumbral cone reaches it (at most four, the
  largest-looking first), placed where they were when the light now arriving passed them
  (light time: 38 km for the Moon's shadow on Earth). Each shader (surface, air, clouds)
  reduces every occulter to two disks, the Sun's (stretched across an oblate occulter's
  limb) and the occulter's, and reads the visible fraction of the limb-darkened Sun from a
  257 × 129 half-float table of two ratios, built from the exact formula when the first
  material needs it (23 ms in Node) and within 4.4·10⁻⁴ of it everywhere. Shadows use
  true positions and sizes in either display scale. A body drawn as a point is dimmed by
  the light at its centre.
- **The copper Moon** (`bentLight` in `eclipseOptics.ts`; twin `ShadowPlan.refractedAt`;
  `core/optics/umbra.ts`; ADR-0020). Earth occults with its ellipsoid plus 80 km of air
  (`ShadowPlan.occulterRadiiKm`); the sunlight its air bends into the umbra is added per
  channel. Rays grazing the limb are traced once, when a body first enters Earth's shadow
  (about 0.03 s), and each such receiver gets a 512-sample table of the light against its
  depth in the shadow, x = d − b, for its distance and the Sun's size (about 0.05 s; built
  on demand, rebuilt when the distance changes by 0.1 %). The shader reduces Earth to two
  disks as for the direct light and reads the table, a half-float RGBA strip holding the
  light to the power ⅔. A body drawn as a point adds the bent light to its magnitude and
  takes its colour.
- **HDR and exposure** (`hdr.ts`, `postprocess.ts`; logic in `sim/exposure.ts`;
  ADR-0010):
  - **Units.** Physical shaders write luminance relative to a white surface in full
    sunlight at 1 au, times the frame's exposure (`expose()`). Bodies are lit by the
    sunlight at their own distance, (1 au / r)². The Sun's disk is about 46,000 in these
    units.
  - **Scene pass.** Half float, 4× MSAA. Its alpha channel marks physical pixels for the
    meter. Overlays (orbit lines, markers) write display values and clear that mask
    (`overlayBlending`, `overlayAlpha`): they write a large negative alpha, so their
    antialiased fringes read as non-physical too. three.js clamps a node material's output
    at zero, so `overlayBlending` sets that alpha as the material's output node.
  - **Output pass.** Adds the Sun's glare, then ACES, sRGB and a fixed ±1-level dither;
    it writes alpha 1, which the WebGL 2 canvas needs because it is always transparent.
  - **The Sun's glare** (`glare.ts`, logic in `sim/glare.ts`): a Moffat profile about the
    Sun's disk whose compressed energy follows the Sun's brightness at the frame's
    exposure, so a distant Sun swells smoothly from a star into a glare. It is added after
    metering, so it never moves the exposure, and dimmed by what hides the Sun: the
    visible fraction of the limb-darkened disk behind every ellipsoid and the
    transmittance of the air over the part seen (`core/optics/eclipse.ts`).
  - **Meter.** A 128 × 64 block meter, read back asynchronously, keys the exposure on the
    largest lit object in view. It ignores scatters of small disks and small Suns, weighs
    bodies magnified by readable scale by 1/S² (their real share of the light), and rests
    at the dark-sky exposure where stars are physical. From the ground, where the air
    joins everything into one object, bodies' disks are metered apart in a channel of
    their own (`MeterDisk`, weight `'apart'`), weighing in by their coverage as an object
    does.
  - **Point sources.** They dim linearly as the exposure drops below the dark-sky value,
    so daylight and sunlit planets hide the stars.
- **Rings** (`rings.ts`, `ringMaterial.ts`, `ringOptics.ts`): each fragment of a flat proxy
  box intersects its view ray with the planet's equatorial plane in kilometres (camera
  offset from float64, rounded once), samples the radial strip at that radius and writes
  the hit's true depth. Shading follows the twin in `core/optics/rings.ts`: opacity
  1 − e^(−τ/μ), single-scattering reflection (lit face) or diffuse transmission (unlit
  face), a two-lobe phase function, and the planet's shadow from a ray to the Sun against
  its ellipsoid. Output is premultiplied, so the background behind the rings is attenuated
  in HDR. The strip's radii come from the texture manifest (`radiiKm`), fitted by the
  pipeline to published ring edges.
- **Orbits** (`orbits.ts` + `sim/orbits.ts`): paths sampled uniformly in the normal angle
  (constant turning per segment, so Hale–Bopp's perihelion is as smooth as Venus's whole
  orbit). Open and near-parabolic arcs are sampled in true anomaly with times from Kepler's
  second law. Near-radial paths are drawn as their perihelion hairpin, fading out by five
  perihelion distances, except for the focused body.
- **Belts** (`belts.ts`; twin `core/belts/propagate.ts`; ADR-0012): 150,000 minor planets
  from the MPC's MPCORB, each a sprite moved on the GPU by its two-body orbit. The vertex shader
  turns the time since the epoch, passed as a multiple of 4,096 days plus the rest, into a
  mean anomaly in [−π, π]. It then solves Kepler's equation from Mikkola's starter with
  two Newton steps, rotates the orbit into the ecliptic, and adds the Sun's camera-relative
  position.
  - Display values, tinted by orbit class and brightened a little for large bodies.
  - A crowded class dims as crowding^−0.8. The crowding is dots per square pixel from
    `core/belts/density.ts` and the pixel's size at the dot. This keeps the main belt a
    belt at 100 au while the sparse Kuiper belt keeps full-brightness dots.
  - Faded out as the camera's target comes nearer than 0.5 au, and gone by 0.05 au.
  - Fetched once a view would show them; `B` or the toolbar toggles them.
- **Comets** (`comets.ts`, `splats.ts`; model `sim/comets.ts`; ADR-0013): each comet with a
  magnitude law has a head and, while its head is brighter than magnitude 13 at 1 au, a dust
  tail and an ion tail.
  - The model computes packets of light in float64 on the CPU, as offsets from the nucleus:
    up to 1,464 of dust, 96 of ions and 5 for the coma. A dust packet is grains released on one
    date with one β, moved on their own two-body orbit (Finson–Probstein). Recomputed when
    time has moved 86 s, and once more when it stops.
  - Each packet is drawn as a Gaussian splat, its centre placed relative to the camera in
    float64 and rounded once, as invariant 1 asks. A splat's luminance peaks at J/(2σ²) and
    integrates to its flux; below 0.7 px it is drawn wider and dimmer, flux kept.
  - Physical light, exposed, but left out of the meter: metered, a comet's bright core would
    set the exposure and the stars and the tails would vanish.
- **Stars** (`stars.ts`): HYG v4.1 to V = 8, in two tiers, propagated by proper motion.
- **Labels** (`labels.ts`): DOM buttons placed greedily in priority order; also picking.
  In the sky view the scene passes a filter (`SkyLabelFilter`): only bodies above the
  horizon and bright enough for the field of view, and the ground (Earth) neither labelled
  nor hiding or crowding others.
- **Sky lines** (`skyLines.ts`): the constellation figures and the alt-az grid, sky view
  only. Each piece is a pair of directions. Like the stars they are pinned to the far plane
  and the vertex stage divides by w itself (SwiftShader tears primitives at w ~ 10¹²), so
  the hardware cannot clip them: each end also reads the other (`partner`), and a piece
  reaching more than 87° from the view direction keeps only its part in front. The figures
  are pieces of at most 1° along great circles between the stars as drawn (proper motion
  included), and each end passes through `skyOptics.apparentStar`, so a figure meets its
  stars wherever they appear; the grid lives in the horizon frame and is turned into the
  render frame each frame. Overlays (ADR-0010): display values, out of the meter. A node
  material compiled on a geometry without the attributes it reads draws nothing, so the
  layer starts with empty ones.
- **Zodiac** (`skyLines.ts` with `sim/zodiacBand.ts`; ADR-0015): the ecliptic, the band
  ±8° and the tropical signs' bounds, pieces in the true ecliptic of date turned to the
  render frame by `eclipticOfDate` (recomputed once a simulated day), drawn like the
  figures (aberrated and refracted); the signs' names are sky text (`zodiac-name`), placed
  before the constellations' names.
- **Sky text** (`skyText.ts`): the constellations' names (at their label points, aberrated
  and refracted as the stars, while above the horizon) and the compass points (standing on
  the horizon), DOM placed greedily after the bodies' labels, avoiding them and the
  panels, and only when whole on screen.

## State and UI (ADR-0005)

`sim/store.ts` is a zustand vanilla store with slow-changing state: focus, camera mode,
scale mode, panels, settings, clock rate. Components subscribe with selectors. Per-frame
values (clock digits, HUD) are written to the DOM by `app/telemetry.ts`, never through
React state.

## Offline (service worker)

`vite-plugin-pwa` writes the web manifest and a Workbox service worker at build time
(`vite.config.ts`). At install the worker keeps the code and its fonts, `public/data/*`,
the texture manifest, every body's first map (1024 px wide or less) and the rings' strip,
about 10.5 MB; the manifest's PNG icons are left out (installing happens online). It takes
the page over as soon as it is active (`clientsClaim`), so larger maps are kept as they
are first used, from the first visit on: cache first, in a cache named after a hash of
every file in `public/textures/` (`orrery-maps-…`). Map file names never change, so a
changed map gets a new cache rather than a stale hit, and `app/pwa.ts` deletes the caches
of earlier builds. A navigation is answered with the kept `index.html`, so a link opens
offline too. A new version installs in the background and waits (an open app looks for one
hourly): `app/pwa.ts` puts the news in the store and `ui/PwaNotice.tsx` offers the reload,
which comes back to the same view (the address bar holds it). Offline, a map that was
never kept fails to load: the texture store leaves that file alone for a minute
(`RETRY_FAILED_MS`) and tries the next smaller one better than the one in use.

DE440's manifest and the chunk for the build's decade (with its neighbour when the build is
within 2 % of an edge) are kept at install; other decades are kept as they are first used,
in a cache named after the manifest (`orrery-de440-…`). Offline, a decade never kept is
astronomy-engine's, as the information panel says, without a warning.

## Data pipeline

`pipeline/` (Python 3.12+, uv, mypy --strict, ruff, pytest) produces every static file:

| Command                    | Output                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/fetch-assets`     | raw inputs in `.cache/raw/` (gitignored), primary sources first, then mirrors pinned by commit; provenance and SHA-256 in `.cache/raw/fetch-log.json` |
| `orrery-pipeline tables`   | `src/**/generated/`: nutation series, leap seconds, ΔT, moon-theory coefficients, small-body elements                                                 |
| `orrery-pipeline fixtures` | `tests/fixtures/`: ERFA, DE440, Horizons, USNO, eclipse and C-reference fixtures                                                                      |
| `orrery-pipeline data`     | `public/data/`: star catalogue and names, constellation figures, minor-planet belts, cities (and `src/core/place/generated/`), sky tables             |
| `orrery-pipeline textures` | `public/textures/`: resized textures and `manifest.json` (source, licence)                                                                            |
| `orrery-pipeline de`       | `public/data/de440/`: DE440's records in ten-year chunks and `manifest.json` (below)                                                                  |

From the same raw inputs the outputs are byte-for-byte reproducible, on any day: a rebuilt
text file keeps the date it says it was generated unless its content changed
(`pipeline/src/orrery_pipeline/stable.py`). `scripts/fetch-assets --force --regenerate`
refetches everything and lists what changed; `.github/workflows/refresh-data.yml` does so
on the 3rd of each month and, when something changed, runs the checks and opens a pull
request with the diff.

### City list format (`public/data/cities.json`)

One JSON object, one city per line so that a data update reads as a diff: `meta` (source,
licence, field order), `zones` (IANA names; rows hold an index), `regions` (US state codes)
and `cities`, rows of `[name, country, region, latDeg, lonDeg, population, zone,
otherNames]` grouped by country (which compresses 15 % better than by size; search ranks by
population itself). 1.9 MB, 645 kB gzipped: the app reads it only when someone searches,
and the service worker keeps it at install for offline use. The encoder
is `pipeline/src/orrery_pipeline/data/cities.py`; `tests/unit/cities.test.ts` reads the
shipped file.

### Star catalogue format (`public/data/stars-{0,1}.bin`)

Little-endian, struct of arrays; tier 0 is V ≤ 6.5 (loaded first), tier 1 is 6.5 < V ≤ 8.

| Offset | Type    | Field                                                     |
| ------ | ------- | --------------------------------------------------------- |
| 0      | 4 bytes | magic `ORST`                                              |
| 4      | u16     | version = 1                                               |
| 6      | u16     | reserved                                                  |
| 8      | u32     | count N                                                   |
| 12     | f32     | epoch (Julian year, 2000.0); positions ICRS at that epoch |
| 16     | f32[N]  | right ascension, rad                                      |
|        | f32[N]  | declination, rad                                          |
|        | i16[N]  | μα* = μα cos δ, mas/yr                                    |
|        | i16[N]  | μδ, mas/yr                                                |
|        | u8[N]   | V, encoded (V + 1.5) × 20                                 |
|        | i8[N]   | B − V, encoded × 50                                       |
|        | u32[N]  | HYG id                                                    |

`star-names.json` maps proper names to `(tier, index)`. The encoder is
`pipeline/src/orrery_pipeline/data/stars.py`; the decoder `src/render/stars.ts`; both are
tested against the shipped files.

### Constellation format (`public/data/constellations.json`)

`{version: 1, source, stars: "stars-0.bin", notice, constellations}`, 12 kB. Each of the 88
entries holds `id` (IAU abbreviation), `name`, `rank` (1–3, the order names are placed),
`labels` (label points, `[raDeg, decDeg]` J2000; Serpens has two) and `lines`, polylines of
indices into tier 0 of the star catalogue, which the file names. Indices, not positions:
the figures move with the stars, proper motion included, and meet them exactly. `notice`
is d3-celestial's licence in full. The pipeline snaps each of d3-celestial's vertices to
the brightest naked-eye star within 1′ and fails on a vertex with none
(`pipeline/src/orrery_pipeline/data/constellations.py`); the parser,
`src/sim/constellations.ts`, refuses a file for another star tier or with an index out of
range.

### Sky table format (`public/data/sky-<id>.bin`)

One per catalogue atmosphere, built from its catalogue values by
`pipeline/src/orrery_pipeline/data/sky.py` (method in its docstring, ADR-0009), read by
`src/core/optics/skyTable.ts`. Little-endian:

| Offset  | Type       | Field                                                                    |
| ------- | ---------- | ------------------------------------------------------------------------ |
| 0       | 4 bytes    | magic `ORSK`                                                             |
| 4       | u16        | version = 1                                                              |
| 6       | u16        | number of parameters P (19)                                              |
| 8       | u32        | width W (samples of the Sun's cosine zenith angle μ), 256                |
| 12      | u32        | height H (samples of the height h), 64                                   |
| 16      | f64[P]     | the values it was built from, in `SKY_TABLE_PARAMETERS` order            |
| 16 + 8P | f32[4·W·H] | RGBA per sample, row by row from h = 0: Ψ_ms per channel, ozone air mass |

Sample (i, j) lies at u = i/(W − 1), v = j/(H − 1), with u = (1 + sign μ·√|μ|)/2 and
v = √(h/top). Ψ_ms is radiance per unit solar irradiance (sr⁻¹); the ozone air mass is the
ozone column towards the Sun over the vertical column (below the horizon, the grazing
value). The app uses a table only if its parameters equal the catalogue's
(`expectedSkyTableParameters`), and `tests/accuracy/sky.test.ts` fails if they do not.

### Milky Way format (`public/data/milky-way.bin`)

Built by `pipeline/src/orrery_pipeline/data/milkyway.py` (method in its docstring), read by
`src/core/optics/milkyWay.ts`. The whole file is gzip-compressed (the app inflates it with
`DecompressionStream`); inside, little-endian:

| Offset   | Type      | Field                                                      |
| -------- | --------- | ---------------------------------------------------------- |
| 0        | 4 bytes   | magic `ORMW`                                               |
| 4        | u16       | version = 1                                                |
| 6        | u16       | reserved = 0                                               |
| 8        | u32 × 2   | brightness map width W (1024), height H (512)              |
| 16       | f32 × 2   | log₁₀ S10☉ of code 0, log₁₀ step per code                  |
| 24       | u32 × 2   | colour map width Wc (256), height Hc (128)                 |
| 32       | f32 × 2   | B − V of code 0, B − V step per code (0.01)                |
| 40       | u8[W·H]   | brightness codes, rows from b = +90°, each row from l = 0° |
| 40 + W·H | u8[Wc·Hc] | colour codes, the same layout                              |

Pixel centres lie at l = (i + ½)·360°/W, b = 90° − (j + ½)·180°/H. Each code is stored as
its difference from the one before it in its row (mod 256), which gzip compresses well.
The brightness is V-band S10☉ (stars of V = 10 per square degree, solar type).

### Belt format (`public/data/belts-{0,1}.bin`)

Little-endian, struct of arrays laid out as the vertex attributes (the app uploads views of
the file without copying). Tier 0 holds the 30,000 brightest well-determined orbits by
absolute magnitude H; tier 1 holds the next 120,000. Elements are the MPC's osculating
elements at its standard epoch, heliocentric, ecliptic and equinox of J2000. MPCORB's
header travels beside them (`public/data/belts-mpcorb.txt`), as the MPC asks.

| Offset | Type    | Field                                                                          |
| ------ | ------- | ------------------------------------------------------------------------------ |
| 0      | 4 bytes | magic `ORBL`                                                                   |
| 4      | u16     | version = 1                                                                    |
| 6      | u16     | reserved                                                                       |
| 8      | u32     | count N                                                                        |
| 12     | u32     | reserved                                                                       |
| 16     | f64     | epoch of osculation, Julian date (TT)                                          |
| 24     | f32[N]  | semi-major axis a, au                                                          |
|        | u16[4N] | per orbit: e·65535, i/π·65535, Ω and ω in steps of 2π/65536 (20″)              |
|        | u16[2N] | per orbit: M at the epoch in steps of 2π/65536, then `(H + 2)·8 << 8 \| class` |

Classes, in code order: main belt, near-Earth, Hilda, Jupiter Trojan, Centaur,
trans-Neptunian, other (definitions in `pipeline/src/orrery_pipeline/data/belts.py`). The
attributes are read as unsigned normalised integers, so the shader sees unit floats. The
encoder is `belts.py` and the decoder `src/core/belts/format.ts`; both are tested against
the shipped files and against a reference of six numbered bodies
(`tests/fixtures/belts/reference.json`).

### DE440 chunk format (`public/data/de440/de440-NN.bin`)

Little-endian. Chunk NN covers days [3680·NN, 3680·(NN+1)) from DE440's start, JD
2396752.5 (1849-12-26); the manifest lists each file's span, size and SHA-256, and the
source's SHA-256. ADR-0003 explains the choices.

| Offset | Type       | Field                                                                             |
| ------ | ---------- | --------------------------------------------------------------------------------- |
| 0      | 4 bytes    | magic `ORDE`                                                                      |
| 4      | u16        | version = 1                                                                       |
| 6      | u16        | segment count S                                                                   |
| 8      | u32        | chunk index NN                                                                    |
| 12     | u32        | reserved                                                                          |
| 16     | f64        | start, Julian date (TDB)                                                          |
| 24     | f64        | span, days (3680)                                                                 |
| 32     | f64        | EMRAT, the Earth–Moon mass ratio                                                  |
| 40     | 24 bytes·S | per segment: NAIF target i32, centre i32, n u32, records u32, length f64 (days)   |
|        | f64[]      | per segment in order: coefficients by record, then axis (x, y, z), then order (n) |

The encoder is `pipeline/src/orrery_pipeline/de/chunks.py`, the decoder
`parseDe440Chunk` in `src/ephemeris/providers/de440.ts`; both are tested against the
shipped files, and the evaluator against jplephem at chunk and record edges
(`tests/fixtures/de440/exact.json`).

The moons' chunks (`public/data/moons/moons-NN.bin`, ADR-0018) have the same layout with
magic `ORMN`, the header's last f64 the fit's tolerance (1 km) and float32 coefficients;
each block is a moon from its planet's centre (NAIF 599, 699, 799, 899, 999), with its own
interval and series length. Chunk NN covers the same 3680 days as DE440's. Phobos and
Deimos (from 499) are a set of their own in the same format,
`public/data/mars-moons/mars-moons-NN.bin`, which a third loader fetches only while the
focus is Mars, Phobos or Deimos: Phobos's short orbit makes them half the size of the
other set. The encoder is `pipeline/src/orrery_pipeline/de/moons.py` (fed by
`spk_slice.py`, which fetches only the needed parts of JPL's SPK files); the decoder is
`parseMoonChunk` (`src/ephemeris/providers/jplMoons.ts`), checked against JPL's positions
in `tests/fixtures/moons/jpl.json`.

The small bodies' chunks (`public/data/smallbodies/sb-NN.bin`, ADR-0019), magic `ORSB`,
keep the same header (its last f64 the tolerance, 1 km) and float64 coefficients, but a
body may have several blocks, each of 32 bytes: SPK-ID i32, centre i32 (10, the Sun), n
u32, records u32, record length f64 (days), segment start f64 (days from the chunk's
start); a body's segments tile the chunk, short records only where the body moves fast
(a small perihelion, a close pass). The encoder is
`pipeline/src/orrery_pipeline/de/smallbodies.py`, which samples JPL Horizons; the decoder
is `parseSmallBodyChunk` (`src/ephemeris/providers/jplSmallBodies.ts`), checked against
Horizons' positions at other instants in `tests/fixtures/smallbodies/horizons.json`.

## Tests

| Suite      | Command              | What it proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit       | `pnpm test`          | maths, clock, camera, sky view (frame and apparent places vs astronomy-engine, drag, paths, constellation figures on the shipped stars, the grid), refraction and its inverse, scale, orbit sampling, formatting, places and time zones, the Today report, view links, the curated moments (each claim against a fixture or the engine), star and belt formats, the optics twins (rings, sky, glint, eclipses, the shadow table, refraction in float32), the belt twin and the belt shader's float32 arithmetic                                                                                                                                                                                                                                                                             |
| Accuracy   | `pnpm test:accuracy` | time, frames and every ephemeris tier against ERFA, DE440, Horizons; eclipse shadows against NASA's catalogues (1901–2100); belt dots against Horizons and DE440; rises, sets, phases, seasons, eclipses and other events against USNO, DE440 and NASA; apparent places from the ground (refracted and airless) against Horizons                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Pipeline   | `uv run pytest`      | parsers, star and belt encoding, the HYG correction, fetch provenance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| End-to-end | `pnpm test:e2e`      | no jitter (1 m, 100 AU), placement, controls, the place and the Today panel, links (opened, kept by the address bar, shared without the user's position), saved views, moments, offline use (installable; a reload offline boots, finds a city, computes Today), the sky view (the eye's place, the Sun and Saturn vs astronomy-engine, the low Sun lifted and flattened by the air, the figures meeting the stars where astronomy-engine sees them, the grid, compass points and names, labels, controls), device loss, rings, sky, eclipse shadows and belt dots against their twins, exposure (Sun metering, stars by day and night, Neptune vs Earth, disk light vs magnitude, the Moon from the ground by night, at dusk and zoomed in, the mask under lines), the Sun's glare, WebGPU |

Fixtures are generated, never edited. Tolerances live in one file, each with its
justification and measured maximum; loosening one requires writing down why.

## How to…

**Add a moon or a planet-like body.** Add an entry to the right `src/catalog/data/*.json`
(copy a similar body): `id`, `name`, `kind`, `parent`, `shape`, `rotation`, `magnitude`,
`render`, `summary`, each number with a `source` key from `sources.json` (add the source if
new). Choose `ephemeris.kind`: `builtin` if a provider already computes it, `synchronous`
for a moon locked to its primary's rotation, or `kepler` with elements. Run `pnpm test`:
the schema test catches missing fields. If it needs a texture, add it to
`pipeline/src/orrery_pipeline/data/textures.py` and the manifest, run
`orrery-pipeline textures`, and credit it in CREDITS.md.

**Add a comet or asteroid.** Add the body to `comets.json` or `small-bodies.json` with
`"ephemeris": {"kind": "kepler"}`, add its source to the table in
`pipeline/src/orrery_pipeline/tables/small_bodies.py` (Horizons file or Stellarium/MPC
section), run `orrery-pipeline tables`, and add a Horizons comparison to the K-tier
accuracy tests if you have one.

**Refresh the belts.** `scripts/fetch-assets --force` fetches MPCORB; then run
`orrery-pipeline fixtures` and `orrery-pipeline data`. The tiers are rebuilt only when the
MPC's standard epoch has moved (about every 200 days; `--force` rebuilds them anyway, as a
change to the generator needs). The belts' accuracy bounds in
`tests/accuracy/tolerances.ts` are measured from the epoch: a new one shifts them, so
re-measure them (`ACCURACY_REPORT=1`) and write down the new values.

**Add a view parameter.** Add it to `ViewState`, `decodeView` (a bad value is dropped
with a note, the rest of the link still applies) and `encodeView` in `src/sim/viewState.ts`;
apply it in `OrreryApp`'s constructor and `applyView`, capture it in `captureView`, and cover
it in `src/sim/viewState.test.ts` and `tests/e2e/views.spec.ts`. Links already shared must
keep working. Switches that are not the view (`gl`, `depth`, `debug`) are read in
`src/main.tsx` and kept by the address bar as they are.

**Add a curated moment.** An entry in `src/catalog/data/moments.json`: id, title, when,
summary, the view as link parameters, a `place` label for a view from the ground (the nearest
city's name and detail, as the city list writes them) and a `source`. Every claim its summary
makes (a duration, a distance, "the closest since …") is checked in
`tests/unit/moments.test.ts` against a fixture or the engine; review the view in the app
before adding it.

**Add a panel or control.** A React component under `src/ui/`, subscribing to the store
with selectors; actions in `sim/store.ts`. Per-frame numbers go through `data-tm`
telemetry, not React state. A dialog takes its ref from `useModalFocus()` and heads itself
with a `div.info-head`, not a `<header>`, which outside a landmark reads as a second
banner. Add the new state to `tests/e2e/a11y.spec.ts` (axe). Text drawn over the scene must
keep 4.5:1; `tests/e2e/contrast.spec.ts` measures it from the pixels.

**Change an accuracy bound.** Only in `tests/accuracy/tolerances.ts`, with the measured
value and the reason next to the number.

## Debugging

- `?debug=1` (always on in `pnpm dev`) exposes the app as `window.__orrery`.
- `?gl=1` forces WebGL 2; `?depth=log` forces logarithmic depth; `?res=0.5` draws half the
  pixels each way, `?res=auto` follows the frame rate even with `debug=1`.
- `?t=2024-04-08T18:17:00Z&focus=moon&mode=lock&scale=true` sets the time, focus, camera
  mode and scale; any view parameter (README, "Links") works, and a bad one is reported in
  the console as `Link: ignoring …`.
- The renderer and depth mode in use show next to the help button, and the resolution
  when it is below full.
- `window.__orrery.engine.hdr.state` holds the exposure, the meter's target, key, coverage
  and Sun coverage; `engine.hdr.fixedExposure = 1` holds the exposure,
  `engine.hdr.dither = false` and `engine.toneMapped = false` give raw display values.
