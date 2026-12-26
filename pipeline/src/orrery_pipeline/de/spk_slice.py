"""Fetch the parts of a large remote SPK file that the pipeline needs, into a sparse copy.

JPL's satellite ephemerides are large (``jup365.bsp`` 1.1 GB, ``sat441.bsp`` 660 MB) and only
a few of their segments, over two centuries, are needed. An SPK is a DAF: a 1024-byte file
record, then summary records chained from it, each describing segments by their first and
last 8-byte word; a type 2 or 3 segment ends with four words (INIT, INTLEN, RSIZE, N) and
holds N records of RSIZE words, record k covering INIT + k·INTLEN. So the file record,
the comment and summary records, the trailers and the records over the wanted span are
fetched with HTTP range requests and written at their own offsets into a sparse file of
the original's length, which ``jplephem`` then reads as if it were whole.

Each slice is checked: every answer gives the file's pinned length, and every fetched
record's midpoint is where the trailer says. The ranges fetched and their SHA-256 are written
beside the copy (``<name>.slices.json``).
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import struct
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import requests

TIMEOUT_S = 120
RECORD = 1024
#: Largest single range request.
CHUNK = 32 << 20


@dataclass(frozen=True)
class Segment:
    start: float
    end: float
    target: int
    centre: int
    frame: int
    type: int
    first_word: int
    last_word: int


def _get(url: str, first: int, last: int, size: int) -> bytes:
    r = requests.get(url, headers={"Range": f"bytes={first}-{last}"}, timeout=TIMEOUT_S)
    r.raise_for_status()
    if r.status_code != 206 or len(r.content) != last - first + 1:
        raise RuntimeError(
            f"{url}: range {first}-{last} answered {r.status_code}, {len(r.content)} bytes"
        )
    # A sparse copy cannot be hashed whole: the file's length, in every answer, is checked.
    total = r.headers.get("Content-Range", "").rpartition("/")[2]
    if total != str(size):
        raise RuntimeError(f"{url} is {total} bytes, not the {size} pinned: has it changed?")
    return r.content


def parse_summaries(record: bytes, nd: int, ni: int) -> tuple[int, list[Segment]]:
    """The next summary record's number and the segments one summary record describes."""
    nxt, _prev, count = struct.unpack("<ddd", record[:24])
    size = nd + (ni + 1) // 2
    segments = []
    for i in range(int(count)):
        o = 24 + i * size * 8
        dc = struct.unpack(f"<{nd}d", record[o : o + nd * 8])
        ic = struct.unpack(f"<{ni}i", record[o + nd * 8 : o + nd * 8 + ni * 4])
        segments.append(Segment(dc[0], dc[1], ic[0], ic[1], ic[2], ic[3], ic[4], ic[5]))
    return int(nxt), segments


def fetch_slice(
    url: str,
    dest: Path,
    bodies: set[int],
    windows: list[tuple[float, float]],
    *,
    size: int,
) -> list[Segment]:
    """Write a sparse copy of `url` at `dest` holding `bodies` over `windows` (TDB s from J2000)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    ranges: list[dict[str, object]] = []
    fd = os.open(tmp, os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o644)
    try:

        def put(first: int, last: int) -> bytes:
            data = _get(url, first, last, size)
            os.pwrite(fd, data, first)
            ranges.append(
                {"first": first, "last": last, "sha256": hashlib.sha256(data).hexdigest()}
            )
            return data

        head = put(0, RECORD - 1)
        if head[:8] != b"DAF/SPK " or head[88:96] != b"LTL-IEEE":
            raise ValueError(f"{url}: not a little-endian SPK")
        nd, ni = struct.unpack("<ii", head[8:16])
        fward = struct.unpack("<i", head[76:80])[0]
        # The comment records, between the file record and the first summary record.
        if fward > 2:
            put(RECORD, (fward - 1) * RECORD - 1)
        segments: list[Segment] = []
        rec = fward
        while rec:
            # A summary record and the name record after it.
            data = put((rec - 1) * RECORD, (rec + 1) * RECORD - 1)
            rec, found = parse_summaries(data[:RECORD], nd, ni)
            segments.extend(found)
        jobs: list[tuple[int, int]] = []
        checks: list[tuple[Segment, int, float, float, int]] = []
        for seg in segments:
            if seg.target not in bodies:
                continue
            spans = [(a, b) for a, b in windows if b >= seg.start and a <= seg.end]
            if not spans:
                continue
            if seg.type not in (2, 3):
                raise ValueError(f"{url}: segment {seg.target} has type {seg.type}")
            tail = (seg.last_word - 4) * 8
            init, intlen, rsize_f, n_f = struct.unpack("<4d", put(tail, tail + 31))
            rsize, n = int(rsize_f), int(n_f)
            for a, b in spans:
                k0 = max(0, int((max(a, seg.start) - init) // intlen) - 1)
                k1 = min(n - 1, int((min(b, seg.end) - init) // intlen) + 1)
                first = (seg.first_word - 1 + k0 * rsize) * 8
                last = (seg.first_word - 1 + (k1 + 1) * rsize) * 8 - 1
                jobs.extend((x, min(last, x + CHUNK - 1)) for x in range(first, last + 1, CHUNK))
                checks.extend((seg, k, init, intlen, rsize) for k in range(k0, k1 + 1))
        with ThreadPoolExecutor(8) as pool:
            for (first, last), data in zip(
                jobs, pool.map(lambda j: _get(url, j[0], j[1], size), jobs), strict=True
            ):
                os.pwrite(fd, data, first)
                ranges.append(
                    {"first": first, "last": last, "sha256": hashlib.sha256(data).hexdigest()}
                )
        # Every record fetched starts with its midpoint, where the trailer puts it.
        for seg, k, init, intlen, rsize in checks:
            mid = struct.unpack("<d", os.pread(fd, 8, (seg.first_word - 1 + k * rsize) * 8))[0]
            if abs(mid - (init + (k + 0.5) * intlen)) > 1e-3:
                raise ValueError(f"{url}: segment {seg.target} record {k} midpoint {mid}")
        os.ftruncate(fd, size)
    finally:
        os.close(fd)
    tmp.replace(dest)
    dest.with_name(dest.name + ".slices.json").write_text(
        json.dumps(
            {
                "url": url,
                "fetched": dt.date.today().isoformat(),
                "bodies": sorted(bodies),
                "windows": windows,
                "size": size,
                "ranges": ranges,
            },
            indent=1,
        )
        + "\n"
    )
    got = sum(int(str(r["last"])) - int(str(r["first"])) + 1 for r in ranges)
    print(f"wrote {dest.name}: {got / 1e6:.1f} MB of {size / 1e6:.0f} MB")
    return segments
