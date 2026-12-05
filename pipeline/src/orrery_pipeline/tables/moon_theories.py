"""Generate TypeScript data for the analytic satellite theories from their C sources.

Sources (Johannes Gajdosik's MIT-licensed C implementations, as shipped in Stellarium):
- TASS 1.7  (Vienne & Duriez 1995)  Saturn I–VIII
- GUST86    (Laskar & Jacobson 1987) Uranus I–V
- MarsSat   (Lainey, Dehant & Pätzold 2007) Phobos, Deimos

The coefficient tables are copied *textually* (the decimal literals are kept verbatim, so
TypeScript parses exactly the same doubles as the C compiler). GUST86's element function is
straight-line C arithmetic; it is translated mechanically (cos/sin/fmod/M_PI → Math.*).
The evaluation algorithms are hand-written in src/ephemeris/moons/*.ts and checked against
the compiled C (fixtures/moons_reference.py).
"""

from __future__ import annotations

import re
from pathlib import Path

from ..paths import RAW_DIR, SRC_DIR
from ..tsgen import header, write

C_DIR = RAW_DIR / "planetsephems"
OUT = SRC_DIR / "ephemeris" / "moons" / "generated"
NUM = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"


def _strip_comments(src: str) -> str:
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return re.sub(r"//[^\n]*", "", src)


def _arrays(src: str, struct: str) -> dict[str, str]:
    """name → body text for every ``static const struct <struct> NAME[N] = { … };``."""
    pat = re.compile(
        rf"static\s+const\s+struct\s+{struct}\s+(\w+)\s*\[\s*\d*\s*\]\s*=\s*\{{(.*?)\n\}};",
        re.S,
    )
    return {m[1]: m[2] for m in pat.finditer(src)}


def _nums(text: str) -> list[str]:
    return re.findall(NUM, text)


def _ts_num(lit: str) -> str:
    """C literal → TS literal with the same value (normalise '.5' and '5.' forms)."""
    s = lit
    if s.startswith("."):
        s = "0" + s
    elif s.startswith("-."):
        s = "-0" + s[1:]
    s = re.sub(r"\.(?=$|[eE])", "", s)
    return s


def tass17() -> str:
    src = _strip_comments((C_DIR / "tass17.c").read_text())
    terms = _arrays(src, "Tass17Term")
    multis = _arrays(src, "Tass17MultiTerm")
    bodies_m = re.search(
        r"static const struct Tass17Body tass17bodies\[8\]\s*=\s*\{(.*?)\n\};", src, re.S
    )
    assert bodies_m
    body_re = re.compile(
        r'\{\s*"(\w+)",\s*(' + NUM + r"),\s*(" + NUM + r"),\s*\{([^}]*)\},\s*\{(.*?)\}\s*\}",
        re.S,
    )
    lines = [
        header(
            "TASS 1.7 (Vienne & Duriez 1995), C implementation by J. Gajdosik (Stellarium)",
            "MIT (implementation); theory published in A&A 297, 588",
            "src/orrery_pipeline/tables/moon_theories.py",
        ),
        "/** One multi-term: integer multipliers of the 7 mean longitudes, then terms as",
        " *  flattened [amplitude, phase, frequency] triplets (t = JD(TT) − 2444240). */",
        "export interface Tass17MultiTerm {",
        "  readonly k: readonly number[];",
        "  readonly terms: readonly number[];",
        "}",
        "export interface Tass17Body {",
        "  readonly name: string;",
        "  /** GM of Saturn + satellite in AU³/day². */",
        "  readonly mu: number;",
        "  /** Mean mean motion, rad/day. */",
        "  readonly aam: number;",
        "  /** Constant parts of the six elements. */",
        "  readonly s0: readonly number[];",
        "  /** Series for n, λ, (k,h) and (q,p). */",
        "  readonly series: readonly (readonly Tass17MultiTerm[])[];",
        "}",
        "",
        "export const TASS17_BODIES: readonly Tass17Body[] = [",
    ]
    count = 0
    for bm in body_re.finditer(bodies_m[1]):
        name, mu, aam, s0, series_txt = bm[1], bm[2], bm[3], bm[4], bm[5]
        lines.append("  {")
        lines.append(f"    name: '{name.capitalize()}',")
        lines.append(f"    mu: {_ts_num(mu)},")
        lines.append(f"    aam: {_ts_num(aam)},")
        lines.append(f"    s0: [{', '.join(_ts_num(x) for x in _nums(s0))}],")
        lines.append("    series: [")
        series_found = list(re.finditer(r"\{\s*(\d+)\s*,\s*(\w+)\s*\}", series_txt))
        assert len(series_found) == 4, (name, len(series_found))
        for sm in series_found:
            n_multi, multi_name = int(sm[1]), sm[2]
            entries = re.findall(r"\{\{([^}]*)\},\s*(\d+)\s*,\s*(\w+)\s*\}", multis[multi_name])
            assert len(entries) == n_multi, (multi_name, len(entries), n_multi)
            lines.append("      [")
            for ks, n_terms, term_name in entries:
                k = [int(x) for x in ks.split(",")]
                assert len(k) == 8 and k[7] == 0, (multi_name, k)
                nums = _nums(terms[term_name])
                assert len(nums) == 3 * int(n_terms), (term_name, len(nums), n_terms)
                lines.append(
                    f"        {{ k: [{', '.join(str(x) for x in k[:7])}], terms: "
                    f"[{', '.join(_ts_num(x) for x in nums)}] }},"
                )
            lines.append("      ],")
        lines.append("    ],")
        lines.append("  },")
        count += 1
    assert count == 8, count
    lines.append("];")
    mat = re.search(r"TASS17toVSOP87\[9\]\s*=\s*\{([^}]*)\}", src)
    assert mat
    lines.append("")
    lines.append(
        "/** Rotation from the TASS reference frame to VSOP87 (ecliptic and equinox J2000). */"
    )
    lines.append(
        f"export const TASS17_TO_VSOP87: readonly number[] = [{', '.join(_ts_num(x) for x in _nums(mat[1]))}];"
    )
    return "\n".join(lines) + "\n"


def _c_expr_to_ts(expr: str) -> str:
    expr = re.sub(r"\bfmod\(([^,]+),\s*([^)]+)\)", r"((\1) % (\2))", expr)
    expr = re.sub(r"\b(cos|sin)\(", r"Math.\1(", expr)
    expr = expr.replace("M_PI", "Math.PI")
    expr = re.sub(NUM, lambda m: _ts_num(m[0]) if re.match(r"[-+]?[.\d]", m[0]) else m[0], expr)
    return expr


def gust86() -> str:
    src = _strip_comments((C_DIR / "gust86.c").read_text())

    def const_array(name: str) -> str:
        m = re.search(rf"const double {name}\[5\]\s*=\s*\{{(.*?)\}};", src, re.S)
        assert m, name
        items = [_c_expr_to_ts(x.strip()) for x in m[1].split(",")]
        assert len(items) == 5, (name, items)
        return f"const {name.upper()} = [{', '.join(items)}];"

    body = re.search(r"void CalcGust86Elem\([^)]*\)\s*\{(.*?)\n\}", src, re.S)
    assert body
    stmts = re.findall(r"(elem\[\d\*6\+\d\])\s*=\s*(.*?);", body[1], re.S)
    assert len(stmts) == 30, len(stmts)
    rmu = re.search(r"gust86_rmu\[5\]\s*=\s*\{([^}]*)\}", src)
    mat = re.search(r"GUST86toVsop87\[9\]\s*=\s*\{([^}]*)\}", src)
    assert rmu and mat
    out = [
        header(
            "GUST86 (Laskar & Jacobson 1987), C implementation by J. Gajdosik (Stellarium)",
            "MIT (implementation); theory published in A&A 188, 212",
            "src/orrery_pipeline/tables/moon_theories.py",
        ),
        "/* Mechanically translated from CalcGust86Elem() in gust86.c. Do not edit. */",
        "",
        const_array("fqn"),
        const_array("fqe"),
        const_array("fqi"),
        const_array("phn"),
        const_array("phe"),
        const_array("phi"),
        "",
        "/** GM of Uranus + satellite, AU³/day² (Miranda, Ariel, Umbriel, Titania, Oberon). */",
        f"export const GUST86_RMU: readonly number[] = [{', '.join(_ts_num(x) for x in _nums(rmu[1]))}];",
        "/** Rotation from the GUST86 frame to VSOP87 (ecliptic and equinox J2000). */",
        f"export const GUST86_TO_VSOP87: readonly number[] = [{', '.join(_ts_num(x) for x in _nums(mat[1]))}];",
        "",
        "/**",
        " * Elements (n, λ, k, h, q, p) of the five satellites, flattened 5×6,",
        " * at t = JD(TT) − 2444239.5 days.",
        " */",
        "export function gust86Elements(t: number, elem: number[]): void {",
        "  const an: number[] = [];",
        "  const ae: number[] = [];",
        "  const ai: number[] = [];",
        "  for (let i = 0; i < 5; i++) {",
        "    an[i] = (FQN[i]! * t + PHN[i]!) % (2 * Math.PI);",
        "    ae[i] = (FQE[i]! * t + PHE[i]!) % (2 * Math.PI);",
        "    ai[i] = (FQI[i]! * t + PHI[i]!) % (2 * Math.PI);",
        "  }",
    ]
    for lhs, rhs in stmts:
        idx = re.match(r"elem\[(\d)\*6\+(\d)\]", lhs)
        assert idx
        flat = int(idx[1]) * 6 + int(idx[2])
        rhs_ts = re.sub(r"\ban\[(\d)\]", r"an[\1]!", _c_expr_to_ts(" ".join(rhs.split())))
        rhs_ts = re.sub(r"\bae\[(\d)\]", r"ae[\1]!", rhs_ts)
        rhs_ts = re.sub(r"\bai\[(\d)\]", r"ai[\1]!", rhs_ts)
        out.append(f"  elem[{flat}] = {rhs_ts};")
    out.append("}")
    return "\n".join(out) + "\n"


def marssat() -> str:
    src = _strip_comments((C_DIR / "marssat.c").read_text())
    terms = _arrays(src, "MarsSatTerm")
    bodies = re.search(r"mars_sat_bodies\[2\]\s*=\s*\{(.*?)\n\};", src, re.S)
    assert bodies
    body_re = re.compile(
        r'\{\s*"(\w+)",\s*(' + NUM + r"),\s*(" + NUM + r"),\s*(" + NUM + r"),\s*\{([^}]*)\},"
        r"\s*\{(.*?)\}\s*\}",
        re.S,
    )
    out = [
        header(
            "Ephemerides of the Martian satellites v1.0 (Lainey, Dehant & Pätzold 2007), "
            "C implementation by J. Gajdosik (Stellarium)",
            "MIT (implementation); the theory's author has not stated redistribution terms "
            "(see CREDITS.md)",
            "src/orrery_pipeline/tables/moon_theories.py",
        ),
        "export interface MarsSatBody {",
        "  readonly name: string;",
        "  /** GM of Mars + satellite, AU³/day². */",
        "  readonly mu: number;",
        "  /** Mean longitude rate (rad/day) and its secular acceleration. */",
        "  readonly l: number;",
        "  readonly acc: number;",
        "  readonly constants: readonly number[];",
        "  /** Four lists of flattened [phase, frequency, amplitude] terms:",
        "   *  a and λ (cosine series), then (k,h) and (q,p) (cos/sin pairs). */",
        "  readonly lists: readonly (readonly number[])[];",
        "}",
        "",
        "export const MARSSAT_BODIES: readonly MarsSatBody[] = [",
    ]
    n = 0
    for bm in body_re.finditer(bodies[1]):
        name, mu, l_, acc, consts, lists_txt = bm[1], bm[2], bm[3], bm[4], bm[5], bm[6]
        out.append("  {")
        out.append(f"    name: '{name.capitalize()}',")
        out.append(f"    mu: {_ts_num(mu)},")
        out.append(f"    l: {_ts_num(l_)},")
        out.append(f"    acc: {_ts_num(acc)},")
        out.append(f"    constants: [{', '.join(_ts_num(x) for x in _nums(consts))}],")
        out.append("    lists: [")
        # The last entry's closing brace is consumed by body_re, so do not require it.
        found = re.findall(r"\{\s*(\w+)\s*,\s*(\d+)", lists_txt)
        assert len(found) == 4, (name, found)
        for list_name, size in found:
            nums = _nums(terms[list_name])
            assert len(nums) == 3 * int(size), (list_name, len(nums))
            out.append(f"      [{', '.join(_ts_num(x) for x in nums)}],")
        out.append("    ],")
        out.append("  },")
        n += 1
    assert n == 2
    out.append("];")
    mat = re.search(r"J2000_to_VSOP87\[9\]\s*=\s*\{([^}]*)\}", src)
    assert mat
    out.append("")
    out.append("/** Rotation from ICRF/J2000 equatorial to VSOP87 ecliptic, as used by MarsSat. */")
    out.append(
        f"export const MARSSAT_J2000_TO_VSOP87: readonly number[] = [{', '.join(_ts_num(x) for x in _nums(mat[1]))}];"
    )
    return "\n".join(out) + "\n"


def main() -> None:
    write(OUT / "tass17Data.ts", tass17())
    write(OUT / "gust86Data.ts", gust86())
    write(OUT / "marssatData.ts", marssat())


__all__ = ["Path", "main"]
