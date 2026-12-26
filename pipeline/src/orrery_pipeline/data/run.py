"""App data generation: ``uv run orrery-pipeline data [--only stars]``."""

from __future__ import annotations

from collections.abc import Callable

from . import belts, cities, constellations, milkyway, sky, stars

STEPS: dict[str, Callable[[], None]] = {
    "stars": stars.main,
    "constellations": constellations.main,
    "belts": belts.main,
    "cities": cities.main,
    "sky": sky.main,
    "milkyway": milkyway.main,
}


def main(only: list[str] | None = None, force: bool = False) -> int:
    for name, fn in STEPS.items():
        if only and name not in only:
            continue
        # The belts keep their files while the MPC's standard epoch stands (data/belts.py).
        if fn is belts.main:
            belts.main(force=force)
        else:
            fn()
    return 0
