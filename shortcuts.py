"""Keyboard shortcuts that work in every app."""

import ctypes
import threading
from collections.abc import Callable
from ctypes import wintypes

import settings

FILE = "shortcuts.json"
ALT, CTRL, SHIFT = 1, 2, 4
NO_REPEAT = 0x4000
WM_HOTKEY, WM_APP = 0x0312, 0x8000
F1, F24 = 0x70, 0x87
DEFAULTS = {
    "noise": (CTRL | ALT, ord("N")),
    "battery": (CTRL | ALT, ord("B")),
    "open": (CTRL | ALT, ord("E")),
}


def clean(keys) -> tuple[int, int] | None:
    """(modifiers, key), or None if it would take over normal typing."""
    if not isinstance(keys, (list, tuple)) or len(keys) != 2:
        return None
    if not all(isinstance(n, int) and not isinstance(n, bool) for n in keys):
        return None
    held, key = keys
    if not 0 <= held <= 15 or not 0x08 <= key <= 0xFE:
        return None
    if not held & ~SHIFT and not F1 <= key <= F24:
        return None
    return held, key


class Shortcuts:
    def __init__(
        self,
        actions: dict[str, Callable[[], None]],
        on_change: Callable[[], None] = lambda: None,
        folder: str = settings.FOLDER,
    ):
        self._actions = actions
        self._on_change = on_change
        self._folder = folder
        saved = settings.load(FILE, folder)
        self.enabled = saved.get("enabled") is True
        kept = saved.get("keys") if isinstance(saved.get("keys"), dict) else {}
        self.keys = {name: clean(kept.get(name)) or keys for name, keys in DEFAULTS.items()}
        self.taken: list[str] = []  # another app already uses these
        self._paused = False
        self._thread_id = 0

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def _save(self) -> bool:
        self._apply()
        return settings.save(FILE, {"enabled": self.enabled, "keys": self.keys}, self._folder)

    def set_enabled(self, enabled: bool) -> bool:
        self.enabled = enabled
        return self._save()

    def set_keys(self, name: str, held: int, key: int) -> bool:
        """False if these keys can't be used, or are already in use here."""
        keys = clean((held, key))
        if name not in DEFAULTS or keys is None:
            return False
        if any(other == keys for at, other in self.keys.items() if at != name):
            return False
        self.keys[name] = keys
        return self._save()

    def pause(self, paused: bool):
        """While new keys are being chosen, the old ones shouldn't do anything."""
        self._paused = paused
        self._apply()

    def _apply(self):
        """Windows ties shortcuts to a thread, so the one that listens has to set them."""
        if self._thread_id:
            ctypes.windll.user32.PostThreadMessageW(self._thread_id, WM_APP, 0, 0)

    def _register(self, names: list[str]):
        user32 = ctypes.windll.user32
        for at in range(len(names)):
            user32.UnregisterHotKey(None, at)
        taken = []
        if self.enabled and not self._paused:
            for at, name in enumerate(names):
                held, key = self.keys[name]
                if not user32.RegisterHotKey(None, at, held | NO_REPEAT, key):
                    taken.append(name)
        if taken != self.taken:
            self.taken = taken
            self._on_change()

    def _run(self):
        user32 = ctypes.windll.user32
        message = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(message), None, 0, 0, 0)  # makes the message queue
        self._thread_id = ctypes.windll.kernel32.GetCurrentThreadId()
        names = list(DEFAULTS)
        self._register(names)
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            if message.message == WM_APP:
                self._register(names)
            elif message.message == WM_HOTKEY and message.wParam < len(names):
                action = self._actions[names[message.wParam]]
                threading.Thread(target=action, daemon=True).start()
