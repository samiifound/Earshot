"""Walk-away lock: locks Windows when the earbuds go out of range.

A disconnect alone never locks the PC. All of these must also hold:
  - the buds were not in the case and not nearly empty
  - nobody touches the mouse or keyboard after the disconnect
  - Windows itself agrees the buds are gone, and Bluetooth is still on
  - the on-screen countdown runs out
"""

import ctypes
import threading
import time
from collections.abc import Callable
from ctypes import wintypes

import settings

FILE = "walk_lock.json"
DELAYS = (5, 10, 20)  # countdown choices, seconds
DEFAULT_DELAY = 10
IDLE_SECONDS = 20.0  # no input for this long before the countdown starts
LINK_SETTLE_SECONDS = 15.0  # Windows can take a moment to notice a lost link
EMPTY_PCT = 5

CONNECTED, GONE, RADIO_OFF, UNKNOWN = "connected", "gone", "radio_off", "unknown"


class _LastInputInfo(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]


class _FindRadioParams(ctypes.Structure):
    _fields_ = [("dwSize", wintypes.DWORD)]


class _DeviceInfo(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("Address", ctypes.c_uint64),
        ("ulClassofDevice", wintypes.ULONG),
        ("fConnected", wintypes.BOOL),
        ("fRemembered", wintypes.BOOL),
        ("fAuthenticated", wintypes.BOOL),
        ("stLastSeen", wintypes.WORD * 8),
        ("stLastUsed", wintypes.WORD * 8),
        ("szName", ctypes.c_wchar * 248),
    ]


def last_input_tick() -> int:
    """Tick count (ms) of the last mouse or keyboard input."""
    info = _LastInputInfo()
    info.cbSize = ctypes.sizeof(info)
    ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info))
    return info.dwTime


def idle_seconds() -> float:
    now = ctypes.windll.kernel32.GetTickCount() & 0xFFFFFFFF
    return ((now - last_input_tick()) & 0xFFFFFFFF) / 1000.0


def lock_windows() -> bool:
    return bool(ctypes.windll.user32.LockWorkStation())


def _load_bluetooth_api():
    api = ctypes.WinDLL("bthprops.cpl")
    api.BluetoothFindFirstRadio.argtypes = [
        ctypes.POINTER(_FindRadioParams),
        ctypes.POINTER(wintypes.HANDLE),
    ]
    api.BluetoothFindFirstRadio.restype = wintypes.HANDLE
    api.BluetoothFindRadioClose.argtypes = [wintypes.HANDLE]
    api.BluetoothGetDeviceInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(_DeviceInfo)]
    api.BluetoothGetDeviceInfo.restype = wintypes.DWORD
    kernel = ctypes.WinDLL("kernel32")
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    return api, kernel


_bt = None


def bluetooth_link_state(mac: str | None) -> str:
    """Asks Windows whether the paired device is connected. Sends nothing over the air."""
    global _bt
    try:
        address = int("".join(c for c in (mac or "") if c.isalnum()), 16)
        if _bt is None:
            _bt = _load_bluetooth_api()
        api, kernel = _bt
        params = _FindRadioParams(ctypes.sizeof(_FindRadioParams))
        radio = wintypes.HANDLE()
        finder = api.BluetoothFindFirstRadio(ctypes.byref(params), ctypes.byref(radio))
        if not finder:
            return RADIO_OFF
        try:
            info = _DeviceInfo()
            info.dwSize = ctypes.sizeof(info)
            info.Address = address
            if api.BluetoothGetDeviceInfo(radio, ctypes.byref(info)) != 0:
                return UNKNOWN
            return CONNECTED if info.fConnected else GONE
        finally:
            api.BluetoothFindRadioClose(finder)
            kernel.CloseHandle(radio)
    except Exception as exc:
        print(f"[WalkLock] Bluetooth state unavailable: {exc}")
        return UNKNOWN


def should_ignore(battery: dict) -> str | None:
    """Returns why a disconnect is not a walk-away, or None if it could be one."""
    levels = {s: battery.get(s) for s in ("left", "right", "case")}
    if all(v is None for v in levels.values()):
        return None  # no battery report yet, so nothing to rule out
    out = [
        levels[s]
        for s in ("left", "right")
        if levels[s] is not None
        and not battery.get(f"charging_{s}")
        and not battery.get(f"docked_{s}")
    ]
    if not out:
        return "buds are in the case"
    if max(out) <= EMPTY_PCT:
        return "buds ran out of battery"
    return None


class WalkAwayLock:
    def __init__(
        self,
        link_state: Callable[[], str],
        settings_dir: str = settings.FOLDER,
        last_input: Callable[[], int] = last_input_tick,
        idle: Callable[[], float] = idle_seconds,
        lock: Callable[[], bool] = lock_windows,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self._settings_dir = settings_dir
        self._link_state = link_state
        self._last_input = last_input
        self._idle = idle
        self._lock_pc = lock
        self._clock = clock
        self._sleep = sleep
        self.on_show: Callable[[int], None] = lambda seconds: None
        self.on_hide: Callable[[], None] = lambda: None
        self._was_connected = False
        self._stopped = False
        self._watch = 0  # bumping this cancels the watch in progress
        self._guard = threading.Lock()
        saved = settings.load(FILE, settings_dir)
        self.enabled = saved.get("enabled") is True
        self.delay = saved["delay"] if saved.get("delay") in DELAYS else DEFAULT_DELAY

    def _save(self) -> bool:
        data = {"enabled": self.enabled, "delay": self.delay}
        return settings.save(FILE, data, self._settings_dir)

    def set_enabled(self, enabled: bool) -> bool:
        self.enabled = enabled
        if not enabled:
            self.cancel()
        return self._save()

    def set_delay(self, seconds: int) -> bool:
        if seconds not in DELAYS:
            return False
        self.delay = seconds
        return self._save()

    def cancel(self):
        with self._guard:
            self._watch += 1

    def stop(self):
        """Call before the app closes its own connection, so quitting never locks the PC."""
        self._stopped = True
        self.cancel()

    def on_connection(self, connected: bool, battery: dict):
        if connected:
            self._was_connected = True
            self.cancel()
            return
        was_connected, self._was_connected = self._was_connected, False
        if self._stopped or not self.enabled or not was_connected:
            return
        reason = should_ignore(battery)
        if reason:
            print(f"[WalkLock] Not locking: {reason}")
            return
        with self._guard:
            self._watch += 1
            token = self._watch
        threading.Thread(target=self._run, args=(token, self._last_input()), daemon=True).start()

    def _run(self, token: int, input_at_drop: int):
        try:
            print(f"[WalkLock] {self._watch_and_lock(token, input_at_drop)}")
        except Exception as exc:
            print(f"[WalkLock] Stopped: {exc}")

    def _watch_and_lock(self, token: int, input_at_drop: int) -> str:
        def interrupted() -> str | None:
            if token != self._watch:
                return "Cancelled"
            if self._last_input() != input_at_drop:
                return "Not locking: someone is using the PC"
            return None

        while self._idle() < IDLE_SECONDS:
            why = interrupted()
            if why:
                return why
            self._sleep(0.25)

        settle_until = self._clock() + LINK_SETTLE_SECONDS
        while True:
            why = interrupted()
            if why:
                return why
            link = self._link_state()
            if link == RADIO_OFF:
                return "Not locking: Bluetooth is off"
            if link != CONNECTED:
                break
            if self._clock() >= settle_until:
                return "Not locking: buds are still connected to Windows"
            self._sleep(0.5)

        seconds = self.delay
        self.on_show(seconds)
        try:
            deadline = self._clock() + seconds
            next_link_check = self._clock() + 1.0
            while self._clock() < deadline:
                why = interrupted()
                if why:
                    return why
                if self._clock() >= next_link_check:
                    next_link_check = self._clock() + 1.0
                    if self._link_state() in (CONNECTED, RADIO_OFF):
                        return "Not locking: buds are back or Bluetooth is off"
                self._sleep(0.1)
            why = interrupted()
            if why:
                return why
            return "Locked" if self._lock_pc() else "Windows refused to lock"
        finally:
            self.on_hide()
