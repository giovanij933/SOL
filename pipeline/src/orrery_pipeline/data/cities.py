"""Cities for choosing a location: GeoNames via geonamescache → ``public/data/cities.json``.

GeoNames' list of places of 15,000 people or more, and capitals of any size (34,005 of
them), as packaged in the
geonamescache 3.0.2 wheel (MIT; data CC BY 4.0, GeoNames): name, country, coordinates,
population and IANA time zone. The package leaves out elevations and the names of
first-level divisions, except US states.

Output, one city per line so a data update reads as a diff:

    meta    source, licence, attribution, field order, coordinate precision
    zones   the IANA time zones used; rows store an index into this list
    cities  rows grouped by country, then region and name (that order compresses 15 %
            better than by population; the app ranks by population itself):
            [name, country (ISO 3166-1 alpha-2), region (US state name, else ""),
             latDeg, lonDeg (3 decimals, about 100 m), population, zone index,
             other names ("|"-separated, "" for none)]

Other names: GeoNames lists hundreds of thousands of alternate names, most of them
transliterations and historic forms. Only cities of 300,000 people or more keep theirs,
and only names that are written in the Latin alphabet, start with a capital (GeoNames'
lower-case entries are machine transliterations from other scripts), are not all
capitals (airport codes) and differ from the main name and from each other once accents
and case are ignored. That keeps "Wien", "Bombay" and "Cologne" findable for about
2,000 cities at about 220 kB.
"""

from __future__ import annotations

import json
import unicodedata
import zipfile
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from .. import tsgen
from ..paths import PUBLIC_DATA_DIR, RAW_DIR, SRC_DIR

WHEEL = RAW_DIR / "geonamescache-3.0.2-py3-none-any.whl"
CITIES = "geonamescache/data/cities15000.json"
US_STATES = "geonamescache/data/us_states.json"
OUT = PUBLIC_DATA_DIR / "cities.json"
ZONE_PLACES_TS = SRC_DIR / "core" / "place" / "generated" / "zonePlaces.ts"

#: Cities at least this large keep their other names (see the module docstring).
OTHER_NAMES_MIN_POPULATION = 300_000
#: Decimal places kept in latitude and longitude: 0.001° is 111 m north-south.
COORD_DECIMALS = 3

#: GeoNames entries left out, by geonameid, each with the reason.
EXCLUDED: dict[int, str] = {
    # Listed as a populated place of 0 people with a capital's standing: a house.
    13631342: "'Thomas Magena home' (KE) is a house, not a city",
}

FIELDS = ("name", "country", "region", "latDeg", "lonDeg", "population", "zone", "otherNames")


#: Latin letters that Unicode does not decompose into a base letter and an accent.
UNDECOMPOSED = {
    "ß": "ss",
    "ø": "o",
    "æ": "ae",
    "œ": "oe",
    "ł": "l",
    "đ": "d",
    "ð": "d",
    "þ": "th",
    "ı": "i",
    "ħ": "h",
    "ŧ": "t",
}
#: Punctuation that searching treats as a space ("Saint-Étienne", "Val-d'Or").
SEPARATORS = "-‐‑'’`."


def fold(s: str) -> str:
    """``s`` as searching compares it: no accents, lower case, punctuation as spaces.

    The same as ``foldName`` in src/core/place/fold.ts.
    """
    decomposed = unicodedata.normalize("NFKD", s)
    bare = "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()
    bare = "".join(UNDECOMPOSED.get(ch, " " if ch in SEPARATORS else ch) for ch in bare)
    return " ".join(bare.split())


def is_latin(s: str) -> bool:
    """Every letter of ``s`` is a Latin letter."""
    return all("LATIN" in unicodedata.name(ch, "") for ch in s if ch.isalpha())


def other_names(name: str, alternates: Iterable[str]) -> list[str]:
    """The alternate names worth searching, in GeoNames' order (see the docstring)."""
    seen = {fold(name)}
    kept: list[str] = []
    for a in alternates:
        if len(a) < 3 or not a[0].isupper() or a.isupper() or not is_latin(a):
            continue
        key = fold(a)
        if key in seen:
            continue
        seen.add(key)
        kept.append(a)
    return kept


def build(cities: Mapping[str, Mapping[str, Any]], us_states: Mapping[str, Any]) -> dict[str, Any]:
    """The output document from geonamescache's ``cities15000`` and ``us_states`` tables."""
    rows = sorted(
        (r for r in cities.values() if int(r["geonameid"]) not in EXCLUDED),
        key=lambda r: int(r["geonameid"]),
    )
    zones = sorted({str(r["timezone"]) for r in rows})
    zone_index = {z: i for i, z in enumerate(zones)}
    out_rows: list[list[Any]] = []
    for r in rows:
        name = str(r["name"])
        country = str(r["countrycode"])
        region = ""
        if country == "US":
            state = us_states.get(str(r["admin1code"]))
            region = str(state["name"]) if state else ""
        others = (
            other_names(name, r.get("alternatenames") or [])
            if int(r["population"]) >= OTHER_NAMES_MIN_POPULATION
            else []
        )
        out_rows.append(
            [
                name,
                country,
                region,
                round(float(r["latitude"]), COORD_DECIMALS),
                round(float(r["longitude"]), COORD_DECIMALS),
                int(r["population"]),
                zone_index[str(r["timezone"])],
                "|".join(others),
            ]
        )
    out_rows.sort(key=lambda row: (row[1], row[2], row[0], -row[5]))
    regions = {"US": {code: str(v["name"]) for code, v in sorted(us_states.items())}}
    return {
        "meta": {
            "source": "GeoNames cities15000, as packaged in geonamescache 3.0.2",
            "license": "CC BY 4.0",
            "attribution": "GeoNames (https://www.geonames.org/)",
            "fields": list(FIELDS),
            "coordDecimals": COORD_DECIMALS,
            "otherNamesMinPopulation": OTHER_NAMES_MIN_POPULATION,
            "count": len(out_rows),
        },
        "zones": zones,
        "regions": regions,
        "cities": out_rows,
    }


def dumps(doc: Mapping[str, Any]) -> str:
    """JSON with one city per line."""

    def compact(v: Any) -> str:
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"))

    lines = [
        "{",
        f'"meta":{compact(doc["meta"])},',
        f'"zones":{compact(doc["zones"])},',
        f'"regions":{compact(doc["regions"])},',
        '"cities":[',
    ]
    rows = doc["cities"]
    lines += [compact(row) + ("," if i < len(rows) - 1 else "") for i, row in enumerate(rows)]
    lines += ["]", "}"]
    return "\n".join(lines) + "\n"


def zone_places(doc: Mapping[str, Any]) -> dict[str, list[Any]]:
    """The most populous city of each time zone: [name, country, region, latDeg, lonDeg]."""
    best: dict[str, list[Any]] = {}
    zones = doc["zones"]
    for row in doc["cities"]:
        zone = zones[row[6]]
        if zone not in best or row[5] > best[zone][5]:
            best[zone] = row
    return {z: best[z][:5] for z in sorted(best)}


def zone_places_ts(doc: Mapping[str, Any]) -> str:
    def lit(v: Any) -> str:
        return json.dumps(v, ensure_ascii=False)

    lines = [
        tsgen.header(
            str(doc["meta"]["source"]),
            str(doc["meta"]["license"]),
            "src/orrery_pipeline/data/cities.py",
        ).rstrip("\n"),
        "",
        "/**",
        " * The most populous GeoNames city in each IANA time zone, as",
        " * `[name, country (ISO 3166-1 alpha-2), region, latDeg, lonDeg]`: where to guess the",
        " * user is before they choose a place.",
        " */",
        "export const ZONE_PLACES: Readonly<",
        "  Record<string, readonly [string, string, string, number, number]>",
        "> = {",
    ]
    for zone, (name, country, region, lat, lon) in zone_places(doc).items():
        lines.append(f"  {lit(zone)}: [{lit(name)}, {lit(country)}, {lit(region)}, {lat}, {lon}],")
    lines.append("};")
    return "\n".join(lines) + "\n"


def read_wheel(path: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    with zipfile.ZipFile(path) as z:
        cities: dict[str, Any] = json.loads(z.read(CITIES))
        us_states: dict[str, Any] = json.loads(z.read(US_STATES))
    return cities, us_states


def main() -> None:
    cities, us_states = read_wheel(WHEEL)
    doc = build(cities, us_states)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(dumps(doc), encoding="utf-8")
    tsgen.write(ZONE_PLACES_TS, zone_places_ts(doc))
    print(f"cities: {doc['meta']['count']} rows, {len(doc['zones'])} zones -> {OUT}")
