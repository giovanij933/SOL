# ADR-0018: The moons at JPL's precision, in chunks beside DE440's

- Status: Accepted · Date: 2026-12-24

## Context

Upgrade 2 of the final report. The planets come from JPL's DE440 (ADR-0003), but the moons
came from analytical theories: astronomy-engine's L1.2 for the Galilean moons, TASS 1.7 for
Saturn's, GUST86 for Uranus's, Lainey et al. (2007) for Mars's. Their ports equal the original
programs, but they had never been measured against JPL here. Measured now, against JPL's
own ephemerides at 168 epochs over 1890–2101 (tests/accuracy/moons.test.ts), the worst
errors were:

| Theory      | Moons              | Worst error                     |
| ----------- | ------------------ | ------------------------------- |
| L1.2        | the Galilean moons | 290–710 km                      |
| TASS 1.7    | Saturn's eight     | 610–3760 km; Hyperion 12 080 km |
| GUST86      | Uranus's five      | 960–2340 km                     |
| Lainey 2007 | Phobos and Deimos  | 18 and 25 km                    |

From Earth, 1000 km at Saturn is 0.15″, too small to see. Up close it is plain to see: a
moon displaced by its own diameter, a shadow on the planet in the wrong place.

JPL's satellite ephemerides (Jacobson: jup365, sat441, ura111, mar097) are numerical
integrations fitted to spacecraft and ground observations. Each is a SPICE SPK file of
160 MB to 1.1 GB. NAIF's server cannot be reached from where the pipeline was built; copies
are on GitHub, stored with Git LFS, which serves byte ranges. No copy of nep097 (Triton) or
plu060 (Charon) was found.

## Options

1. **Ship JPL's records as they are**, like DE440: Io alone is 1.3 MB a decade as float64.
   About 90 MB for 1890–2101.
2. **Fit our own Chebyshev series** to JPL's positions, at a chosen tolerance, float32.
3. **Fit a correction to the theories**: smaller, but it would tie the data to the exact
   theory code, astronomy-engine's version included.

## Decision

Option 2: a fit to 1 km per axis, the float32 rounding included, for the Galilean moons,
Saturn's eight major moons and Uranus's five. Mars's moons keep their theory (within
25 km). Triton and Charon keep theirs, for want of a kernel.

- **Fetching** (`pipeline/…/de/spk_slice.py`): only the parts of each SPK the pipeline
  needs. The file record, the comment and summary records, each segment's trailer, and the
  records over 1890–2101 are fetched by HTTP range requests and written at their own
  offsets into a sparse file. jplephem then reads it as if it were whole. Every record's
  midpoint is checked against its trailer. The mirrors are pinned by commit, and their LFS
  pointers give each file's size and SHA-256. The jup365 copy matches Horizons' jup365
  states to 5 cm, the fixture's rounding.
- **Chunks** (`pipeline/…/de/moons.py`, `public/data/moons/`): one per DE440 chunk (3680
  days), so a decade of moons is fetched with the planets' (`app/precision.ts`, a second
  loader). Each moon has its own interval and series length. A decade that needs more
  coefficients than the table's starting value gets them, since each block carries its own
  count. Every interval is checked on 4N points. The format is DE440's, with float32
  coefficients ("ORMN"). ura111 covers only 1900–2100, so the first and last chunks leave
  Uranus's moons to GUST86.
- **App** (`ephemeris/providers/jplMoons.ts`): tier P, consulted before the theories; each
  moon is given from its planet's centre, as the theories give it. The planets' centres,
  derived from the barycentres and the moons' reflex, improve with them.

## Consequences

- The moons are within 0.8 km of JPL (measured), down from hundreds or thousands of km.
- **Size**: 55 MiB for 21 chunks, 2.0–2.7 MiB each. Changing the tolerance barely helps:
  the length of a series is set by how fast a moon moves (10 km would save a fifth). The
  repository roughly doubles; a visit fetches one decade's chunk, 2.7 MB. That is too large
  to keep at install within the offline budget. The first visit's chunk, fetched before the
  service worker controls the page, is put in its cache once the worker is ready
  (`app/pwa.ts`); later ones pass through the worker and are kept. Offline, a decade not
  yet visited falls back to the theories, as the information panel says.
- The monthly refresh does not rebuild these files: the ephemerides do not change, and the
  fetch is about 400 MB. Run `orrery-pipeline moons` by hand when JPL publishes new ones.
- Not done: Mars's moons (mar097 is on GitHub, but 470 MB for 15–25 km), Triton, Charon,
  and the smaller moons.
