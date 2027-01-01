"""Estimates how long the earbuds will last from how fast they drain."""

import os
import time

import settings
from buds_protocol import ANCMode

RATED = {"anc": 100 / 7.5, "off": 100 / 13}  # % per hour, from realme's figures
SLOWEST, FASTEST = 4.0, 35.0
FOLDER = os.path.join(settings.LOCAL_APP_DATA, "RealmeBudsControl")
FILE = "battery_stats.json"


class BatteryEstimator:
    """Starts from the rated drain and learns the real one, with and without noise cancelling."""

    def __init__(self):
        self._rates = dict(RATED)
        for key, rate in settings.load(FILE, FOLDER).items():
            if key in RATED and isinstance(rate, (int, float)) and SLOWEST <= rate <= FASTEST:
                self._rates[key] = float(rate)
        self._reset()

    def _reset(self):
        self._since = None
        self._start_level = 0.0
        self._start_key = ""
        self._learned_drop = 0.0

    def update(self, connected: bool, battery: dict, mode: ANCMode) -> dict:
        """Returns the minutes left for each earbud, or None where that can't be known."""
        levels = {side: battery.get(side) for side in ("left", "right")}
        resting = [
            battery.get(f"{how}_{side}") for how in ("charging", "docked") for side in levels
        ]
        known = [level for level in levels.values() if level is not None]
        if not connected or not known or any(resting):
            self._reset()
            return {"left": None, "right": None}
        if not any(known):  # empty: nothing to learn from how long they last at zero
            return {side: None if level is None else 1 for side, level in levels.items()}
        rate = self._rate("off" if mode == ANCMode.OFF else "anc", sum(known) / len(known))
        return {
            side: None if level is None else max(1, round(level / rate * 60))
            for side, level in levels.items()
        }

    def _rate(self, key: str, level: float) -> float:
        now = time.monotonic()
        if self._since is None or self._start_key != key or level > self._start_level:
            self._reset()
            self._since, self._start_level, self._start_key = now, level, key

        drop = self._start_level - level
        hours = (now - self._since) / 3600
        if drop < 5 or hours < 0.25:
            return self._rates[key]

        measured = max(SLOWEST, min(FASTEST, drop / hours))
        rate = 0.65 * measured + 0.35 * self._rates[key]
        if drop - self._learned_drop >= 10:
            self._learned_drop = drop
            self._rates[key] = 0.3 * measured + 0.7 * self._rates[key]
            settings.save(FILE, {k: round(v, 3) for k, v in self._rates.items()}, FOLDER)
        return rate
