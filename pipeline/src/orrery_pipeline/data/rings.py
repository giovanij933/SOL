"""Where Saturn's ring texture sits: fit its radial strip to known ring radii.

The ring texture (Solar System Scope's ``8k_saturn_ring_alpha.png``) is a radial strip with
no stated scale. Its sharp features are matched to published radii and a linear map
``r = r0 + k·x`` (x in texels from the inner end) is fitted by least squares. The fit gives
the radii the strip spans, which the app needs to draw the rings at their true size.

Features are located near positions measured once from this texture (as fractions of its
width) and refined to a fraction of a texel; if a feature is not where it should be, or is
farther from the fitted line than its tolerance (75 km for sharp features: the B ring's
outer edge alone is non-circular by about ±70 km, from the Mimas 2:1 resonance), the fit
fails loudly instead of shipping a wrong scale. Features not used in the fit are predicted
from it and checked the same way.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

FeatureKind = Literal["fall", "rise", "dip", "peak"]

#: Ring radii (km) from the NASA NSSDCA planetary fact sheets, as tabulated in planetmapper
#: 1.14.1 (``planetmapper/data/rings.json``); NSSDCA itself is not reachable from the build
#: sandbox. Single-radius gap entries there are the gaps' inner edges (the Encke gap spans
#: about 133,420–133,740 km, the Keeler gap about 136,485–136,530 km).
RING_RADII_SOURCE = (
    "NASA NSSDCA planetary fact sheets (nssdc.gsfc.nasa.gov/planetary/planetfact.html), "
    "as tabulated in planetmapper 1.14.1 data/rings.json"
)


@dataclass(frozen=True)
class RingFeature:
    name: str
    radius_km: float
    kind: FeatureKind
    #: Where the feature is in this texture, as a fraction of its width (measured once).
    near: float
    #: Used in the fit (True) or only checked against it (False).
    fit: bool = True
    #: Largest acceptable distance from the fitted line (km).
    tolerance_km: float = 75.0


FEATURES: tuple[RingFeature, ...] = (
    RingFeature("B ring outer edge", 117_507.0, "fall", 0.6720),
    RingFeature("Encke gap inner edge", 133_410.0, "fall", 0.8940),
    RingFeature("Keeler gap", 136_487.0, "dip", 0.9365),
    RingFeature("A ring outer edge", 136_780.0, "fall", 0.9406),
    RingFeature("Maxwell ringlet", 87_491.0, "peak", 0.2537, fit=False),
    # A ramp over about 1,000 km in this texture, so only a loose check.
    RingFeature("C/B ring boundary", 91_975.0, "rise", 0.3160, fit=False, tolerance_km=250.0),
)

#: Half-width of each search window, as a fraction of the texture width.
WINDOW = 0.0025


@dataclass(frozen=True)
class RingFit:
    #: Radii (km) at the strip's inner end (texel coordinate 0) and outer end (width).
    inner_km: float
    outer_km: float
    km_per_texel: float
    #: (feature, measured texel position, residual km = fitted − published).
    residuals: tuple[tuple[RingFeature, float, float], ...]

    def radius(self, x: float) -> float:
        return self.inner_km + self.km_per_texel * x


def locate(alpha: Sequence[float], feature: RingFeature) -> float:
    """Texel-space position of `feature` (texel i spans [i, i+1); its centre is i + 0.5)."""
    w = len(alpha)
    lo = max(1, int((feature.near - WINDOW) * w))
    hi = min(w - 2, int((feature.near + WINDOW) * w) + 1)
    if hi <= lo:
        raise ValueError(f"{feature.name}: search window outside the texture")
    xs = range(lo, hi + 1)
    if feature.kind in ("dip", "peak"):
        sign = 1.0 if feature.kind == "dip" else -1.0
        i = min(xs, key=lambda x: sign * alpha[x])
        a, b, c = alpha[i - 1], alpha[i], alpha[i + 1]
        curv = a - 2 * b + c
        delta = 0.5 * (a - c) / curv if curv != 0 else 0.0
        return i + max(-0.5, min(0.5, delta)) + 0.5
    # Edges: steepest gradient, then the half-way crossing between the levels either side.
    sign = -1.0 if feature.kind == "fall" else 1.0
    i = max(xs, key=lambda x: sign * (alpha[x + 1] - alpha[x - 1]))
    n = max(3, round(12 * w / 8192))
    before = alpha[max(0, i - n) : i]
    after = alpha[i + 1 : i + 1 + n]
    if not before or not after:
        raise ValueError(f"{feature.name}: edge too close to the end of the texture")
    if feature.kind == "fall":
        top, bottom = max(before), min(after)
    else:
        top, bottom = max(after), min(before)
    mid = 0.5 * (top + bottom)
    for x in range(max(0, i - n), min(w - 1, i + n)):
        a, b = alpha[x], alpha[x + 1]
        if (a - mid) * (b - mid) <= 0 and a != b:
            return x + (a - mid) / (a - b) + 0.5
    raise ValueError(f"{feature.name}: no {feature.kind} found near {feature.near:.4f}")


def fit(alpha: Sequence[float], features: Sequence[RingFeature] = FEATURES) -> RingFit:
    """Least-squares radius map for a radial opacity profile (one value per texel)."""
    w = len(alpha)
    measured = [(f, locate(alpha, f)) for f in features]
    pts = [(x, f.radius_km) for f, x in measured if f.fit]
    if len(pts) < 2:
        raise ValueError("need at least two features to fit")
    n = len(pts)
    mx = sum(x for x, _ in pts) / n
    my = sum(r for _, r in pts) / n
    sxx = sum((x - mx) ** 2 for x, _ in pts)
    k = sum((x - mx) * (r - my) for x, r in pts) / sxx
    r0 = my - k * mx
    residuals = tuple((f, x, r0 + k * x - f.radius_km) for f, x in measured)
    for f, _, res in residuals:
        if abs(res) > f.tolerance_km:
            raise ValueError(
                f"ring fit rejected: {f.name} is {res:+.0f} km from the fitted line "
                f"(limit {f.tolerance_km:.0f} km); has the texture changed?"
            )
    return RingFit(r0, r0 + k * w, k, residuals)


def summary(result: RingFit) -> dict[str, object]:
    """JSON-friendly record of the fit for the texture manifest."""
    return {
        "radiiKm": [round(result.inner_km, 1), round(result.outer_km, 1)],
        "fit": {
            "method": "least-squares r = r0 + k·x over sharp features",
            "reference": RING_RADII_SOURCE,
            "kmPerTexel": round(result.km_per_texel, 4),
            "features": [
                {
                    "name": f.name,
                    "publishedKm": f.radius_km,
                    "texel": round(x, 2),
                    "residualKm": round(res, 1),
                    "usedInFit": f.fit,
                }
                for f, x, res in result.residuals
            ],
        },
    }
