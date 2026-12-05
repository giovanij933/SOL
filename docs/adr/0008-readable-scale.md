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
