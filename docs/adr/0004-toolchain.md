# ADR-0004: Toolchain — TypeScript 6.0, Vite 8, Vitest 5, ESLint 10, pnpm

- Status: Accepted · Date: 2026-12-05

## Context

Registry check on 2026-12-05: TypeScript 7.0.2 (native Go port) is `latest`;
typescript-eslint 8.74.0 supports `typescript >=4.8.4 <6.1.0`; Vite 8.4.1 (Rolldown),
Vitest 5.1.2, ESLint 10.16.0, React 19.3.1, Playwright 1.65.2 (1.63.0 preinstalled).

## Decision

- **TypeScript 6.0.3** (`strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`). TS 7 is faster but breaks typed linting today.
  Revisit when typescript-eslint supports TS 7 (tracked in ROADMAP).
- Vite 8 + `@vitejs/plugin-react`; Vitest 5 (Node for core/ephemeris, happy-dom for UI).
- ESLint 10 flat config + typescript-eslint (type-aware) + react-hooks; Prettier.
- `@playwright/test` pinned to the version whose Chromium is available in CI/dev.
- Python pipeline: uv, Python 3.13, ruff, mypy (strict), pytest.

## Consequences

Exact versions pinned in `package.json`/`pyproject.toml`; upgrades are deliberate PRs.
