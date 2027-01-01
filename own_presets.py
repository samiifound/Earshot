"""The equalizer presets someone saved. OwnPresets.java does the same on the phone."""

import settings
from ui.eq_backend import PRESETS, clean_gains

FILE = "eq_presets.json"
MOST, LONGEST_NAME = 12, 20


def clean(presets) -> list[dict]:
    kept, names = [], {name.lower() for name in PRESETS}
    for preset in presets if isinstance(presets, list) else []:
        if not isinstance(preset, dict):
            continue
        name = str(preset.get("name", "")).strip()[:LONGEST_NAME]
        gains = clean_gains(preset.get("gains"))
        if name and gains and name.lower() not in names:
            names.add(name.lower())
            kept.append({"name": name, "gains": gains})
    return kept[:MOST]


def load() -> list[dict]:
    return clean(settings.load(FILE).get("presets"))


def save(presets: list[dict]):
    settings.save(FILE, {"presets": presets})
