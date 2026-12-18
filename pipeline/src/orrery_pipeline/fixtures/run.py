"""Generate every reference fixture under tests/fixtures/."""

from __future__ import annotations

import importlib

STEPS = {
    "erfa": "orrery_pipeline.fixtures.erfa_fixtures",
    "horizons": "orrery_pipeline.fixtures.horizons_parse",
    "de440": "orrery_pipeline.fixtures.de440_vectors",
    "de440-exact": "orrery_pipeline.fixtures.de440_exact",
    "usno": "orrery_pipeline.fixtures.usno",
    "eclipses": "orrery_pipeline.fixtures.eclipses",
    "events": "orrery_pipeline.fixtures.events_de440",
    "moons": "orrery_pipeline.fixtures.moons_reference",
    "belts": "orrery_pipeline.fixtures.belts_reference",
    "sky": "orrery_pipeline.fixtures.sky_reference",
    "astrology": "orrery_pipeline.fixtures.astrology_reference",
}


def main(only: list[str] | None = None, force: bool = False) -> int:
    del force
    for name, module in STEPS.items():
        if only and name not in only:
            continue
        print(f"== fixtures: {name}")
        importlib.import_module(module).main()
    return 0
