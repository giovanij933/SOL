"""The WMM reader: row order, the m = 0 rule and NOAA's test-value layout."""

from __future__ import annotations

from pathlib import Path

import pytest

from orrery_pipeline.tables import wmm


def _cof(rows: list[str]) -> str:
    return (
        "    2025.0            WMM-2025     11/13/2024\n" + "\n".join(rows) + "\n" + "9" * 48 + "\n"
    )


def _rows(n_max: int) -> list[str]:
    return [
        f"{n:3d}{m:3d}  {1.0:10.1f}{0.0 if m == 0 else 2.0:10.1f}{0.1:10.1f}{0.0 if m == 0 else 0.2:10.1f}"
        for n in range(1, n_max + 1)
        for m in range(n + 1)
    ]


def test_reads_rows_in_order(tmp_path: Path) -> None:
    p = tmp_path / "a.COF"
    p.write_text(_cof(_rows(wmm.N_MAX)))
    epoch, name, rows = wmm.read_cof(p)
    assert (epoch, name) == (2025.0, "WMM-2025")
    assert len(rows) == wmm.N_MAX * (wmm.N_MAX + 3) // 2
    assert rows[0] == (1, 0, 1.0, 0.0, 0.1, 0.0)
    assert rows[1] == (1, 1, 1.0, 2.0, 0.1, 0.2)


def test_refuses_missing_or_shuffled_rows(tmp_path: Path) -> None:
    rows = _rows(wmm.N_MAX)
    p = tmp_path / "a.COF"
    p.write_text(_cof(rows[:-1]))
    with pytest.raises(ValueError, match="in order"):
        wmm.read_cof(p)
    rows[1], rows[2] = rows[2], rows[1]
    p.write_text(_cof(rows))
    with pytest.raises(ValueError, match="in order"):
        wmm.read_cof(p)


def test_refuses_h_for_m_zero(tmp_path: Path) -> None:
    rows = _rows(wmm.N_MAX)
    rows[0] = f"{1:3d}{0:3d}  {1.0:10.1f}{3.0:10.1f}{0.1:10.1f}{0.0:10.1f}"
    p = tmp_path / "a.COF"
    p.write_text(_cof(rows))
    with pytest.raises(ValueError, match="m = 0"):
        wmm.read_cof(p)


def test_test_values_layout(tmp_path: Path) -> None:
    p = tmp_path / "t.txt"
    line = " ".join(str(float(k)) for k in range(18))
    p.write_text(f"# a comment\n\n{line}\n")
    (row,) = wmm.read_test_values(p)
    assert row["year"] == 0.0 and row["latDeg"] == 2.0 and row["declDotDegPerYear"] == 11.0
    p.write_text("1 2 3\n")
    with pytest.raises(ValueError, match="3 fields"):
        wmm.read_test_values(p)
