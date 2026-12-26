"""MPCORB elements of catalogue bodies that have JPL positions, encoded as the belts are.

The belts (data/belts.py) leave out the bodies the catalogue draws itself, but those are the
ones with independent positions to measure the belts' method against: Ceres, Pallas, Juno and
Vesta (main belt) and Bennu (near-Earth) against Horizons small-body integrations
(horizons/smallBodies.json, 2020–2030), and Pluto (trans-Neptunian) against DE440
(de440/barycentric.json, 1900–2100). Their records come from the same file and epoch as the
shipped tiers and go through the same encoder, so the app's tests measure quantisation and
two-body propagation together. The unquantised elements ride along (degrees, au), to
measure the quantisation alone.

Output: tests/fixtures/belts/reference.json
"""

from __future__ import annotations

import base64

from ..data.belts import (
    CLASS_NAMES,
    catalogue_numbers,
    classify,
    encode,
    read_mpcorb,
    standard_epoch,
    unpack_epoch,
)
from .common import meta, write_fixture

REFERENCE_IDS = ("ceres", "pallas", "juno", "vesta", "bennu", "pluto")


def main() -> None:
    number_of = {cid: num for num, cid in catalogue_numbers().items()}
    missing = [cid for cid in REFERENCE_IDS if cid not in number_of]
    if missing:
        raise ValueError(f"no '(N) Name' designation in the catalogue for {missing}")
    wanted = {number_of[cid]: cid for cid in REFERENCE_IDS}
    _, everything = read_mpcorb()
    code = standard_epoch(everything)
    found = {wanted[o.number]: o for o in everything if o.number in wanted}
    missing = [cid for cid in REFERENCE_IDS if cid not in found]
    if missing:
        raise ValueError(f"not in MPCORB: {missing}")
    orbits = [found[cid] for cid in REFERENCE_IDS]
    off = [cid for cid, o in zip(REFERENCE_IDS, orbits, strict=True) if o.epoch != code]
    if off:
        raise ValueError(f"not at the standard epoch {code}: {off}")
    epoch = unpack_epoch(code)
    write_fixture(
        "belts/reference.json",
        {
            "meta": meta(
                "belts_reference.py",
                "Minor Planet Center, MPCORB.DAT (free use with attribution)",
                note="Heliocentric osculating elements, ecliptic J2000, at the MPC's standard epoch (JD TT); data is an ORBL file (data/belts.py).",
            ),
            "epochJdTt": epoch,
            "ids": list(REFERENCE_IDS),
            "numbers": [o.number for o in orbits],
            "classes": [CLASS_NAMES[classify(o.a_au, o.e, o.i_deg)] for o in orbits],
            "elements": [
                {
                    "aAu": o.a_au,
                    "e": o.e,
                    "iDeg": o.i_deg,
                    "nodeDeg": o.node_deg,
                    "periDeg": o.peri_deg,
                    "mDeg": o.m_deg,
                    "h": o.h,
                }
                for o in orbits
            ],
            "data": base64.b64encode(encode(orbits, epoch)).decode("ascii"),
        },
    )
