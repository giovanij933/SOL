"""Command-line entry point: ``uv run orrery-pipeline <command>``."""

from __future__ import annotations

import argparse
import importlib
import sys
from collections.abc import Callable

# Each command maps to "module:function". Modules are imported lazily so a missing
# optional input for one step never breaks another.
COMMANDS: dict[str, tuple[str, str]] = {
    "fetch": (
        "orrery_pipeline.fetch",
        "Download raw inputs (primary sources first, mirrors second)",
    ),
    "tables": (
        "orrery_pipeline.tables.run",
        "Generate TypeScript tables: nutation, leap seconds, ΔT",
    ),
    "fixtures": ("orrery_pipeline.fixtures.run", "Generate reference fixtures for accuracy tests"),
    "data": (
        "orrery_pipeline.data.run",
        "Generate app data: stars, constellations, small bodies, cities, sky tables",
    ),
    "textures": ("orrery_pipeline.data.textures", "Generate multi-resolution textures"),
    "de": ("orrery_pipeline.de.chunks", "Generate DE440 Chebyshev chunks for the precision tier"),
    "moons": (
        "orrery_pipeline.de.moons",
        "Fit JPL's satellite ephemerides into chunks for the precision tier (fetches slices)",
    ),
    "smallbodies": (
        "orrery_pipeline.de.smallbodies",
        "Fit JPL Horizons' asteroids and comets into chunks for the precision tier",
    ),
}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="orrery-pipeline")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, (_, help_text) in COMMANDS.items():
        p = sub.add_parser(name, help=help_text)
        p.add_argument("--only", nargs="*", default=None, help="restrict to these items")
        p.add_argument("--force", action="store_true", help="redo even if outputs exist")
    args = parser.parse_args(argv)

    module_name, _ = COMMANDS[args.command]
    module = importlib.import_module(module_name)
    if args.command == "fetch":
        results = module.fetch_all(only=args.only, force=args.force)
        failed = [r for r in results if r.get("status") == "failed"]
        return 1 if failed else 0
    run: Callable[..., int | None] = module.main
    return run(only=args.only, force=args.force) or 0


if __name__ == "__main__":
    sys.exit(main())
