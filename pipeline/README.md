# orrery-pipeline

Typed Python pipeline that produces every static data file Orrery ships, and the
reference fixtures its accuracy tests use. Nothing here runs in the browser.

```bash
cd pipeline
uv sync --extra dev
uv run orrery-pipeline fetch          # download raw inputs into ../.cache (primary sources first, mirrors second)
uv run orrery-pipeline tables         # generate TS tables (nutation, leap seconds, ΔT) into ../src
uv run orrery-pipeline fixtures       # generate test fixtures into ../tests/fixtures
uv run orrery-pipeline data           # stars, constellations, small bodies, cities, Milky Way → ../public/data
uv run orrery-pipeline de             # DE440 → Chebyshev chunks → ../public/data/ephem
uv run pytest && uv run ruff check && uv run mypy src
```

See `ARCHITECTURE.md` (repo root) for how these outputs are consumed.
