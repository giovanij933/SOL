# ADR-0016: Natal readings, at the user's request: the tradition's meanings, labelled as such

- Status: Accepted · Date: 2026-12-20 · Supersedes ADR-0015's "no interpretations"

## Context

ADR-0015 added astrology as coordinates and left interpretations out. The project's owner
then asked for an in-depth astrological reading for a birth date, time and place. The
evidence has not changed: controlled tests (Carlson 1985, Nature 318:419, among others)
find no link between charts and personality beyond chance, and readings feel apt through
the Barnum (Forer) effect. The app also has no server and no API keys (CLAUDE.md,
invariant 9), so a reading cannot be written by a model at run time.

## Options

1. **Keep no interpretations** (ADR-0015).
2. **A reading assembled from a fixed library of short texts**, one per placement, written
   for this app from the tradition's common meanings, labelled as the tradition's and not
   as fact, making no forecasts.
3. **A reading written by a language model** at run time: needs a server or a key in the
   page, and its text would differ from one visit to the next and could not be reviewed.

## Decision

Option 2.

- `core/astrology/reading.ts` (pure) composes the reading from a chart: an overview (the
  Sun, Moon and rising sign; the chart's ruler, with modern rulers; the balance of elements
  and modalities; stelliums of four or more planets), a section for each personal planet
  (sign, house, retrograde), the ascendant, the outer planets as a generation, the
  Midheaven and the North Node, the twelve tightest aspects, and a closing note on what the
  reading is and is not.
- The library (`core/astrology/text/en/`, about 470 texts, 66 kB) is original writing: no
  astrologer's book or software was copied. Tendencies, not fate; nothing on health, death,
  money or the future (a unit test looks for such words).
- `sim/reading.ts` turns birth details into the chart: the local time is read in the
  birthplace's time zone (`wallToUtcCandidates`, core/place/zone.ts), a time the clocks
  skipped is refused, a time they repeated can be either, and a UTC offset can be given
  instead (zone data before 1970 can be wrong). Without a time, the chart is drawn for noon,
  with no ascendant, Midheaven or houses, and any planet that changed sign that day is
  given both ways.
- `ui/ReadingPanel.tsx` is a dialog opened from the Chart tab, loaded lazily with its library
  (25 kB gzipped, outside the main bundle). The birth details are never stored or put in
  the address bar; "Show this sky" moves the app to the birth like a link would.
- The dialog and the reading say plainly that astrology is a cultural tradition, not a
  science, and cite the evidence.

## Consequences

- The positions behind a reading are the chart's (ADR-0015): checked to arcseconds. The
  meanings are not checkable and are not presented as checked.
- English only. The texts are the Western tradition's; with the sidereal zodiac they are
  applied to sidereal signs, which Indian astrology reads with its own system.
- A templated reading repeats its structure from one chart to the next; it does not weave
  placements together as a human astrologer would.
- The app's accuracy claims (README) stay about astronomy; the reading is not among them.
