// AUTO-GENERATED FILE — DO NOT EDIT BY HAND.
// Generator: pipeline/src/orrery_pipeline/tables/galactic.py
// Source: ERFA icrs2g (the Hipparcos definition of galactic coordinates: ESA 1997, vol. 1, section 1.5.3), applied to the ICRS axes
// Licence of source data: BSD-3-Clause (ERFA); derived from IAU SOFA
// Generated: 2026-12-14

import type { Mat3 } from '../../math/mat3';

/** ICRS → galactic (row-major: the rows are the galactic axes in ICRS). */
export const ICRS_TO_GALACTIC: Mat3 = [
  -0.05487556041621537, -0.8734370902348852, -0.4838350155487131,
  0.4941094278755836, -0.444829629960011, 0.746982244497219,
  -0.8676661490190047, -0.1980763734312016, 0.4559837761750669,
];
