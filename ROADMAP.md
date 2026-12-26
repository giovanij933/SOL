# Roadmap

What comes next, in order. Milestones and exit criteria come from [PLAN.md](PLAN.md); the
current state is in [PROGRESS.md](PROGRESS.md). If time forces a cut, it is a cut in
breadth (fewer textured moons, fewer event types), never in correctness, and it is
recorded at the bottom of this file.

## Next: five proposed upgrades

All five milestones are done (PROGRESS.md). [docs/final-report.md](docs/final-report.md)
gives each upgrade's reason, work and proof; in order:

1. **Real devices, then quality tiers**: iOS Safari, Android Chrome, desktop Safari and
   Firefox, with a screen reader on each; quality tiers and the first-frame budget from
   what they measure; a runner with a GPU so the rendering suite runs on every push.
2. ~~**The moons at JPL's precision**~~: done 2026-12-24 (PROGRESS.md, ADR-0018) for the
   moons of Jupiter, Saturn and Uranus, within 0.8 km of jup365, sat441 and ura111, and
   2026-12-26 for Mars's moons, Triton and Charon (mar099, nep098, plu060 from NAIF).
   Left: a smaller format, or each system's moons fetched only near it (57 MiB, 2.9 MB a
   decade, plus 30 MiB for Mars's, fetched only there).
3. ~~**Asteroids and comets at JPL's precision**~~: done 2026-12-24 (PROGRESS.md,
   ADR-0019): the fifteen named small bodies within 0.42 km of JPL Horizons, 1890–2101
   (Bennu from 1900), refreshed monthly. Left: the belts' 150,000 dots stay two-body
   (Known issues).
4. ~~**The night sky's missing light**~~: done 2026-12-18 (PROGRESS.md, ADR-0014). Left:
   the zodiacal light away from Earth's orbit, earthlight's colour, and why Pioneer's
   Large Magellanic Cloud holds twice HyperLeda's light (Known issues).
5. ~~**Pointing the phone at the sky**~~: done 2026-12-24 (PROGRESS.md, ADR-0017), with the
   compass corrected to true north (World Magnetic Model 2025) and a one-tap alignment on
   the Moon or a planet. Left: a trial on real phones (how far off the compass is, jitter,
   iOS's prompt and heading), and the next magnetic model (WMM2030) when it is published.

## M2 Visual fidelity

Exit: reviewed screenshots of every hero view. Met 2026-12-11 (PROGRESS.md); what follows is
backlog for after v1's milestones, in order of value.

- The corona, and bloom of other overexposed highlights such as the sun glint on the sea
  (only the Sun has a glare). Rings as occulters of the Sun's glare: they do not dim it
  yet. HDR, automatic exposure, the Sun's glare, stars hidden by a bright sky and
  dithering are done (ADR-0010, PROGRESS.md).
- Earth's atmosphere is done, its twilight included (ozone, multiple scattering; PROGRESS.md).
  Missing: the light the sunlit air around the Moon's umbra sends into it, so the sky of a
  total solar eclipse is black instead of a deep twilight with a sunset all round. The
  other atmospheres are moved past v1 (see Cuts).
- Faint rings for Jupiter, Uranus and Neptune (narrow and dark; each needs its own radial
  profile). Saturn's rings are done (PROGRESS.md); still to add there: the opposition
  surge, planetshine on the rings and ringshine on the planet's night side.
- Rings as occulters: Saturn's rings shadowing its moons, and the moons' shadows on the
  rings. Eclipse shadows are done (ADR-0011), and the copper Moon in Earth's umbra
  (ADR-0020). Still to add there: volcanic aerosol after an eruption (it darkens a lunar
  eclipse up to a hundredfold), and the actual clouds along the terminator.
- Photometric shading for airless bodies (Lommel–Seeliger or lunar-Lambert with an
  opposition surge). Disks are Lambert spheres now, which matches the point photometry for
  the planets but not the H, G phase curves of the Moon-like bodies: at a 10° phase angle
  such a disk is about 1.8 times brighter than its point, at 90° about 6 times.
- Photometrically calibrated maps. Most maps are artists' composites whose contrast is not
  photometry: a single view can be 40 % brighter or darker than the map's mean, which is
  what the albedo calibration matches (ADR-0010). Calibrated mosaics (USGS, from Voyager,
  Cassini, MESSENGER, LRO) would make every view right.
- Milky Way; constellation figures in space (they are drawn in the sky view); star colours
  and twinkle-free point spread.
- Comets: forward scattering by dust (tails seen with the Sun behind them brighten many
  times), and a user exposure control, a long exposure that shows faint tails. Comae and
  tails are done (ADR-0013, PROGRESS.md).
- KTX2-compressed textures with mip levels; higher resolutions on demand.

## M3 Daily use

Exit: USNO rise/set/phase tests within ±1 min; the 2024-04-08 eclipse path test. Both pass
(`tests/accuracy/events.test.ts`), and PLAN.md's features for M3 are done (2026-12-13,
PROGRESS.md); what is left below is backlog.

- Today panel: done. The Sun, the Moon and the planets for your place (rise, set,
  transit, phase, tonight's visibility), the month's events and the next eclipses, built
  in a worker; a tab beside the body's data, remembered between visits.
- Events engine: done (`src/events/`, PROGRESS.md), tested against DE440, USNO and NASA.
  Meteor showers need a source whose radiants, dates and rates can be checked; without
  one they are cut.
- Sky mode: the camera at your place, apparent places (light time, aberration,
  refraction, with the low Sun flattened), the alt-az grid, compass points, the
  constellations and the night's metering (the Moon apart from the sky) are done
  (PROGRESS.md), and so are the sky's colours (ozone and multiple scattering) and the night
  sky's own light: moonlight in the air and on the ground, and the airglow (ADR-0009).
  Backlog: a time-lapse beyond the clock's rates, which already run the sky (star trails,
  a steady run at high rates).
- Location from geolocation, an offline city list, or by hand; time zones: done
  (`src/core/place/`, PROGRESS.md).
- Links to the full view state, saved views and curated moments (the 2024 eclipse,
  Hale–Bopp in 1997, 3I/ATLAS's passage, the 2020 great conjunction): done (PROGRESS.md).
  More moments as their claims can be checked; a total eclipse seen from the ground waits
  for the corona and the eclipse sky (M2 backlog).

## M4 Ship quality

Exit: installable PWA that works offline; Lighthouse PWA checks; accessibility review:
met 2026-12-13 (PROGRESS.md). Real devices remain.

- PWA: service worker with precache, offline data, install prompt: done (PROGRESS.md).
  Lighthouse dropped its PWA category in version 12; the checks it ran are Chrome's
  installability checks, which `tests/e2e/offline.spec.ts` asserts. Install is offered by
  the browser's own controls; an Install item of the app's own (`beforeinstallprompt`,
  Chromium only) can join the phone menu.
- Dynamic resolution and size budgets checked on CI: done (PROGRESS.md). Quality tiers
  (fewer belt dots and stars, no MSAA, cheaper air) wait for measurements on real phones:
  which costs matter there is not known yet. A first-frame budget (under 2 s on a
  mid-range phone) needs a phone to measure on; the main bundle (471 KiB gzipped, two
  thirds three.js) could load its panels and the sky view's layers on demand.
- Phone layout: done (PROGRESS.md). On a phone the toolbar keeps search, views and the
  camera modes, in two rows; the rest is behind More.
- Accessibility review: done (PROGRESS.md). axe finds nothing (WCAG 2.2 A and AA) on a
  wide screen, in the sky view and on a phone, and the text keeps 4.5:1 over the
  brightest scenes, measured from the pixels. Dialogs keep the focus and give it back, a
  sentence describes the scene, "reduce motion" applies live, and the help lists the
  gestures on a touch screen. Not yet tried with a screen reader (VoiceOver, TalkBack,
  NVDA): that comes with the real devices.
- Test on real devices (iOS Safari, Android Chrome, desktop Safari and Firefox).

## M5 Precision tier

Exit: P-tier tests within 1 m of DE440: met 2026-12-13 (PROGRESS.md).

- DE440 in the app: done (PROGRESS.md). The pipeline cuts DE440's own Chebyshev records
  into ten-year chunks (1890–2101, 0.7 MB each); the app fetches the decade on screen and
  keeps the present one for offline use. Positions are within 1.2 mm of jplephem reading
  the same file, and of JPL Horizons (DE441) within 0.1 m for Mercury, Venus and Earth and
  3.5 m for the Moon; tolerances to match (`tests/accuracy/tolerances.ts`).
- Scheduled data refresh: done (`.github/workflows/refresh-data.yml`, monthly). Not yet
  run: its first run on GitHub will show whether every primary source answers there.
- n-body-integrated orbits for named small bodies: cut from M5 (see Cuts); JPL Horizons'
  own integrations replace them since upgrade 3 (ADR-0019).

## Known issues

- **Two-body orbits drift** where no small-body chunk is held (offline, in a decade not yet
  visited, and Bennu before 1900): asteroid and comet positions are good to about 1′ within
  a year of their elements' epoch and are off by up to tens of AU over a century
  (tests/accuracy/smallBodies.test.ts). JPL Horizons' chunks (ADR-0019) replace them
  elsewhere.
- **Belt dots are two-body** (ADR-0012), from the MPC's elements at its standard epoch
  (2026-06-09 now). A main-belt dot is degrees off a decade or more from the epoch. The
  Trojans do not librate, so their swarms' centres drift up to 13.8° from L4 and L5 by 1900. Secular perturbations, or the Trojans moved at Jupiter's mean motion, would help.
- **Moon theories** (L1.2, TASS 1.7, GUST86, Mars satellites) are proven equal to their
  original code and measured against JPL (tests/accuracy/moons.test.ts): hundreds to
  thousands of km for the first three, 17 km for the last. JPL's chunks replace them where
  held; offline in a decade not yet visited, they stand in.
- **Triton's and Charon's fallbacks** (their planets' rotation models, used where JPL's
  chunks are not held) are within 950 and 150 km of nep098 and plu060. Triton's phase is
  calibrated on nep097, which drifts from nep098 by about 0.1° a century.
- **Raw-data provenance**: the files fetched before the fetch log was made durable carry
  `url: null`; rerun `scripts/fetch-assets --force` with full network access to record
  their sources (and to replace mirror copies with primary ones).
- **CI runs only the functional end-to-end tests** (start-up, controls, labels,
  placement; WebGL 2, one browser). GitHub's free runners draw about five times slower
  than the build sandbox (0.6 against 2.8 frames/s at 1280 × 800, 11.5 against 2.5 s per
  screenshot), and their software WebGPU device is lost at start-up. The rendering suite
  (`pnpm test:e2e`) runs locally. To run it on CI: shard it across runners with one
  browser each and scale its timeouts about threefold, or use a larger runner; the
  WebGPU tests need a runner whose WebGPU device survives.
- three.js logs one unhandled "Instance dropped in popErrorScope" rejection when falling
  back from WebGPU; harmless, from three's error-scope handling.
- **Ring brightness is a model, not photometry**: optical depth comes from the texture's
  opacity (within a factor of two of published mean values) and the particle phase
  function is a two-lobe Henyey–Greenstein fit to the rings' known shape, not to data.
  Geometry (radii, plane, shadows) is exact and tested.
- **Ring radii** come from the NSSDCA fact sheets as tabulated by planetmapper (NSSDCA was
  unreachable from the build sandbox); marked provisional until checked at the source.

- **Earth's sky approximates its multiple scattering** (Hillaire 2020; ADR-0009): within
  15 % of an exact solution with the Sun 20–90° up (4.5 % on average), too bright opposite
  a low Sun and too dark near the horizon. A table of the diffuse light's angular moments
  from an exact solution in a spherical atmosphere would remove most of it; a check
  against an independent solver (DISORT) would confirm the pipeline's own reference, and a
  spherical one (Monte Carlo) would reach twilight, which the flat reference cannot: the
  civil-twilight sky looks too violet.
  Refraction moves what is seen through the air (the bodies, the stars), but the scattered
  light is computed along straight rays. The sky does not light the ground or the clouds,
  and the umbra's colour on an eclipsed Moon lacks ozone's blue fringe.
- **Clouds are one deck at 5 km** with an illustrative albedo (0.7, provisional); the
  map's coverage scales it. No cloud thickness, no cloud tops in sunrise light.
- **The sea reflects only the Sun**, not the sky: at grazing angles it stays dark where a
  real ocean turns bright with the reflected sky.
- **City lights use a display gain**, not a calibrated radiance; the night map is a
  composite image, not a radiometric product.
- **Eclipse shadows** (ADR-0011): rings neither cast nor receive them; the sky inside the
  umbra is black where a real one glows at the horizon (single scattering); a body drawn
  as a point takes the light at its centre; where two occulters overlap in front of the
  Sun, the overlap counts twice.
- **The copper Moon** (ADR-0020) is a clean stratosphere's, Danjon L = 2 to 3: no volcanic
  aerosol (after a large eruption a real eclipse is ten to a hundred times darker), one
  fixed cloud screen and a background stratospheric aerosol (both provisional), dry air
  the same all round the limb, three wavelengths.
- **Comets' brightness is an estimate** (ADR-0013), good to a factor of a few. It is tied
  to each comet's measured total-magnitude law but rests on stated assumptions: the head's
  light is all dust, made at a steady rate; a fixed size distribution; no phase function;
  the ion tail's light a fixed share of the head's. The law is applied as fitted far from
  the Sun too.
- **Comets' tails have no structure**: no outbursts, jets, striae, neck-lines or ion-tail
  disconnections, and no grains that radiation pressure pushes harder than gravity pulls
  (β > 1). ʻOumuamua showed none. 3I/ATLAS's law is the Minor Planet Center's
  (provisional), which its total magnitudes ran 0.8 mag fainter than before perihelion and
  up to 2.8 mag brighter than after it. At the eye's exposure, NEOWISE's and Halley's tails
  are faint, as they were to the eye.
- **Sky cost**: the light pass ray-marches 20 steps per pixel. On the software renderer
  CI uses, a view filled with sky doubles the frame time (2.4 s against 1.2 s at
  1200 × 800); on phones a full-screen sky may need half resolution (M4, measured on
  devices first). From the ground it is worse: the atmosphere and the lit ground each
  fill the screen, and a frame costs about 6× a space frame there (0.35 frames/s at
  1280 × 800 on the software renderer, against 2.2). At night the Moon's light adds a
  second table read per step (and one at the ground, the clouds and the water), whatever
  its phase: the phase law leaves even a new Moon some light, and nothing yet checks
  whether the Moon is up anywhere in view. The airglow adds four ray–ellipsoid tests per
  pixel of the air's box. A transmittance table, or the sky at half resolution, are the
  likely remedies, once phones are measured (M4).
- **The ground in the sky view is one flat colour**, the satellite map's pixel under the
  place (about 5 km across): no terrain, no landscape.
- **Astrology, what is left out** (ADR-0015, ADR-0016): readings describe a natal chart
  only, in English: no horoscopes, transits or forecasts, by design. The reading's texts are
  the Western tradition's, also used for the sidereal zodiac. Only three house systems (no Koch, Regiomontanus, Campanus…), one
  ayanamsa (Lahiri), the mean node only, no asteroids, Chiron, Lilith or Arabic parts.
  The Lahiri value follows Swiss Ephemeris's definition but has not been compared with
  its output. Placidus has no cusps beyond about 66° of latitude: the panel says so and
  offers the others.
- **The night sky's light, what is left out** (ADR-0009, ADR-0014): the zodiacal light is
  drawn only near Earth's orbit (Leinert's table holds at 1 au), without its seasonal
  change or the F-corona, and its cells within 15° of the Sun are extrapolated. The
  Milky Way's map matches Pioneer 10 everywhere but the Large Magellanic Cloud's cell
  (0.74 of Pioneer's, which holds twice the light HyperLeda's photometry gives the Cloud);
  galaxies beyond the Clouds are not added. Earthlight is drawn in sunlight's colour, not
  blue. With one exposure for the frame, a bright crescent can hide the earthshine the eye
  would see beside it. The airglow is one typical night's
  (provisional values, unchecked against the papers): it does not change with the solar
  cycle, the season or the hour, has no waves, and its light is not scattered by the air
  below it. Moonlight has no opposition surge,
  and the eclipsed Moon's copper light does not light Earth's sky (10⁻⁴ of the full
  Moon's).
  The Moon burns out white until it is some 40 px across, as in a photograph of the night
  sky (it is metered apart from the sky, ADR-0010).

## Later (out of scope for v1)

AR sky mode · spacecraft trajectories · ISS and satellite passes · notifications · tiled
high-resolution terrain · an n-body sandbox · guided tours and mission replays · WebXR ·
Gaia-depth star tiles (pipeline script to be provided) · atmospheres for Venus, Mars,
Titan and the giants (see Cuts).

## Cuts

- **n-body orbits for named small bodies** (planned for M5) are moved past v1. Integrating
  them under DE440's planets is the easy half; proving the result is the hard one. The JPL
  small-body vectors at hand cover four large asteroids over 2020–2039, Bennu over
  2020–2024 and Halley through 1986, not two centuries; comets need their
  non-gravitational forces, which only JPL's own solutions carry, and the sandbox this was
  built in could not reach Horizons for more. Re-packing JPL's own small-body solutions
  into chunks like DE440's, fetched by the refresh workflow, would be simpler and more
  accurate: done as upgrade 3 (ADR-0019).
- **Atmospheres for Venus, Mars and Titan** (planned for M2) are moved past v1. Venus's
  and Titan's visible surfaces are their cloud and haze tops, which the albedo-calibrated
  disks already show (ADR-0010). A single-scattering shell on top would count their light
  twice. Mars's thin air is mostly dust, and drawing it correctly needs the dust's
  single-scattering albedo and phase function per colour channel, from data, not guessed.
  The giants' upper hazes go with them. What is drawn stays right without them, as each
  disk shows its body's calibrated albedo. What is missing is detail at the limb: Mars's
  thin dust haze and Titan's detached blue haze layer.
