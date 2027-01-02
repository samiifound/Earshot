"""What is known about each model of earbuds, going by its Bluetooth name.

Earshot is made for the realme Buds Air 7. Other models speak the same language, but they have fewer
or other settings, so for those the pages show what the buds report and what features.py lists.
"""

import re
from collections.abc import Iterable
from typing import NamedTuple

from buds_protocol import ANCMode
from features import BY_PRODUCT as FEATURES
from features import CODEC_OF
from touches import BY_PRODUCT

BRANDS = re.compile(r"\b(realme|dizo|oppo|oneplus|nord)\b", re.IGNORECASE)
KINDS = re.compile(r"buds|\benco\b|\bbullets\b|\bwireless\b", re.IGNORECASE)
AIR_7 = re.compile(r"\bbuds\s*air\s*7\b(?!\s*pro)", re.IGNORECASE)
# Their noise modes have other numbers; see NOISE_TABLES
OTHER_NOISE = re.compile(r"\b(oppo|oneplus|nord|enco|bullets)\b", re.IGNORECASE)
# CMF and Nothing speak another language. Their phones and watches have the same brand names.
NOTHING = re.compile(
    r"\b(cmf|nothing)\b.*\b(buds|ear|headphone|neckband)\b"
    r"|^ear \((2|stick)\)$|^(buds|neckband) pro$",
    re.IGNORECASE,
)
ONE_LEVEL = re.compile(r"\b(buds\s*t(200x?|300|500)|wireless\s*3)\b(?!\s*pro)", re.IGNORECASE)
NO_SMART = re.compile(r"\bbuds\s*(t310|n1)\b", re.IGNORECASE)

REFUSED = {
    re.compile(r"\bbuds\s*t310\b", re.IGNORECASE): {"inEar", "hiRes"},
    re.compile(r"\bbuds\s*t200x?\b", re.IGNORECASE): {"inEar"},
    re.compile(r"\benco\s*buds3\s*pro\b(?!\s*\+)", re.IGNORECASE): {"spatialAudio"},
}

# The settings of the Buds Air 7, by the names the pages use
USUAL = (
    "ancMode",
    "windNoise",
    "voiceEnhancement",
    "volumeEnhancer",
    "spatialAudio",
    "gameMode",
    "hiRes",
    "inEar",
    "autoAnswer",
    "dualEnabled",
)
NOT_OFFERED = ("gestures", "ancCycleMask")  # they only make sense once the buds report them
EXTRA_KEYS = (
    "bassBoost",
    "smartVolume",
    "conversation",
    "headGestures",
    "sleepPause",
    "findPhone",
    "lostAlert",
    "swiftPair",
    "beepVolume",
)

LEVELS = ("ANC_MILD", "ANC_MODERATE", "ANC_MAX", "ANC_SMART")
ALL_LEVELS = (*LEVELS, "ANC_ADAPTIVE")
# CMF and Nothing models that don't have all four of Mild, Moderate, Max and Adaptive
NOTHING_LEVELS = {
    "B185": ("ANC_ADAPTIVE",),  # CMF Buds 2a
    "B193": ("ANC_ADAPTIVE",),  # CMF Buds Neo
    "B168": ("ANC_ADAPTIVE",),  # CMF Buds
    "B163": LEVELS[:3],  # CMF Buds Pro
    "B181": ("ANC_MILD", "ANC_MAX"),  # Nothing ear (1)
}


def is_supported(name: str) -> bool:
    return bool(
        (BRANDS.search(name) and KINDS.search(name)) or AIR_7.search(name) or is_nothing(name)
    )


def is_nothing(name: str | None) -> bool:
    return bool(NOTHING.search(name or ""))


def nothing_switches(product: str | None) -> list[str]:
    """The switches of a CMF or Nothing model, as the protocol calls them."""
    names = {
        "gameMode": "game_mode",
        "inEar": "in_ear",
        "bassBoost": "bass_boost",
        "spatialAudio": "spatial_audio",
    }
    listed = FEATURES.get(product or "", frozenset())
    return [name for key, name in names.items() if key in listed]


def is_air_7(name: str | None) -> bool:
    return bool(AIR_7.search(name or ""))


def uses_serial(name: str | None) -> bool:
    """Many realme buds use the general serial channel. OPPO and OnePlus have their own."""
    return not is_air_7(name) and not OTHER_NOISE.search(name or "")


class NoiseTable(NamedTuple):
    """How OPPO and OnePlus buds number their noise modes. Each number is a bit in a mask."""

    write: dict[str, int]
    read: dict[int, str]  # they often report another bit than the one that was sent
    cycle: dict[int, int]  # a bit of ancCycleMask on the pages, and the one on the buds


_LEVELLED = NoiseTable(
    write={
        "OFF": 0,
        "TRANSPARENCY": 2,
        "ANC_MAX": 4,
        "ANC_MODERATE": 5,
        "ANC_MILD": 6,
        "ANC_SMART": 7,
    },
    read={
        0: "OFF",
        3: "OFF",
        1: "ANC_MAX",
        2: "TRANSPARENCY",
        8: "TRANSPARENCY",
        9: "TRANSPARENCY",
        4: "ANC_MAX",
        5: "ANC_MODERATE",
        6: "ANC_MILD",
        7: "ANC_SMART",
        11: "ANC_ADAPTIVE",
        12: "ANC_ADAPTIVE",
        13: "ANC_ADAPTIVE",
        14: "ANC_ADAPTIVE",
    },
    cycle={0x01: 0, 0x02: 2, 0x08: 1},
)
_ADAPTIVE = _LEVELLED._replace(write={**_LEVELLED.write, "ANC_ADAPTIVE": 11})
_TWO_LEVELS = _LEVELLED._replace(
    write={mode: bit for mode, bit in _LEVELLED.write.items() if mode != "ANC_MODERATE"}
)
_PLAIN = NoiseTable(
    write={"ANC_MAX": 0, "OFF": 1, "TRANSPARENCY": 2},
    read={0: "ANC_MAX", 1: "OFF", 2: "TRANSPARENCY", 3: "TRANSPARENCY"},
    cycle={0x01: 1, 0x02: 2, 0x08: 0},
)
_EARLY = NoiseTable(
    write={"OFF": 0, "TRANSPARENCY": 1, "ANC_MILD": 2, "ANC_MAX": 3},
    read={0: "OFF", 1: "TRANSPARENCY", 2: "ANC_MILD", 3: "ANC_MAX", 4: "ANC_SMART"},
    cycle={},
)
_EARLY_SMART = _EARLY._replace(write={**_EARLY.write, "ANC_SMART": 4})

# By product id, which the buds report themselves. The names are only here for the reader.
NOISE_TABLES = {
    "062014": _LEVELLED,  # OnePlus Buds Pro 2
    "063014": _LEVELLED,  # OnePlus Buds Pro 2 Lite
    "063414": _LEVELLED,  # OnePlus Buds Pro 2R
    "063C14": _LEVELLED,  # OnePlus Buds 3
    "064014": _LEVELLED,  # OnePlus Buds Pro 3
    "064414": _LEVELLED,  # OnePlus Nord Buds 3 Pro
    "066414": _LEVELLED,  # OnePlus Buds Ace 3
    "066814": _LEVELLED,  # OnePlus Nord Buds 4 Pro
    "067014": _LEVELLED,  # OnePlus Nord Buds 4
    "063C10": _LEVELLED,  # OPPO Enco X2
    "065C10": _LEVELLED,  # OPPO Enco Air3 Pro
    "066010": _LEVELLED,  # OPPO Enco Free3
    "066810": _LEVELLED,  # OPPO Enco X3i
    "067410": _LEVELLED,  # OPPO Enco X3
    "067C10": _LEVELLED,  # OPPO Enco Air4 Pro
    "069C10": _LEVELLED,  # OPPO Enco R3 Pro
    "06C410": _LEVELLED,  # OPPO Enco Air5 Pro
    "06D810": _LEVELLED,  # OPPO Enco Air5
    "065414": _ADAPTIVE,  # OnePlus Buds 4
    "067814": _ADAPTIVE,  # OnePlus Buds Pro 4
    "068C10": _ADAPTIVE,  # OPPO Enco Free4
    "06C010": _ADAPTIVE,  # OPPO Enco Free4 Dynaudio
    "06BC10": _ADAPTIVE,  # OPPO Enco X3s
    "06EC10": _ADAPTIVE,  # OPPO Enco X4
    "067414": _TWO_LEVELS,  # OnePlus Flow Buds
    "06C810": _TWO_LEVELS,  # OPPO Enco Air5s
    "06E810": _TWO_LEVELS,  # OPPO Enco Air5s
    "050C14": _PLAIN,  # OnePlus Bullets Wireless Z2 ANC
    "062414": _PLAIN,  # OnePlus Nord Buds 2
    "062814": _PLAIN,  # OnePlus Buds Ace
    "064C14": _PLAIN,  # OnePlus Buds Ace 2
    "065014": _PLAIN,  # OnePlus Nord Buds 3
    "050C10": _PLAIN,  # OPPO Enco M33
    "062010": _PLAIN,  # OPPO Enco Free2
    "063810": _PLAIN,  # OPPO Enco Air2 Pro
    "064010": _PLAIN,  # OPPO Enco Free2i
    "065010": _PLAIN,  # OPPO Enco R Pro
    "069010": _PLAIN,  # OPPO Enco Air4
    "06A010": _PLAIN,  # OPPO Enco Buds3 Pro+
    "06F010": _PLAIN,  # OPPO Enco Air4s
    "061014": _EARLY,  # OnePlus Buds Z2
    "061410": _EARLY,  # OPPO Enco X
    "060C14": _EARLY_SMART,  # OnePlus Buds Pro
}


def noise_table(product: str | None) -> NoiseTable | None:
    return NOISE_TABLES.get(product or "")


def noise_levels(name: str | None, product: str | None = None) -> tuple[str, ...]:
    """Empty where the numbers of the modes aren't known: a wrong one could switch to any mode."""
    if table := noise_table(product):
        return tuple(mode for mode in ALL_LEVELS if mode in table.write)
    if is_nothing(name):
        if "ancMode" not in FEATURES.get(product or "", frozenset()):
            return ()
        return NOTHING_LEVELS.get(product, (*LEVELS[:3], "ANC_ADAPTIVE"))
    if OTHER_NOISE.search(name or ""):
        return ()
    if ONE_LEVEL.search(name or ""):
        return ("ANC_MAX",)
    if NO_SMART.search(name or ""):
        return LEVELS[:3]
    return LEVELS


def nearest(name: str | None, mode: ANCMode, product: str | None = None) -> ANCMode | None:
    """The mode to send for this one, or None if the buds shouldn't get any."""
    levels = noise_levels(name, product)
    if not levels:
        return None
    if not mode.is_anc or mode.name in levels:
        return mode
    return ANCMode.ANC_MAX if "ANC_MAX" in levels else ANCMode[levels[0]]


def _refuses(name: str | None) -> set[str]:
    """What these buds list among their settings, but refuse to change."""
    return next((given for pattern, given in REFUSED.items() if pattern.search(name or "")), set())


def extras(product: str | None) -> set[str]:
    """What this model has, and the Buds Air 7 doesn't."""
    return set(EXTRA_KEYS) & FEATURES.get(product or "", frozenset())


# The Buds Air 7 list a single tap too, but don't have it.
AIR_7_TOUCHES = {
    "double": [1, 6, 5, 4, 0],
    "triple": [6, 5, 11, 12, 4, 17, 0],
    "hold": [8, 4, 17, 0],
}


def touch_note(touch: str, action: int | None = None) -> str:
    """How a touch that worked, or an action that it refused, is kept among the settings."""
    return f"touch:{touch}" if action is None else f"touch:{touch}:{action}"


def touches(name: str | None, product: str | None) -> dict[str, list[int]] | None:
    """The touches of this model and what each can do, or None if nothing is known about it."""
    return AIR_7_TOUCHES if not name or is_air_7(name) else BY_PRODUCT.get(product)


def refused_touches(reported: set[str], refused: set[str]) -> dict[str, list[int] | None]:
    """What each touch didn't take. None for a touch that has refused twice and never worked."""
    found = {}
    for note in refused:
        if note.startswith("touch:"):
            _, touch, action = note.split(":")
            found.setdefault(touch, []).append(int(action))
    return {
        touch: actions if len(actions) < 2 or touch_note(touch) in reported else None
        for touch, actions in found.items()
    }


def for_pages(
    name: str | None,
    reported: set[str],
    product: str | None = None,
    trying: Iterable[str] = (),
    refused: Iterable[str] = (),
) -> dict:
    """What the pages show for these buds.

    has: the usual settings, or None for all of them. listed: the ones that show before the buds say
    anything about them. codec: what high-definition audio stands for. extras: the ones only other
    models have. trying: what the owner added on the Experimental features page. offer: what can be
    added there.
    """
    known = not name or is_air_7(name)
    levels = noise_levels(name, product)
    trying, refused = set(trying), set(refused)
    listed = FEATURES.get(product or "", frozenset()) - refused - _refuses(name)
    # nothing to go by yet, or nothing to leave out
    is_open = known or not (reported or listed or is_nothing(name))
    own = (reported & {*USUAL, *NOT_OFFERED}) - _refuses(name) | listed & set(USUAL)
    if not reported and touches(name, product):
        own.add("gestures")
    if is_open:
        own = set(USUAL)
    own_extras = extras(product) - refused
    if "beepVolume" in reported:
        own_extras.add("beepVolume")
    offer = [key for key in (*USUAL, *EXTRA_KEYS) if key not in own | own_extras]
    if not levels:
        offer = [key for key in offer if key != "ancMode"]
    if is_nothing(name):  # they can't be asked for anything else
        offer = []
    trying &= set(offer)
    return {
        "name": name,
        "product": product,
        "known": known,
        "levels": list(levels),
        "has": None if is_open else sorted(own | (trying & set(USUAL))),
        "listed": [] if known else sorted(listed),
        "codec": "LHDC" if known else CODEC_OF.get(product or ""),
        "extras": sorted(own_extras | (trying & set(EXTRA_KEYS))),
        "trying": sorted(trying),
        "offer": offer,
        "refused": sorted(refused & set(offer)),
        "touches": touches(name, product),
        "refusedTouches": refused_touches(reported, refused),
    }
