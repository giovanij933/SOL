"""The city table: alternate-name filtering, row layout and the one-city-per-line format."""

from __future__ import annotations

import json

from orrery_pipeline.data import cities


def test_fold_ignores_accents_and_case() -> None:
    assert cities.fold("São Paulo") == cities.fold("SAO PAULO") == "sao paulo"
    assert cities.fold("Köln") == "koln"
    assert cities.fold("Straße") == "strasse"


def test_other_names_keeps_capitalised_latin_names_only() -> None:
    alternates = [
        "MUC",  # airport code
        "München",
        "Muenchen",
        "Munchen",  # folds to München: a duplicate
        "myunikha",  # machine transliteration
        "Мюнхен",  # Cyrillic
        "Munich",  # the main name itself
        "Mn",  # too short
    ]
    assert cities.other_names("Munich", alternates) == ["München", "Muenchen"]


def test_build_rows_zones_and_regions() -> None:
    raw = {
        "1": {
            "geonameid": 1,
            "name": "Springfield",
            "latitude": 39.80172,
            "longitude": -89.64371,
            "countrycode": "US",
            "population": 114394,
            "timezone": "America/Chicago",
            "admin1code": "IL",
            "alternatenames": ["Springfield", "Sprinfield"],
        },
        "2": {
            "geonameid": 2,
            "name": "Vienna",
            "latitude": 48.20849,
            "longitude": 16.37208,
            "countrycode": "AT",
            "population": 1691468,
            "timezone": "Europe/Vienna",
            "admin1code": "09",
            "alternatenames": ["Wien", "VIE", "Vienne"],
        },
    }
    doc = cities.build(raw, {"IL": {"code": "IL", "name": "Illinois"}})
    assert doc["zones"] == ["America/Chicago", "Europe/Vienna"]
    assert doc["meta"]["count"] == 2
    assert doc["meta"]["fields"] == list(cities.FIELDS)
    # Grouped by country: AT before US.
    assert doc["cities"] == [
        ["Vienna", "AT", "", 48.208, 16.372, 1691468, 1, "Wien|Vienne"],
        # Below the population threshold: no other names.
        ["Springfield", "US", "Illinois", 39.802, -89.644, 114394, 0, ""],
    ]
    text = cities.dumps(doc)
    assert json.loads(text) == doc
    # One city per line, so a data update reads as a diff.
    assert '\n["Vienna",' in text and '\n["Springfield",' in text
