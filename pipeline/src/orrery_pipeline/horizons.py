"""Parser for JPL Horizons text output (vector and observer tables).

Horizons writes a header of ``Key : value`` lines, then the table between ``$$SOE`` and
``$$EOE``. We parse the header into a dict and each table row into typed records. Times are
returned as two-part Julian dates (jd1 = date at 0h as a .5 value, jd2 = fraction of day)
computed exactly from the calendar string, so no precision is lost to a single float.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import erfa

AU_KM = 149597870.7
DAY_S = 86400.0

MONTHS = {
    m: i + 1
    for i, m in enumerate(
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    )
}

_CAL_RE = re.compile(
    r"(?P<y>-?\d{4})-(?P<mon>[A-Z][a-z]{2})-(?P<d>\d{2})\s+(?P<h>\d{2}):(?P<mi>\d{2})"
    r"(?::(?P<s>\d{2}(?:\.\d+)?))?"
)


@dataclass(frozen=True)
class JD2:
    """Two-part Julian date: jd1 is midnight (x.5), jd2 the fraction of the day."""

    jd1: float
    jd2: float

    def to_list(self) -> list[float]:
        return [self.jd1, self.jd2]


def calendar_to_jd2(y: int, mon: int, d: int, h: int, mi: int, s: float) -> JD2:
    djm0, djm = erfa.cal2jd(y, mon, d)
    return JD2(float(djm0 + djm), (h * 3600 + mi * 60 + s) / DAY_S)


def parse_calendar(text: str) -> JD2:
    """Parse ``1931-Jul-22 12:00:00.0000`` or ``1900-Jan-01 00:00``."""
    m = _CAL_RE.search(text)
    if not m:
        raise ValueError(f"no Horizons calendar date in {text!r}")
    return calendar_to_jd2(
        int(m["y"]),
        MONTHS[m["mon"]],
        int(m["d"]),
        int(m["h"]),
        int(m["mi"]),
        float(m["s"] or 0.0),
    )


def iso_from_calendar(text: str) -> str:
    """``2018-Dec-02 00:05`` → ``2018-12-02T00:05Z`` (UTC observer tables)."""
    m = _CAL_RE.search(text)
    if not m:
        raise ValueError(f"no Horizons calendar date in {text!r}")
    sec = f":{m['s']}" if m["s"] else ""
    return f"{m['y']}-{MONTHS[m['mon']]:02d}-{m['d']}T{m['h']}:{m['mi']}{sec}Z"


@dataclass(frozen=True)
class HorizonsFile:
    path: Path
    header: dict[str, str]
    rows: list[str]

    def get(self, key: str) -> str:
        """Header value by key prefix, e.g. ``get('Target body name')``."""
        for k, v in self.header.items():
            if k.startswith(key):
                return v
        raise KeyError(f"{key!r} not in header of {self.path.name}")

    @property
    def target(self) -> str:
        return self.get("Target body name").split("{")[0].strip()

    @property
    def center(self) -> str:
        return self.get("Center body name").split("{")[0].strip()

    @property
    def target_source(self) -> str:
        m = re.search(r"\{source:\s*([^}]+)\}", self.get("Target body name"))
        return m[1].strip() if m else ""


def read(path: Path) -> HorizonsFile:
    header: dict[str, str] = {}
    rows: list[str] = []
    in_table = False
    for line in path.read_text(errors="replace").splitlines():
        if line.startswith("$$SOE"):
            in_table = True
            continue
        if line.startswith("$$EOE"):
            in_table = False
            continue
        if in_table:
            if line.strip():
                rows.append(line)
            continue
        if ":" in line and not line.startswith(" ") and not line.startswith("*"):
            key, _, value = line.partition(":")
            header.setdefault(key.strip(), value.strip())
    if not rows:
        raise ValueError(f"{path} has no $$SOE…$$EOE table")
    return HorizonsFile(path, header, rows)


@dataclass(frozen=True)
class StateRow:
    tdb: JD2
    pos_km: tuple[float, float, float]
    vel_km_s: tuple[float, float, float]


_VEC_RE = re.compile(r"([XYZ]|V[XYZ])\s*=\s*([-+0-9.Ee]+)")


def vectors(hf: HorizonsFile) -> list[StateRow]:
    """Rows of a VECTORS table (VEC_TABLE=2), converted to km and km/s."""
    units = hf.get("Output units")
    if "AU-D" not in units:
        raise ValueError(f"{hf.path.name}: expected AU-D units, got {units}")
    frame = hf.get("Reference frame")
    if "ICRF" not in frame:
        raise ValueError(f"{hf.path.name}: expected ICRF, got {frame}")
    out: list[StateRow] = []
    i = 0
    rows = hf.rows
    while i < len(rows):
        line = rows[i]
        if "=" in line and "A.D." in line and "TDB" in line:
            tdb = parse_calendar(line.split("A.D.")[1])
            vals = dict(_VEC_RE.findall(rows[i + 1] + " " + rows[i + 2]))
            pos = tuple(float(vals[k]) * AU_KM for k in ("X", "Y", "Z"))
            vel = tuple(float(vals[k]) * AU_KM / DAY_S for k in ("VX", "VY", "VZ"))
            out.append(StateRow(tdb, pos, vel))  # type: ignore[arg-type]
            i += 3
        else:
            i += 1
    return out


@dataclass(frozen=True)
class ObserverRow:
    utc_iso: str
    values: list[float | None]


def _num(tok: str) -> float | None:
    try:
        return float(tok)
    except ValueError:
        return None


def observer(hf: HorizonsFile, n_values: int) -> list[ObserverRow]:
    """Rows of an OBSERVER table: date (UT), optional flag characters, then numeric columns.

    ``n_values`` is the number of numeric columns expected; values Horizons prints as
    ``n.a.`` become ``None``.
    """
    out: list[ObserverRow] = []
    for line in hf.rows:
        m = _CAL_RE.search(line)
        if not m:
            continue
        tail = line[m.end() :].split()
        # Drop flag tokens (daylight/moon markers like 'A', 'Cm', '*') that precede numbers.
        tail = tail[len(tail) - n_values :] if len(tail) > n_values else tail
        if len(tail) != n_values:
            raise ValueError(f"{hf.path.name}: cannot parse row {line!r}")
        out.append(ObserverRow(iso_from_calendar(line), [_num(t) for t in tail]))
    return out


def observer_site(hf: HorizonsFile) -> dict[str, float]:
    """``Center geodetic : 279.0,29.0,0.01 {E-lon(deg),Lat(deg),Alt(km)}``."""
    lon, lat, alt = (float(x) for x in hf.get("Center geodetic").split("{")[0].split(","))
    if lon > 180:
        lon -= 360
    return {"latDeg": lat, "lonDeg": lon, "heightM": alt * 1000}


def every(rows: list[object], step: int) -> list[object]:
    return rows[::step]
