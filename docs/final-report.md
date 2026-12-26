# Orrery: final report (2026-12-13)

## In short

All five milestones of [PLAN.md](../PLAN.md) have met their exit criteria and are on
GitHub:

- the foundation;
- visual fidelity;
- daily use;
- ship quality;
- the precision tier.

From 1890 to 2101 the Sun, the planets and the Moon are placed by JPL's DE440 itself,
within 1.2 mm of jplephem, the standard reader of JPL's files. Outside those years, and
for every other body, published theories place them, each to a stated and tested
tolerance.

The demo is the repository's GitHub Pages site. Every push to `claude/orrery` redeploys
it once the checks pass.

What is not proven yet:

- **Real hardware.** Every drawing test ran on a software renderer in headless Chromium.
  The app has never run on a phone, a real GPU, Safari or Firefox, or under a screen
  reader.
- **The monthly data refresh.** It has never run on GitHub.
- **The demo, seen from here.** The build sandbox cannot reach github.io.

The next five upgrades proposed, in order (details further down):

1. Real devices, then quality tiers.
2. The moons at JPL's precision.
3. Asteroids and comets at JPL's precision.
4. The night sky's missing light: the Milky Way and zodiacal light.
5. Pointing the phone at the sky.

## What was built

| Milestone (done)                      | What it delivered                                                                                                                                                                                                      | Evidence                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1 Foundation (2026-12-05)            | Time scales and frames; ephemeris tiers; a catalogue of 47 bodies, every number sourced; a float64 renderer with a floating origin on WebGPU and WebGL 2; camera, time controls, search; CI and Pages                  | Time scales within 10⁻¹⁶ day of ERFA. Planets drawn within 0.1 px of their float64 projections. 1 m above Earth, with time running, the horizon moves 0.0002 px over 4 frames; at 100 AU, under 0.05 % of pixels change                                                            |
| M2 Visual fidelity (2026-12-11)       | HDR with automatic exposure; Earth's air, clouds, glint and city lights; Saturn's rings; eclipse shadows; the Sun's glare; 150,000 belt asteroids; comets' comae and tails                                             | Earth's sky within 1 of 255 levels of a float64 twin, pixel by pixel. The Moon's shadow within 10.9 km of NASA's greatest eclipse, over 264 central eclipses. Belt dots within 0.05 px. A comet's light within 0.5 % of its model. Hero views reviewed at 1440 × 900 and 390 × 844 |
| M3 Daily use (2026-12-13)             | An almanac; your place and time zone (34,005 cities, offline); the Today panel; the sky view from the ground, with refraction, constellations and Earth's sky by day and night; links, saved views and curated moments | 5,909 rises and sets within 0.96 min of USNO's tables; Moon phases within 0.65 min. The 2024-04-08 eclipse's greatest point 4.1 km from NASA's. Altitudes within 1″ of JPL Horizons for the Sun and the Moon. The sky within 15 % of an exact multiple-scattering solution by day  |
| M4 Ship quality (exit met 2026-12-13) | Installable PWA that works offline (about 10.5 MB); dynamic resolution; size budgets on CI; a phone layout; an accessibility review                                                                                    | Chrome's installability checks asserted in a test; an offline reload that works. axe finds no WCAG 2.2 A or AA issue in the app's states; text keeps 4.5:1 contrast, measured from the pixels. Main bundle 471 KiB, within its 500 KiB budget                                      |
| M5 Precision tier (2026-12-13)        | DE440's own Chebyshev records, 1890–2101, in ten-year chunks of 0.7 MB fetched as the clock needs them; the present decade kept offline; a monthly data-refresh workflow                                               | 1.2 × 10⁻⁶ km (1.2 mm) from jplephem reading the same file. Against JPL Horizons (DE441): 0.1 m for Mercury, Venus and Earth, 3.5 m for the Moon. In the browser, positions within 2 mm of jplephem's. A jump to 1997 fetches that decade                                          |

Every tolerance, with its measured maximum and its reason, is in
[tests/accuracy/tolerances.ts](../tests/accuracy/tolerances.ts). The full accuracy table
is in the [README](../README.md#how-accurate).

## How it is checked

| Suite                                       | Tests           | Where it runs                 |
| ------------------------------------------- | --------------- | ----------------------------- |
| Vitest: unit, accuracy, optics twins        | 644 in 58 files | CI, every push                |
| Data pipeline (pytest; ruff, mypy --strict) | 83              | CI, every push                |
| Playwright, functional (WebGL 2)            | 54 in 13 files  | CI, every push, in two shards |
| Playwright, all (82 WebGL 2, 12 WebGPU)     | 94 in 24 files  | Locally only (see below)      |
| Size budgets (bundle, workers, offline set) | 5               | CI, every push                |

The whole suite last ran on the M5 build: 93 of 94 passed in 31.6 minutes. The one
failure compared where Saturn appears with astronomy-engine to 7″, while the app now takes
Saturn from DE440, 10.5″ away; the test now uses DE440's place, and passes.

The tests compare against the primary sources' own output:

- JPL's DE440 and Horizons;
- ERFA, the IAU's SOFA library;
- the US Naval Observatory's tables;
- NASA's eclipse catalogues.

Where this sandbox could not reach a source, its files came through a mirror pinned by
commit and were checked against an independent one. Fixtures are generated from these
files, never edited by hand. Rebuilding every table, fixture and data file from the
cached inputs reproduces them byte for byte.

## What is not done or not proven

- **Real hardware.**
  - Every drawing test ran on SwiftShader, Chromium's software renderer.
  - Nothing has run on a phone, a real GPU, Safari or Firefox.
  - Quality tiers (fewer belt dots and stars, cheaper air) are not built, because there
    is no measurement to set them from.
  - The 2-second first frame on a mid-range phone is not measured.
  - No screen reader (VoiceOver, TalkBack, NVDA) has been tried.
- **The demo.**
  - GitHub's deploys to Pages succeed; each push redeploys once the checks pass.
  - A build of this commit, served under `/SOL/` as Pages serves it, works here: JPL's
    data arrived in 4.5 s, nothing failed to load, and the service worker kept this
    decade's chunk for offline use.
  - This sandbox cannot open github.io itself. The page was reported blank twice earlier;
    the causes found were fixed (the page now says why it cannot start rather than
    staying blank), but whether it now works on the owner's devices is unconfirmed.
- **CI does not run the rendering tests.**
  - CI runs the 54 functional tests (start-up, controls, labels, placement, offline,
    accessibility, the precision tier).
  - The other 40 tests (pixels, light, shadows, WebGPU) run only when someone runs
    `pnpm test:e2e` locally.
  - GitHub's free runners draw about five times slower than the build sandbox, and lose
    their WebGPU device at start-up.
- **The monthly data refresh** (`.github/workflows/refresh-data.yml`) has never run on
  GitHub.
  - Its steps were checked here: shell syntax, a dry run of its pull-request step, and a
    rebuild that changed nothing.
  - It needs a repository setting: Settings → Actions → General → Workflow permissions →
    "Allow GitHub Actions to create and approve pull requests".
  - Its first run will show whether every primary source answers from GitHub's runners.
    This sandbox could not reach most of them (JPL, IERS and USNO among them), so the data
    came from mirrors pinned by commit and checked against independent sources.
- **Accuracy gaps**, all listed in ROADMAP.md's Known issues:
  - The Galilean moons are 210–670 km off.
  - Saturn's, Uranus's and Mars's moons come from published theories ported to within
    1 mm of their original code, but have not been compared with JPL.
  - Asteroids and comets are two-body orbits: about 1′ off within a year of their
    elements' epoch, degrees off over decades.
  - The belt dots use 2013 elements.
  - 3I/ATLAS's elements are provisional: recalled, because JPL's small-body database was
    unreachable. A test checks them against its reported close approaches.
- **Planned but not built:**
  - the Milky Way and compressed (KTX2) textures (M2; in the backlog);
  - atmospheres for Venus, Mars and Titan (cut, with reasons);
  - meteor showers (cut: no source whose radiants and rates could be checked);
  - quality tiers (M4; they wait for devices);
  - n-body orbits for named small bodies (cut from M5: nothing at hand could prove them
    over two centuries).

  [ROADMAP.md](../ROADMAP.md) records each, with its reason.

## Five upgrades, in order

### 1. Real devices, then quality tiers

**Why first:** this is the largest unknown. Phones are a stated target. Their frame
rate, memory, first frame and WebGPU support, and Safari's behaviour, have never been
seen.

**The work:**

- Open the hero views on iOS Safari, Android Chrome, desktop Safari and Firefox, with a
  screen reader on each.
- Record frame times and memory per view.
- Build quality tiers from what turns out to cost most.
- If the first frame or memory misses its budget: load the panels and the sky view's
  layers on demand, and compress textures (KTX2).
- Give the 40 rendering tests a runner with a real GPU, so they run on every push rather
  than only when someone remembers.

**Proof:** budgets per device class, written down and checked; the whole suite green on
the GPU runner.

**Needs:** devices, or a device cloud; a GPU runner, which costs money or a
self-hosted machine.

### 2. The moons at JPL's precision

> **Done 2026-12-24** (PROGRESS.md, ADR-0018): the moons of Jupiter, Saturn and Uranus
> within 0.8 km of JPL's satellite ephemerides, 1890–2101. Mars's moons kept their theory
> (within 25 km of mar097, measured), and Triton and Charon theirs (no copy of nep097 or
> plu060 was reachable), until 2026-12-26: since then mar099, nep098 and plu060 come from
> NAIF, and all four are fitted the same way.

**Why:** with DE440 placing the planets and the Moon to the metre, the other planets'
moons are now the largest errors among the major bodies.

- The Galilean moons' 210–670 km is a third of Io's radius, visible when you fly to
  Jupiter.
- It also moves their shadows on Jupiter by as much.

**The work:** M5's machinery carries over. JPL's satellite ephemerides (jup365 for
Jupiter's moons, sat441 for Saturn's, and their siblings) are Chebyshev files like
DE440.

- The pipeline cuts them into chunks like DE440's.
- The app's loader and evaluator carry over, adapted to whatever the satellite files'
  record layout needs.
- The same files give each planet's centre relative to its system's barycentre.

The files are much larger than DE440's (moons move fast, so their records are short).
How many megabytes a decade costs needs measuring first. If it is too much, keep the
major moons or a shorter span.

**Proof:** the M5 tests, repeated per moon: against jplephem to the millimetre, and
against Horizons. The existing shadow tests on Jupiter then check the drawing.

### 3. Asteroids and comets at JPL's precision

> **Done 2026-12-24** (PROGRESS.md, ADR-0019): the fifteen named small bodies within
> 0.42 km of JPL Horizons, 1890–2101 (Bennu from 1900), asked again by the monthly refresh;
> 3I/ATLAS's elements are now JPL's. The belts' dots stay two-body. Far from a comet's
> observed arc its solution is Horizons' extrapolation: faithful to JPL, not proven against
> the sky.

**Why:** two-body orbits are the largest error left anywhere in the app, degrees over
decades. Comets also need the non-gravitational forces that only JPL's own solutions
carry. This would also replace 3I/ATLAS's provisional elements.

**The work:**

- The monthly refresh fetches JPL's own integrations for the named bodies from Horizons,
  over the span each solution is valid for. GitHub's runners should reach Horizons; this
  sandbox could not.
- Horizons gives small bodies in another form than DE440's Chebyshev records. The
  pipeline fits Chebyshev series to them, to a stated accuracy, in DE440's chunk format,
  and the app loads them the same way.
- Two-body orbits stay as the fallback outside those spans.

This replaces M5's cut n-body item with something simpler and more accurate.

**Proof:** the fit checked against Horizons vectors at many epochs, fetched by the same
workflow. Tolerances tighten from arcminutes to kilometres.

### 4. The night sky's missing light: the Milky Way and zodiacal light

> **Done 2026-12-18** (PROGRESS.md, ADR-0014). Gaia could not be reached from the build
> sandbox: the map's structure comes from AT-HYG (Tycho-2, Hipparcos, Gliese with Gaia DR3,
> to V ≈ 11) and its brightness from Pioneer 10 (Leinert's Table 35); the Magellanic Clouds
> from HyperLeda's photometry. Earthshine is checked against Mallama & Hilton (2018)'s
> phase law, itself fitted to earthshine measurements, not against separate photometry.

**Why:** from a dark site the Milky Way is the night's main sight, and the app draws
none. Together with zodiacal light and the faint stars' integrated light, it is about as
bright as the airglow the app already draws. Earthshine on the Moon's night side belongs
with it.

**The work:**

- An all-sky map of integrated starlight (from Gaia), with the stars the app already
  draws one by one taken out of it.
- Zodiacal light by angle from the Sun and from the ecliptic, as seen from near Earth.
- Both calibrated to Leinert et al. (1998), the reference the airglow already cites.
- Earthshine from Earth's phase and albedo seen from the Moon.

The physical exposure decides where any of it shows, as for the stars now.

**Proof:**

- Surface brightness compared with Leinert's tables, in the twin and in the browser.
- A test that the stars are not counted twice.

### 5. Pointing the phone at the sky

> **Done 2026-12-24** (PROGRESS.md, ADR-0017): the sky view follows the phone's
> orientation, with true north from the World Magnetic Model 2025. Not yet tried on a real
> phone.

**Why:** the sky view already shows the sky from your place to about an arcsecond,
through the air. On a phone, following the device's orientation turns it into the tool
people reach for to answer "what is that?". It is the first item of the roadmap's
"Later" list.

**The work:**

- Device orientation, with iOS's permission prompt, smoothed.
- A one-tap calibration on a bright body the app knows exactly (the Moon, a planet).
  A phone's compass is often several degrees off.

**Limits, said plainly:** the positions stay exact, but the alignment is only as good as
the phone's sensors after calibration, probably around a degree. Tests can prove the
step from orientation to view, with emulated sensors, but not the sensors themselves.

**Proof:**

- Unit tests of the step from orientation to view.
- An e2e test with emulated device orientation.
- A check on the devices of upgrade 1.

## Next steps

1. **Open the demo**, the repository's GitHub Pages site, on a phone and on a computer.
   If the page is blank, the browser's console says why.
2. **Allow the refresh to open pull requests** (the setting above), then run it once
   from the Actions tab (Refresh data → Run workflow) rather than waiting for the 3rd of
   the month.
3. **Upgrade 1 is the one left**, and it needs devices: upgrades 2 to 5 are done. Pointing
   the phone at the sky (upgrade 5) is the first thing to try on one.
