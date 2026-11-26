"""Finite-sample bound on accepted errors per calibration observation."""
from functools import lru_cache
from itertools import groupby
from math import isfinite, nextafter
from random import Random


def calibrate_threshold(observations, alpha):
    """Largest representable threshold satisfying (accepted errors + 1)/(N + 1).

    A negative threshold rejects every nonnegative risk score. With insufficient
    calibration observations even abstaining cannot certify the requested bound.
    """
    rows = sorted(observations)
    if not 0 < alpha < 1 or any(not isfinite(s) or not 0 <= s <= 1 for s, _ in rows):
        raise ValueError("Invalid calibration observations or risk policy")
    if 1 / (len(rows) + 1) > alpha:
        return -1.0
    errors = 0
    for score, group in groupby(rows, key=lambda pair: pair[0]):
        errors += sum(bool(label) for _, label in group)
        if (errors + 1) / (len(rows) + 1) > alpha:
            return nextafter(score, -float("inf"))
    return 1.0


@lru_cache(maxsize=1)
def replay_calibration():
    """Independent simulated scores/labels; no real-world calibration claim."""
    rng = Random(282701)
    rows = []
    for _ in range(5000):
        score = round(rng.random(), 4)
        probability = min(0.98, 2.5 * score * score)
        rows.append((score, rng.random() < probability))
    return tuple(rows)


@lru_cache(maxsize=64)
def replay_threshold(alpha):
    return calibrate_threshold(replay_calibration(), alpha)
