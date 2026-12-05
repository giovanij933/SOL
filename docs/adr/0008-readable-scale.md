# ADR-0008: Readable scale = distance-adaptive system magnification

- Status: Accepted · Date: 2026-12-05

## Context

At true scale planets are sub-pixel from most viewpoints. Common "fixes" (constant
×1000 sizes, log-compressed distances) break geometry: moons end up inside planets,
the Sun swallows Mercury, and distances lie.

## Decision

- Barycentre positions are always true.
- Each planetary system (planet + its moons) is magnified about its barycentre by
  `S = clamp(d · θmin / R, 1, Smax)`, where `d` is camera distance, `θmin` the target
  minimum angular radius, `R` the planet radius, `Smax` a per-system cap from the catalog.
  Moons' offsets scale with the system, so they remain outside the planet.
- The Sun's magnification is capped so it never reaches Mercury's perihelion.
- As the camera approaches, `S → 1` continuously: close-ups are always true scale.
- A global blend `β ∈ [0, 1]` animates between true (β = 0) and readable (β = 1):
  `S_eff = S^β`. The HUD always shows the active magnification.

## Consequences

- Picking, labels, orbit lines and shadows all use the same `S_eff` transform.
- Eclipse shadow rendering is only physically meaningful at S = 1; when S > 1 the HUD
  notes "magnified" and shadows are computed in the magnified geometry.

## Implementation notes (M1, 2026-12-05)

`src/sim/scale.ts` refines the decision:

- **About the primary's centre, not the barycentre.** Planet and Sun positions are never
  moved; satellite offsets scale about their primary's centre. (For Pluto–Charon, whose
  barycentre lies outside Pluto, the displayed barycentre therefore shifts; the bodies'
  own positions stay true.)
- **Two factors.** Each body's radius scales by S_B = clamp(d·θmin / R, 1, S_max), with
  θmin = 0.004 rad, S_max = 15 for the Sun (its disk stays far inside Mercury's
  perihelion) and 10⁶ otherwise. Each primary's satellite offsets scale by
  S_off = max(1, k·R_P·S_P / r_in) with k = 1.8, so the innermost moon stays 1.8 magnified
  primary radii out. (M2: for a ringed primary, S_off = max(1, max(1.8·R_P, 1.25·R_ring)·
  S_P / r_in), so the moons also stay outside the magnified rings: Saturn's reach 2.27
  planet radii, beyond the 1.8 radii that would otherwise hold Mimas.) A moon's own magnification is capped so its disk fills at most a
  quarter of the gap between the magnified primary and the innermost scaled orbit.
- Orbit lines use the same transform (`v = parent_displayed + S_off · rel − camera`), as do
  labels and picking. Eclipse shadows (M2) are not built yet.
- The HUD's "Size" row shows the focused body's effective magnification, or "true to scale".
