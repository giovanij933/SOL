# Architecture Decision Records

Each ADR records one decision: context, options, decision, consequences.
Status is one of _Proposed_, _Accepted_, _Superseded by NNNN_.
To change a decision, write a new ADR that supersedes the old one — never rewrite history.

| ADR                                 | Title                                                                                    | Status   |
| ----------------------------------- | ---------------------------------------------------------------------------------------- | -------- |
| [0001](0001-renderer.md)            | Renderer: three.js r187 WebGPURenderer + TSL                                             | Accepted |
| [0002](0002-precision.md)           | Precision: float64 CPU, camera-relative rendering, reversed-Z                            | Accepted |
| [0003](0003-ephemeris-tiers.md)     | Tiered ephemeris providers behind one interface                                          | Accepted |
| [0004](0004-toolchain.md)           | Toolchain: TypeScript 6.0, Vite 8, Vitest 5, ESLint 10, pnpm                             | Accepted |
| [0005](0005-state-and-ui.md)        | State in vanilla stores; render loop outside React                                       | Accepted |
| [0006](0006-time-scales.md)         | Own time-scale implementation verified against ERFA                                      | Accepted |
| [0007](0007-reference-data.md)      | Reference data: verified mirrors now, primary sources via pipeline                       | Accepted |
| [0008](0008-readable-scale.md)      | Readable scale = distance-adaptive system magnification                                  | Accepted |
| [0009](0009-atmospheres.md)         | Atmospheres: per-pixel single scattering, tested against a twin                          | Accepted |
| [0010](0010-exposure.md)            | Exposure: physical light, half-float scene, subject-keyed meter                          | Accepted |
| [0011](0011-eclipse-shadows.md)     | Eclipse shadows: two disks, a table of the exact fraction, light time                    | Accepted |
| [0012](0012-belts.md)               | Minor-planet belts: real orbits moved on the GPU, a bounded float32 exception            | Accepted |
| [0013](0013-comet-tails.md)         | Comets' comae and tails: dust moved by radiation pressure, light from the magnitude law  | Accepted |
| [0014](0014-diffuse-night-light.md) | The night sky's diffuse light: Leinert's tables, a map calibrated to Pioneer, earthshine | Accepted |
| [0015](0015-astrology.md)           | Astrology as coordinates: signs, charts and houses, checked, without interpretations     | Accepted |
| [0016](0016-natal-readings.md)      | Natal readings at the user's request: the tradition's meanings, labelled as such         | Accepted |
| [0017](0017-phone-pointing.md)      | Pointing the phone at the sky, from true north (the World Magnetic Model)                | Accepted |
| [0018](0018-jpl-moons.md)           | The moons at JPL's precision: Chebyshev fits to jup365, sat441, ura111, beside DE440     | Accepted |
| [0019](0019-jpl-small-bodies.md)    | Asteroids and comets at JPL's precision: Chebyshev fits to Horizons, segmented, float64  | Accepted |
| [0020](0020-copper-moon.md)         | The copper Moon: sunlight bent into Earth's umbra, traced through a standard atmosphere  | Accepted |
