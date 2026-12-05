"""Reference output of the original C satellite theories, to verify the TypeScript ports.

Compiles small drivers against Gajdosik's C sources (TASS 1.7, GUST86, MarsSat), evaluates
the theories *directly* at each epoch (bypassing the C code's 1-day element interpolation
cache, which is a speed optimisation, not part of the theories), and records elements and
positions in the theories' output frame (VSOP87 ecliptic J2000, AU and AU/day, TT).

This verifies the port, not the theories: theory accuracy is checked against JPL through
planet-centre offsets (horizons/planetCentres.json) and, when available, Horizons vectors.

Output: tests/fixtures/moons/cReference.json
"""

from __future__ import annotations

import random
import subprocess
from typing import Any

from ..paths import CACHE_DIR, RAW_DIR
from .common import meta, write_fixture

C_DIR = RAW_DIR / "planetsephems"
BUILD = CACHE_DIR / "build" / "moons"
SEED = 1995

PRELUDE = r"""
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "elliptic_to_rectangular.c"
#include "calc_interpolated_elements.c"
static void rot(const double m[9], const double x[6], double out[6]) {
  for (int i = 0; i < 3; i++) {
    out[i] = m[3*i]*x[0] + m[3*i+1]*x[1] + m[3*i+2]*x[2];
    out[3+i] = m[3*i]*x[3] + m[3*i+1]*x[4] + m[3*i+2]*x[5];
  }
}
static void emit(const char *name, double jd, const double el[6], const double xyz[6]) {
  printf("%s %.17g", name, jd);
  for (int i = 0; i < 6; i++) printf(" %.17g", el[i]);
  for (int i = 0; i < 6; i++) printf(" %.17g", xyz[i]);
  printf("\n");
}
"""

DRIVERS = {
    "tass17": PRELUDE
    + r"""
#include "tass17.c"
int main(int argc, char **argv) {
  for (int a = 1; a < argc; a++) {
    double jd = atof(argv[a]);
    double elem[TASS17_DIM], x[6], out[6];
    CalcAllTass17Elem(jd - 2444240.0, elem, 0);
    for (int b = 0; b < 8; b++) {
      EllipticToRectangularN(tass17bodies[b].mu, elem + b*6, 0.0, x);
      rot(TASS17toVSOP87, x, out);
      emit(tass17bodies[b].name, jd, elem + b*6, out);
    }
  }
  return 0;
}
""",
    "gust86": PRELUDE
    + r"""
#include "gust86.c"
static const char *names[5] = {"MIRANDA", "ARIEL", "UMBRIEL", "TITANIA", "OBERON"};
int main(int argc, char **argv) {
  for (int a = 1; a < argc; a++) {
    double jd = atof(argv[a]);
    double elem[GUST86_DIM], x[6], out[6];
    CalcGust86Elem(jd - 2444239.5, elem, 0);
    for (int b = 0; b < 5; b++) {
      EllipticToRectangularN(gust86_rmu[b], elem + b*6, 0.0, x);
      rot(GUST86toVsop87, x, out);
      emit(names[b], jd, elem + b*6, out);
    }
  }
  return 0;
}
""",
    "marssat": PRELUDE
    + r"""
#include "marssat.c"
int main(int argc, char **argv) {
  for (int a = 1; a < argc; a++) {
    double jd = atof(argv[a]);
    double t = jd - 2451545.0 + 6491.5;
    for (int b = 0; b < 2; b++) {
      double elem[6], x[6], out[6], m[9];
      CalcMarsSatElem(t, b, elem);
      GenerateMarsSatToVSOP87(t, m);
      EllipticToRectangularA(mars_sat_bodies[b].mu, elem, 0.0, x);
      rot(m, x, out);
      emit(mars_sat_bodies[b].name, jd, elem, out);
    }
  }
  return 0;
}
""",
}


def _epochs() -> list[float]:
    rng = random.Random(SEED)
    fixed = [2451545.0, 2444240.0, 2460408.5, 2415020.5, 2488433.5]
    return fixed + [2415020.5 + rng.random() * 73413.0 for _ in range(45)]


def run_driver(name: str, jds: list[float]) -> dict[str, list[list[float]]]:
    BUILD.mkdir(parents=True, exist_ok=True)
    src = BUILD / f"drv_{name}.c"
    exe = BUILD / f"drv_{name}"
    src.write_text(DRIVERS[name])
    subprocess.run(
        [
            "gcc",
            "-std=c11",
            "-O0",
            "-ffp-contract=off",
            "-I",
            str(C_DIR),
            "-o",
            str(exe),
            str(src),
            "-lm",
        ],
        check=True,
    )
    proc = subprocess.run(
        [str(exe), *[repr(j) for j in jds]], check=True, capture_output=True, text=True
    )
    out: dict[str, list[list[float]]] = {}
    for line in proc.stdout.splitlines():
        parts = line.split()
        out.setdefault(parts[0].capitalize(), []).append([float(x) for x in parts[1:]])
    return out


def main() -> None:
    jds = _epochs()
    data: dict[str, Any] = {
        "meta": meta(
            "moons_reference.py",
            "Gajdosik's C implementations (Stellarium src/core/planetsephems), compiled with gcc",
            note=(
                "rows: [jdTT, n|a, λ, k, h, q, p, x, y, z (AU), vx, vy, vz (AU/day)]; positions "
                "planet-centred in VSOP87 ecliptic J2000; elements evaluated directly (no "
                "interpolation cache)."
            ),
        ),
    }
    for name in DRIVERS:
        data[name] = run_driver(name, jds)
    write_fixture("moons/cReference.json", data)
