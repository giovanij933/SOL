# Changelog

All notable changes, newest first. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added — M1 Foundation

- **Simulation core**: time scales (UTC, TAI, TT, TDB, UT1 via ΔT) on two-part Julian
  dates; IAU 2006/2000B precession–nutation, sidereal time, topocentric frames, aberration
  and light deflection; IAU rotation models. Checked against ERFA.
- **Ephemerides** behind one interface: astronomy-engine for the Sun, planets, Moon, Pluto
  and the Galilean moons; ports of TASS 1.7, GUST86 and the Martian-satellite theory
  (equal to the original C to 1 mm); synchronous Charon and Triton; a universal-variable
  Kepler propagator for asteroids, comets and interstellar objects. Accuracy tests against
  DE440 and Horizons, with every tolerance justified.
- **Catalogue** of 47 bodies and 7 barycentres, every physical value with its source.
- **Renderer**: WebGPU with WebGL 2 fallback; float64 floating origin; ray-traced exact
  ellipsoids; reversed-Z depth with a logarithmic fallback. No jitter from 1 m above a
  surface to 100 AU out (measured in CI). Recovers from GPU device or context loss.
- **Explorer**: orbit, track and lock cameras; flights between bodies; true and readable
  scale with an animated transition; orbit paths (smooth through perihelion, hairpins for
  near-parabolic comets); labels and picking; stars to magnitude 8 with proper motion.
- **UI**: search (Ctrl/⌘ K), info panel with sources, time bar (rates up to 10 years per
  second, reverse, jump to a date), HUD, keyboard shortcuts and help with data credits.
- **Tooling**: data pipeline (Python, uv) with reproducible outputs and a provenance log;
  `scripts/fetch-assets`; Playwright tests for precision, placement, controls and device
  loss on WebGL 2 and WebGPU; GitHub Actions CI with a Pages deploy.

### Fixed — found while building M1

- Star right ascensions: HYG v4.1 moved Hipparcos positions to J2000 without the 1/cos δ
  factor, leaving stars up to 15″ from their J2000 places (Polaris 30″ in α). Corrected in
  the pipeline.
- Clicking a label did nothing (the viewport captured the pointer first).
- The info panel covered the second row of a wrapped toolbar; the time bar covered the
  HUD on medium-width windows, and its date and rate wrapped on phones.
- The HUD's "Scale" row read as contradicting the scale switch; it is now "Size".
- Orbit paths: polygonal perihelion arcs (Hale–Bopp), a jagged near-parabolic arc for
  NEOWISE, and spoke-like lines from near-radial orbits in the overview.
