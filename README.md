# Orrery

A scientifically accurate 3D solar system for phone and desktop, in the browser. It opens
on the present moment and shows where everything is, to stated and tested tolerances.

![Earth at 13:00 UTC on 5 December 2026, with the info panel open](docs/images/earth.jpg)

> **Status: all five milestones done (foundation, visual fidelity, daily use, ship
> quality, precision).** The simulation, the precision renderer and the explorer work,
> with physical light, Earth's sky, Saturn's rings, eclipse shadows, the belts and comets'
> tails. For daily use there is an almanac tested against the US Naval Observatory and
> NASA, your place and time zone, a Today panel, a sky view from the ground that shows
> everything where you would see it, through the air, with the constellations, and links
> to any view, views saved on your device and curated moments. It installs, works offline,
> has a layout for phones and has had an accessibility review. From 1890 to 2101 the Sun,
> the planets and the Moon are placed by JPL's DE440 itself, the moons of Mars, Jupiter,
> Saturn, Uranus and Neptune and Pluto's Charon by JPL's satellite ephemerides, and the
> asteroids and comets by JPL Horizons.
> Trials on real devices come next. See [ROADMAP.md](ROADMAP.md) and the [final report](docs/final-report.md).

## What it does today

- **47 bodies at their real positions:** the Sun, 8 planets, 5 dwarf planets, 22 moons,
  5 asteroids and 6 comets including the interstellar objects ʻOumuamua, 2I/Borisov and
  3I/ATLAS. Accuracy is tested over 1900–2100; the app runs from 1600 to 2400 and says when
  it is outside the tested range. Every physical number in the catalogue cites its source.
- **Fly anywhere without jitter:** from a metre above Earth's surface to 100 AU out, with
  float64 positions, a floating origin and ray-traced planet shapes. Automated tests
  measure it: 1 m above the ground, while Earth carries the camera along at 30 km/s, the
  horizon does not move between frames, to the test's resolution of a third of a pixel
  (each run checks that resolution by tilting the camera 0.64 px).
- **True scale or readable scale:** in readable mode bodies and moon systems are magnified
  just enough to be seen, never so much that a moon lands inside its planet. Close up,
  everything is true to scale; the HUD shows the magnification in use.
- **Time controls:** real time, faster or slower (up to 10 years per second), reverse,
  pause, or jump to any date.
- **Explore:** Ctrl/⌘ K search (by name, designation or parent planet), click any body or
  label to fly there, orbit/track/lock camera modes, orbit paths that stay smooth even at a
  comet's perihelion, and an info panel with sources.
- **Saturn's rings**, ray-traced, with the planet's shadow across them and theirs on the
  planet. The shadow's edges are tested to land within a fraction of a pixel of where the
  geometry puts them; the rings' radial scale is fitted to published ring edges.
- **Earth's sky**, computed per pixel from how air scatters sunlight (molecules and
  aerosols, single scattering, over the oblate Earth): the blue limb from orbit, haze at
  the horizon, a reddened terminator, clouds lit through the air and shadowing the ground,
  the Sun's glint on the sea and city lights at night. A test compares the rendered sky
  with the float64 model, pixel by pixel: within 1 of 255 levels.
- **Physical light, exposed like a camera:**
  - Planets are lit by the sunlight at their distance, and the Sun shines at its real
    brightness.
  - The frame is rendered in HDR and exposed automatically for what you are looking at.
    Neptune gets 900 times Earth's exposure, so it reads as bright, as in Voyager's
    pictures.
  - Stars vanish beside a sunlit planet and in the daytime sky, and fill the night.
  - Tests check the metering against the geometry, and check that no star shows by day.
- **The night sky's faint light:** the airglow, the zodiacal light (Leinert et al. 1998)
  and the Milky Way, from the light of the stars too faint to draw, calibrated to Pioneer
  10's measurements cell by cell (within 0.11 %) without counting a drawn star twice; and
  earthshine on the Moon, as bright as Earth's phase makes it. The exposure decides what
  shows: the Milky Way from a dark site on a moonless night, not under a full Moon.
- **Point the phone at the sky:** in the sky view, hold the phone up and see what is
  there, from true north (the compass corrected by the World Magnetic Model), with a
  one-tap alignment on the Moon or a planet (ADR-0017). How it feels on real phones has
  not been checked yet.
- **Astrology, as coordinates:** a chart for any moment and place (A): each body's sign
  and degree, tropical or sidereal (Lahiri), its house (Placidus, whole-sign or equal),
  the ascendant, midheaven and aspects, beside the constellation it is really in. The
  sky view draws the zodiac's band and signs along the ecliptic (Y).
- **Birth chart readings:** enter a birth date, time and city for an in-depth reading in
  the astrological tradition: the big three, each planet by sign and house, the angles,
  the node and the aspects. Labelled as a cultural tradition, not a science; no forecasts;
  the birth details stay in the page (ADR-0016).
- **The Sun's glare**, the light a camera scatters around an overexposed Sun. It dims as
  a planet covers the Sun, by the part of the limb-darkened disk left in view, and dims
  and reddens through the air it crosses. Tests photograph it and compare it with the
  model, which puts its centroid within 0.002 px.
- **Eclipse shadows** from every body onto every other, with umbra and penumbra: the
  Moon's on Earth, Earth's on the Moon, the Galilean moons' on Jupiter. They include light
  time (38 km for the Moon's shadow on Earth) and fall where they really do in either
  scale. Tests check them against NASA's catalogues: the shadow's axis meets the ground
  within 11 km of greatest eclipse for the 264 central solar eclipses of 1901–2100 with
  the Sun at least 20° up. In the browser, Jupiter's shadowed pixels match the exact model
  to within 1 of 255 levels. In a total lunar eclipse the Moon is copper: sunlight bent
  and reddened by Earth's air, traced through a standard atmosphere, some 10 magnitudes
  below the full Moon.
- **The asteroid and Kuiper belts:** 150,000 real minor planets from the Minor Planet
  Center's current catalogue, each moved along its own orbit on the GPU. The structure Jupiter
  carves shows: the Kirkwood gaps, and the Trojans in two swarms 60° ahead of and behind
  it. Dots are tinted by orbit class: main belt, near-Earth, Hilda, Trojan, Centaur or
  trans-Neptunian. A test photographs them: every isolated dot is drawn within 0.05 px of
  where the float64 computation puts it.
- **Comets' comae and tails**, from each comet's orbit and its measured magnitude law. The
  dust tail is grains released over the last 150 days, each moved along its own orbit under
  the Sun's gravity, weakened by radiation pressure, so it curves and lags as real dust
  tails do. The ion tail lies along the solar wind. A test photographs Hale–Bopp: the light
  drawn is within 0.5 % of the model's. The model's brightness is itself an estimate, good
  to a factor of a few.
- **Today, where you are** (T): sunrise, sunset and twilight, the Moon's phase, rise and
  set, which planets you can see tonight, when and where to look, and what is coming up:
  the Moon's quarters, solstices, oppositions, close passes of the Moon and the planets,
  and the next eclipses, with whether each is seen from your place. Click an event to go
  to that moment; click a planet to fly to it. Computed in a background thread, so the
  view never stalls.
- **Your place and time zone** (P): from the device's position, a search of 34,005 cities
  that works offline, or coordinates typed in. Local times follow the place's time zone,
  daylight saving included. The place stays on the device.
- **The sky from your place** (G): stand 1.7 m above the ground and look around the sky
  as it is at the simulated moment. From space the view flies down to you and turns up to
  the sky; G climbs back. Drag to look around, zoom from 120° to half a degree; choosing a
  body turns to it, and the readout gives its altitude and azimuth. Only what is above the
  horizon and bright enough to see is labelled. Everything is where you would see it: the
  light's travel time, the eye's motion and the air's refraction are applied, so the
  setting Sun is lifted half a degree and drawn flattened. Altitudes and azimuths agree
  with JPL Horizons' to under 1″ for the Moon and Sun (2018–2019) and within the
  ephemeris's own error over 1900–2099. The constellations' figures and names, compass
  points and an altitude–azimuth grid (C, Z) are drawn over the sky, the figures meeting
  the stars where they appear. The sky's colours come from the air's molecules, aerosols
  and ozone, with every order of scattering (within 15 % of an exact solution by day): the
  blue overhead after sunset is ozone's.
- **Runs on WebGPU or WebGL 2**, and recovers by itself if the graphics driver resets.

|                                                                    |                                                               |
| ------------------------------------------------------------------ | ------------------------------------------------------------- |
| ![Jupiter and the Galilean moons](docs/images/jupiter-system.jpg)  | ![The inner solar system](docs/images/inner-solar-system.jpg) |
| Jupiter and the Galilean moons, true to scale, from 3.2 million km | The inner solar system in readable scale, from 3.7 AU         |

![Saturn at its northern summer solstice in May 2017, with its shadow across the rings](docs/images/saturn.jpg)

![Earth's limb from 400 km over the South Atlantic, clouds below and the blue band of the atmosphere against space](docs/images/earth-limb.jpg)

|                                                                                                   |                                                                          |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ![The Moon's shadow on Mexico at greatest eclipse, 8 April 2024](docs/images/eclipse-2024.jpg)    | ![Io's and Europa's shadows on Jupiter](docs/images/jupiter-shadows.jpg) |
| The total solar eclipse of 8 April 2024 at greatest eclipse, from 7000 km: the umbra over Durango | Io's and Europa's shadows on Jupiter at once, on 22 December 2026        |

|                                                                                                    |                                                                             |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| ![The asteroid belt and Jupiter's Trojans from 12 AU above the Sun](docs/images/belts.jpg)         | ![The Kuiper belt beyond Neptune, from 107 AU](docs/images/kuiper-belt.jpg) |
| The asteroid belt from 12 AU above the Sun, with Jupiter's Trojans in green, 60° either side of it | The Kuiper belt beyond Neptune's orbit, from 107 AU                         |

![Comet Hale–Bopp at perihelion on 1 April 1997, from 0.67 AU: a bright head, the blue ion tail pointing straight away from the Sun and the dust tail curving behind](docs/images/hale-bopp.jpg)

## How accurate

Measured against JPL's DE440 ephemeris, JPL Horizons and ERFA (the IAU's SOFA library).
These are the largest errors found; every bound and its justification is in
[tests/accuracy/tolerances.ts](tests/accuracy/tolerances.ts).

| What                                                     | Largest error measured (1900–2100)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sun, planets and Moon, 1890–2101 (JPL DE440)             | 1.2 mm from jplephem reading the same DE440 file; against JPL Horizons (DE441), 0.1 m for Mercury, Venus and Earth (its rounding) and 3.5 m for the Moon, where the two integrations differ. Before a decade's data arrives, and offline in a decade not yet seen, astronomy-engine's places below                                                                                                                                                                     |
| Time scales (UTC, TAI, TT, TDB) vs ERFA                  | 10⁻¹⁶ day; TDB − TT 8 µs                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Sidereal time vs ERFA (same IAU 2000B model)             | 4 µas                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Planets (astronomy-engine), seen from Earth              | 2″ (Sun) to 21.5″ (Saturn)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| The Moon (astronomy-engine), from Earth's centre         | 15 km                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Moons, 1890–2101 (JPL)                                   | 0.83 km from JPL's satellite ephemerides (mar099, jup365, sat441, ura111, nep098, plu060), fitted per decade; Mars's are fetched while Mars is in focus. Before a decade's data arrives, offline in a decade not yet seen, and for Uranus's moons before 1900 and after 2100, the theories: 17 km (Mars's), 290–710 km (Galilean), 590–3,750 km (Saturn's; Hyperion 12,360), 960–2,340 km (Uranus's); Triton 950 km and Charon 150 km (their planets' rotation models) |
| Asteroids and comets, 1890–2101 (JPL Horizons)           | 0.42 km from Horizons' integration of each body's own solution (Bennu: the OSIRIS-REx trajectory, from 1900); where no decade's chunk is held, the two-body orbits: 49″ (main belt) to 83″ (Bennu) within a year of the elements' epoch, up to 0.8 AU (large asteroids), 3.7 AU (Halley) and 41 AU (Borisov) over the century                                                                                                                                          |
| Belt dots (two-body orbits from the MPC's 2026 elements) | 0.009° (main belt) within a year of 2026-06-09, 0.62° within 7, 1.5° within 14; Pluto's dot 169″ within 10 years. The GPU draws each within 0.05 px of the float64 result                                                                                                                                                                                                                                                                                              |
| Stars (HYG v4.1, to magnitude 8)                         | within 0.5″ of their J2000 places for the fast movers checked, after correcting HYG's right ascensions (up to 15″ off)                                                                                                                                                                                                                                                                                                                                                 |
| Eclipses vs NASA's catalogues                            | the Moon's shadow axis within 10.9 km of greatest eclipse (264 central solar eclipses); type and magnitude as catalogued                                                                                                                                                                                                                                                                                                                                               |
| Almanac against USNO, DE440 and NASA                     | rises and sets within 0.96 min of USNO's tables (5,909); Moon phases within 0.65 min and seasons within 1.04 min where ΔT is observed (up to 1.8 min by 2100, as USNO's forecast of ΔT and ours part); phases within 7.3 s of DE440; the type of all 452 solar eclipses of 1901–2100 as NASA catalogues them                                                                                                                                                           |
| Comets' tails (the Finson–Probstein model)               | each dust packet within 7 mm of an independent integrator; the light drawn within 0.5 % of the model's. The model's brightness is an estimate, good to a factor of a few                                                                                                                                                                                                                                                                                               |
| The night sky's diffuse light                            | the Milky Way within 0.11 % of Pioneer 10's 870 cells (Leinert 1998, Table 35), the Large Magellanic Cloud's excepted (0.74); the zodiacal light and the Milky Way drawn within 0.6 of 255 levels of their float64 twins; earthshine within 0.6 levels of a twin of Mallama & Hilton's (2018) phase law                                                                                                                                                                |
| Astrological positions                                   | within 0.35″ of Skyfield's apparent places from DE440; the ascendant, midheaven and Placidus cusps within 0.0002″ of an independent solver on ERFA's obliquity and nutation (up to 124″ apart where the ΔT forecasts differ, by 2100)                                                                                                                                                                                                                                  |

Where DE440 holds the instant, its own Chebyshev records are evaluated in the browser:
the app fetches the decade on screen (0.7 MB) and keeps the present one for offline use.
The information panel names the source of each body's place and its tier.

## Use it

```bash
pnpm install
pnpm dev            # http://localhost:5173
```

Press **?** in the app for every control. The main ones:

| Input                           | Action                                        |
| ------------------------------- | --------------------------------------------- |
| Drag, arrow keys                | Orbit the focused body                        |
| Wheel, pinch, + −               | Zoom                                          |
| Right-drag, Shift-drag          | Tilt towards the horizon                      |
| Click a body or label, ⌘/Ctrl K | Fly there                                     |
| Space · , . · R · N             | Pause · slower/faster · reverse · back to now |
| 1 2 3 4                         | Camera: orbit, track, lock, sky               |
| G                               | Sky view from your place, and back            |
| S · O · L                       | Scale · orbits · labels                       |
| C · Z                           | Sky view: constellations · alt-az grid        |
| T · P · I                       | Today · your place · the body's data          |
| V                               | Views: share this view, saved views, moments  |

### Links

The address bar follows the view: a reload comes back to it, and the link can be shared as
it is. **V** (or Views) gives a link with or without the time and the place, keeps views on
this device, and opens curated moments: the 2024 total eclipse, the copper Moon of the
2025 lunar eclipse, Hale–Bopp at perihelion,
3I/ATLAS passing Mars and the 2020 great conjunction, each claim in them tested against the
engine or a published catalogue.

| Parameter                                               | Holds                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `t=2024-04-08T18:17:00Z`                                | The moment, UTC; without it, the present                                             |
| `rate=3600` · `paused=1`                                | Simulated seconds per second · the clock stopped                                     |
| `focus=moon`                                            | The body in view                                                                     |
| `mode=orbit\|track\|lock\|sky` · `scale=true\|readable` | Camera mode · scale                                                                  |
| `view=az,el,alt[,tilt]`                                 | The camera in space: degrees in the mode's frame, km above the surface               |
| `look=az,alt,fov`                                       | The sky view: where the eye looks, degrees                                           |
| `at=lat,lon[,height]` · `tz=Europe/Rome`                | A place (degrees, metres) and its time zone                                          |
| `show=…` · `hide=…`                                     | Layers changed from the defaults: orbits, labels, stars, belts, constellations, grid |
| `gl=1` · `depth=log`                                    | Force WebGL 2 · force logarithmic depth                                              |
| `res=0.5` · `res=auto`                                  | Draw that share of the screen's pixels · follow the frame rate (the default)         |

A parameter that does not read is ignored (the console says which); the rest still apply.

**Your place stays yours.** It is kept on this device and sent nowhere. The address bar
never holds it. A link holds it only when the "the place" box is ticked: by default for a
view of the sky from a city, never by default for your device's position or one typed in.
A place that comes with a link or a moment is used for that view only and never replaces
yours.

**Install it, use it offline.** The browser offers to install Orrery (Install, or Add
to Home Screen). After the first visit it works without a network: it keeps the code, the
data, every body's first map and JPL's ephemerides for the present decade (about 10.8 MB,
fetched in the background on the first visit); the larger maps of what you zoom in on,
and other decades, are kept as you first see them. An open app
looks for a new version every hour; when one is ready, a line above the time controls
offers to reload into it, back to the same view.

**Keyboard, screen readers, motion.** Every control is reachable with the keyboard, and
dialogs give the focus back when they close. A sentence that screen readers read
describes the scene: the body, what the camera does, the scale or, in the sky view, the
place. With the system's "reduce motion" on, flights become cuts and the camera stops
when let go. On a touch screen, **?** lists the gestures first.

**Browsers:** current Chrome, Edge, Safari and Firefox. WebGPU is used where available,
WebGL 2 elsewhere. Continuous testing runs on headless Chromium with software rendering;
real phones have not been tested yet (milestone 4).

## Develop

| Task                         | Command                                     |
| ---------------------------- | ------------------------------------------- |
| All checks (as CI runs them) | `pnpm check`                                |
| Accuracy tests               | `pnpm test:accuracy`                        |
| Browser tests (Playwright)   | `pnpm test:e2e`                             |
| Production build             | `pnpm build`, then `pnpm preview`           |
| Refetch and rebuild all data | `scripts/fetch-assets --force --regenerate` |

Node 22.12+, pnpm 10, and for the data pipeline Python 3.12+ with
[uv](https://docs.astral.sh/uv/). Pushes to the repository's default branch deploy to
GitHub Pages through [.github/workflows/ci.yml](.github/workflows/ci.yml) once the web
checks pass. Pages must deploy from GitHub Actions: Settings → Pages → Build and
deployment → Source: "GitHub Actions". Set to deploy from a branch, Pages publishes the
source files, which cannot run; the page then says so. The build is served under
`/<repository>/`; set the `PAGES_BASE` repository variable to `/` for a user site or a
custom domain.

- [ARCHITECTURE.md](ARCHITECTURE.md): how it works and how to extend it (add a moon, a
  comet, a control).
- [docs/adr/](docs/adr/): the decisions and why.
- [CLAUDE.md](CLAUDE.md): invariants and conventions; [PROGRESS.md](PROGRESS.md): status.
- [CHANGELOG.md](CHANGELOG.md), [ROADMAP.md](ROADMAP.md).

## Credits and licence

Code: MIT, see [LICENSE](LICENSE). Data keeps its own licence: textures from Solar System
Scope (CC BY 4.0) and NASA (public domain), stars from the HYG Database (CC BY-SA 4.0),
ephemerides and theories from JPL, the IAU (via ERFA, BSD-3), Don Cross's astronomy-engine
(MIT) and others. Everything is listed in [CREDITS.md](CREDITS.md), and in the app under
**?** → Data and credits.
