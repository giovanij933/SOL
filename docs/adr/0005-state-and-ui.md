# ADR-0005: State in vanilla stores; render loop outside React

- Status: Accepted · Date: 2026-12-05

## Context

The scene updates at 60–120 Hz. React re-rendering at that rate wastes battery and
causes jank. The owner knows React and wants panels in React.

## Decision

- `zustand/vanilla` stores (framework-free) hold app state: selection, camera mode,
  scale mode, settings, location, panel visibility. React reads via `useStore` with
  selectors; the render loop reads via `store.getState()` without subscriptions.
- High-frequency values (simulation time, distances, speed) are written directly to
  DOM nodes by the loop (`TelemetryBinding`), never through React state.
- A tiny typed event bus carries discrete events (body selected, time jumped).
- UI typography: IBM Plex Sans (variable) for text, IBM Plex Mono for numerics.

## Consequences

- Rule: no React component may subscribe to per-frame data.
- Tests can drive stores without rendering React.
