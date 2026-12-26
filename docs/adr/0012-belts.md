# ADR-0012: Minor-planet belts: real orbits moved on the GPU, a bounded float32 exception

- Status: Accepted · Date: 2026-12-06 · Amended 2026-12-26: the orbits come from the MPC

## Context

Explore mode shows "all major bodies, belts and comets". The belts are the asteroid belt,
with its Kirkwood gaps, the Hildas and the Jupiter Trojans, and the Kuiper belt. They are
populations, not bodies: about 1.4 million minor planets are known.

What the app needs:

- **Real objects, really placed.** The belts' structure is the visible mark of resonances
  with Jupiter: the gaps, the Hildas' triangle, the Trojans 60° ahead of and behind it. A
  procedural cloud draws none of this, or draws it wrong. A dot must be where its body is,
  within a stated tolerance, at any date from 1900 to 2100.
- **Cheap enough for a phone.** No backend, static files, and a frame budget shared with
  everything else.
- **Invariant 1.** Positions are float64 on the CPU. The GPU only sees camera-relative
  offsets, rounded once.

Constraints:

- Until 2026-12-26 the build sandbox could not reach Lowell Observatory or the MPC, and the
  belts used astorb's 2013-07-27 snapshot (623,669 orbits) from a pinned mirror (ADR-0007).
  Since then the MPC is reachable, and the belts come from its own orbit database, MPCORB
  (1.6 million orbits, updated daily).
- WebGL 2 and WebGPU offer only float32 on the GPU.
- GPUs differ in their transcendental functions. The WGSL and Vulkan specifications allow
  sin and cos an absolute error of 2⁻¹¹ (4.9 × 10⁻⁴) on [−π, π]. SwiftShader, which the
  end-to-end tests run on, is off by 1.9 × 10⁻⁴.

## Options

1. **A procedural belt**: random points drawn from smooth distributions of a, e and i.
   - Cheap and small.
   - Invents its positions: no real object, no resonance structure, nothing a test can
     check.
2. **Real orbits moved on the CPU in float64**, uploaded as camera-relative offsets every
   frame.
   - Keeps invariant 1.
   - 150,000 solutions of Kepler's equation per frame (about 30 ms of JavaScript, or a
     worker) and 1.8 MB uploaded per frame. Too much for a phone.
3. **Real orbits moved on the GPU.** The elements are vertex attributes, and the vertex
   shader solves Kepler's equation every frame.
   - One upload, ever. A few hundred flops per dot.
   - The heliocentric position is formed in float32 on the GPU, an exception to
     invariant 1.
4. **Precomputed positions**: yearly snapshots, interpolated.
   - Large: 150,000 orbits × 200 years.
   - Interpolation fails for the fast inner orbits.

## Decision

Option 3. The float32 error is bounded, tested, and three orders of magnitude below the
method's own error.

- **Data** (`pipeline/src/orrery_pipeline/data/belts.py`; the format is in ARCHITECTURE.md).
  - The MPC's osculating elements at its standard epoch (2026-06-09.0 TT now; it moves
    about every 200 days), ecliptic and equinox of J2000. Every numbered orbit and nearly
    every multi-opposition one is at it; the format holds one epoch, so the rest are left
    out.
  - Only well-determined orbits are kept:
    - the MPC's uncertainty parameter U at most 5 (an expected drift under half a degree a
      decade), which leaves out assumed eccentricities and one-opposition orbits;
    - an H, and 0 ≤ e < 0.995.
  - Rebuilt when the MPC's standard epoch moves, not for each daily update of the file:
    the monthly data refresh would otherwise propose 2.4 MB of new binaries for a few
    refined orbits.
  - MPCORB's header, which the MPC asks to travel with anything made from it, is shipped
    beside the tiers (`public/data/belts-mpcorb.txt`).
  - Until 2026-12-26: astorb's elements at 2013-07-27.0 TT, with an arc of at least 30 days
    and no flag for an uncertain linkage or an assumed e, a or H.
  - Bodies the catalogue draws are left out, so no dot doubles one.
  - Classes are JPL's small-body orbit classes, merged for display: main belt, near-Earth,
    Hilda, Jupiter Trojan, Centaur, trans-Neptunian, other.
  - Sorted by H, largest bodies first, into two tiers: 30,000 orbits (480 KB) and 120,000
    (1.9 MB).
  - 16 bytes per orbit, as a struct of arrays laid out as the vertex attributes:
    - a in float32, because the mean motion comes from it;
    - the angles in 16-bit steps of 20″.
- **Twin** (`src/core/belts/propagate.ts`): the shader's algorithm in float64, step for step.
  - Two-body motion about the Sun's GM.
  - The time since the epoch in two parts: a multiple of 4,096 days, then the rest.
  - The mean anomaly carried in [−π, π]. Float32 holds an angle near 0 far more finely than
    one near 2π. M is near 0 at perihelion, which is exactly where an eccentric orbit
    magnifies an error in M, by up to 1/(1 − e).
  - Kepler's equation solved by Mikkola's cubic starter and two Newton steps.
- **Shader** (`src/render/belts.ts`).
  - The twin, in TSL.
  - Sines and cosines come from polynomials (`src/core/math/sinCos32.ts`, good to 8 × 10⁻⁸
    in float32), not from the platform.
  - The heliocentric float32 position is added to the Sun's camera-relative position, which
    is float64 rounded once.
- **The exception to invariant 1, bounded.**
  - Float32 places a dot within 630 km of the twin at 2026 for the main belt, and within
    19,000 km for the trans-Neptunian objects, some of them on orbits thousands of au
    across.
  - Over 1900–2100 the bound is 48,000 km: a detached object on a 2,660 au orbit with
    e = 0.986, in 2050; the main belt's is 21,000 km, in 1900. It grows because the mean
    motion's float32 error accumulates with time since the epoch. (From astorb's 2013
    epoch: 2,000 km at 2026 and 17,000 km at most.)
  - The method's own error is 10⁶ to 10⁷ km.
  - The floating origin keeps the dots steady, to a pixel, until the camera is within
    about 30,000 km of one.
- **Display.** Dots are overlays, so they write display values (ADR-0010).
  - Each is tinted by class. Larger bodies are a little brighter: 10^(0.14·(14 − H)),
    clamped to [0.6, 2.5].
  - The dots fade out as the camera's target comes nearer than 0.5 au, and are gone by
    0.05 au, where a dot would read as a star.
  - Crowded classes dim. Where a class puts more than 0.064 dots into a square CSS pixel,
    its dots dim by crowding^−0.8, so its surface brightness grows only slowly as the view
    pulls back. Without this, the main belt is a white disc at 100 au and the sparse
    Kuiper belt is invisible beside it.
  - The data is fetched only once a view would show the belts.

## Consequences

- **Evidence.**
  - Accuracy tests (`tests/accuracy/belts.test.ts`) check the twin, on the elements as
    shipped, against JPL:
    - Ceres, Pallas, Juno and Vesta against Horizons, 2020–2039: within 0.009° up to a year
      from the epoch, 0.62° up to 7 years and 1.50° up to 14 (from astorb's 2013 epoch,
      1.42° and 2.50° over the same years);
    - Bennu: 0.074° (0.59° from 2013);
    - Pluto, as a trans-Neptunian dot, against DE440: 169″ within 10 years, 2,683″ in 1900;
    - the 4,651 Trojans of tier 0 stay in swarms about L4 and L5 from 1900 to 2100, their
      centres within 13.8° of the Lagrange points.
  - Unit tests (`tests/unit/belts.test.ts`, `src/core/belts`):
    - the twin equals the K tier's universal-variable propagator to 10⁻¹⁰;
    - the files decode to the MPC's elements within one step;
    - the shader's float32 arithmetic, simulated operation by operation, stays within
      60,000 km of the twin over 1900–2100 (measured: 48,068 km; every orbit beyond 30 au
      is checked, a sample of the rest);
    - the pipeline reads MPCORB's packed numbers and epochs, and keeps the tiers until the
      standard epoch moves.
  - End-to-end tests (`tests/e2e/belts.spec.ts`), on WebGL 2 and WebGPU:
    - every isolated dot is drawn within 0.05 px of the twin's projection (mean 0.015 px),
      seen from 9 au and from inside the belt;
    - with the platform's sin and cos, SwiftShader drew them 0.5 px off on average, and up
      to 2 px.
- **Cost.**
  - 2.4 MB of data, fetched the first time the view pulls back from a body.
  - About 9 ms to measure how crowded each class is.
  - Per dot and frame, four vertices of about 300 flops each, including ten polynomial
    sines and cosines. Nothing while the belts are hidden.
- **Limitations.**
  - **The method's error.** Two-body motion from the epoch's elements, with no planetary
    perturbations, puts a main-belt dot degrees off a decade or more from the epoch. The
    Trojans do not librate: their swarms' centres drift up to 13.8° from L4 and L5 by 1900,
    and further as the epoch moves on. Moving them at Jupiter's mean motion would bound
    the drift but cost accuracy within a decade of the epoch; not done. That is fine for a
    belt, but wrong for an asteroid someone looks up. A body of interest belongs in the
    catalogue, on the K tier with refreshed elements.
  - **The brightest tenth.** 150,000 of the 1.44 million well-determined orbits, down to
    H 15.7; the faint majority is left out. The trans-Neptunian objects are the 4,038 with
    well-determined orbits (940 in 2013's astorb).
  - **Not photometric.** Dots are sized and lit for display; a dot's brightness is not the
    asteroid's apparent brightness.
  - **Assumes IEEE float32 arithmetic** for add, multiply, divide and square root. A GPU
    worse than WGSL's bounds would place the dots worse; we know of none.
