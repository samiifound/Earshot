"""Saves the equalizer, and applies it and the hearing profile through Equalizer APO."""

import os

import settings

BANDS_HZ = (60, 230, 910, 3600, 7500, 14000)
FLAT = [0.0] * len(BANDS_HZ)
PRESETS = {  # the same as EQ_PRESETS in state.js
    "Balanced": FLAT,
    "Bass Boost": [4.5, 3.0, 0.5, 0.0, 0.5, 1.0],
    "Serenade": [-1.0, 1.0, 3.0, 3.5, 2.0, 0.5],
    "Clear Vocals": [-2.0, -0.5, 2.5, 4.0, 2.5, 1.0],
    "Custom": FLAT,  # until there is a curve of your own
}
MAX_GAIN = 6.0
FILE = "eq_settings.json"
HEARING_HZ = (250, 500, 1000, 2000, 4000, 8000)

APO_PROGRAM = r"C:\Program Files\EqualizerAPO\EqualizerAPO.dll"
APO_DIR = r"C:\Program Files\EqualizerAPO\config"
APO_CONFIG = os.path.join(APO_DIR, "config.txt")
APO_FILE = "realme_buds_eq.txt"
APO_INCLUDE = f"Include: {APO_FILE}"


def has_equalizer_apo() -> bool:
    """Looks for the program, because uninstalling it leaves its config folder behind."""
    return os.path.exists(APO_PROGRAM)


def leave_equalizer_apo():
    """Takes Earshot's sound out of Equalizer APO, which stays on the PC without it."""
    try:
        with open(APO_CONFIG, encoding="utf-8", errors="surrogateescape", newline="") as f:
            config = f.read()
        kept = "".join(
            line for line in config.splitlines(keepends=True) if line.strip() != APO_INCLUDE
        )
        if kept != config:
            with open(APO_CONFIG, "w", encoding="utf-8", errors="surrogateescape", newline="") as f:
                f.write(kept)
        os.remove(os.path.join(APO_DIR, APO_FILE))
    except OSError as exc:  # usually because Equalizer APO was never used
        print(f"[Equalizer] {exc}")


def clean_gains(gains) -> list[float] | None:
    if not isinstance(gains, list) or len(gains) != len(BANDS_HZ):
        return None
    try:
        return [max(-MAX_GAIN, min(MAX_GAIN, float(gain))) for gain in gains]
    except (TypeError, ValueError):
        return None


def _curve(points: tuple, gains: list[float]) -> str:
    pairs = zip(points, gains, strict=True)
    return "GraphicEQ: " + "; ".join(f"{hz} {gain:.1f}" for hz, gain in pairs)


def _hearing_lines(hearing: dict) -> list[str]:
    """Each ear gets its own curve, only on the earbuds, and turned down so it can't distort."""
    loudest = max(*hearing["left"], *hearing["right"])
    return [
        "Device: Buds; buds; realme",
        f"Preamp: {-loudest:.1f} dB",
        "Channel: L",
        _curve(HEARING_HZ, hearing["left"]),
        "Channel: R",
        _curve(HEARING_HZ, hearing["right"]),
        "Channel: all",
        "Device: all",
    ]


class EqualizerBackend:
    def load_settings(self) -> dict:
        saved = settings.load(FILE)
        preset, gains = saved.get("preset"), clean_gains(saved.get("gains"))
        custom = clean_gains(saved.get("custom_gains"))
        if preset not in PRESETS or gains is None:
            return {"preset": "Balanced", "gains": list(FLAT), "custom_gains": custom}
        if custom is None and preset == "Custom":
            custom = list(gains)  # saved before custom_gains existed
        return {"preset": preset, "gains": gains, "custom_gains": custom}

    def save_settings(self, preset: str, gains: list[float], custom_gains: list[float] | None):
        settings.save(FILE, {"preset": preset, "gains": gains, "custom_gains": custom_gains})

    def apply(self, gains: list[float], hearing: dict | None = None) -> str:
        """Hands the sound to Equalizer APO. Returns the result as shown in the app."""
        if not has_equalizer_apo():
            return "Equalizer APO not detected"
        lines = ["# Written by Earshot", _curve(BANDS_HZ, gains)]
        if hearing:
            lines += _hearing_lines(hearing)
        try:
            with open(os.path.join(APO_DIR, APO_FILE), "w", encoding="utf-8") as f:
                f.write("\n".join(lines) + "\n")
            with open(APO_CONFIG, encoding="utf-8", errors="ignore") as f:
                config = f.read()
            if APO_INCLUDE not in config:
                gap = "\n" if config and not config.endswith("\n") else ""
                with open(APO_CONFIG, "a", encoding="utf-8") as f:
                    f.write(f"{gap}{APO_INCLUDE}\n")
        except PermissionError:
            return "Windows didn't allow writing to Equalizer APO's config folder"
        except OSError as exc:
            return f"Equalizer APO error: {exc}"
        return "Active via Equalizer APO"
