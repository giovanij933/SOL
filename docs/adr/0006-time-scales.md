# ADR-0006: Own time-scale implementation, verified against ERFA

- Status: Accepted · Date: 2026-12-05

## Context

We need UTC↔TAI↔TT↔TDB, UT1 for Earth orientation, leap seconds, ΔT, two-part
Julian dates. astronomy-engine only distinguishes UT and TT.

## Decision

`core/time` implements:

- `JulianDate` as two float64 parts (`jd1` whole-ish days, `jd2` fraction).
- UTC↔TAI: IERS leap-second table (1972+) and the 1961–1971 rate formulas
  (identical to SOFA `iauDat`). Before 1961, UTC ≡ UT1 by convention.
- TT = TAI + 32.184 s.
- ΔT = TT − UT1: IERS EOP series (observed UT1−UTC) where available; a historical
  table for 1900–1973; beyond the last observation, a smooth extrapolation joining the
  long-term parabola, with an uncertainty estimate surfaced in the UI.
- TDB − TT: Fairhead & Bretagnon series as truncated in USNO Circular 179 (≤10 µs).
- astronomy-engine is configured with our ΔT via `SetDeltaTFunction`, and its times
  are constructed with `AstroTime.FromTerrestrialTime` so both libraries agree.

## Consequences

Fixtures from pyerfa (`eraDat`, `eraDtdb`, `eraUtctai`, …) guard every conversion.
