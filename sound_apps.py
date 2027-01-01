"""Asks Windows which apps are playing sound, and through what."""

import ctypes
import os
import sys
import uuid
from contextlib import contextmanager
from ctypes import wintypes

RENDER, MULTIMEDIA, CLSCTX_ALL = 0, 1, 23
QUIET = 0.0001  # peaks below this are silence

ENUMERATOR_CLASS = "BCDE0395-E52F-467C-8E3D-C4579291692E"
ENUMERATOR = "A95664D2-9614-4F35-A746-DE8DB63617E6"
METER = "C02216F6-8C67-4B5B-9D00-D008E73E0064"
SESSIONS = "77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"
VOLUME = "5CDF2C82-841E-4546-9722-0CF74078229A"
SESSION = "BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"
NOT_APPS = {"explorer.exe", "applicationframehost.exe", "textinputhost.exe", "systemsettings.exe"}
DEVICE_NAME = ("A45C254E-DF1C-4EFD-8020-67D146A850E0", 14)

_ole32 = ctypes.WinDLL("ole32")
_kernel32 = ctypes.WinDLL("kernel32")
_kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
_kernel32.OpenProcess.restype = wintypes.HANDLE
_kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
_kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE,
    wintypes.DWORD,
    wintypes.LPWSTR,
    ctypes.POINTER(wintypes.DWORD),
]


def _guid(text: str):
    return ctypes.create_string_buffer(uuid.UUID(text).bytes_le, 16)


class _PropertyKey(ctypes.Structure):
    _fields_ = [("group", ctypes.c_char * 16), ("number", wintypes.DWORD)]


class _PropertyValue(ctypes.Structure):
    _fields_ = [
        ("kind", ctypes.c_ushort),
        ("reserved", ctypes.c_ushort * 3),
        ("text", ctypes.c_wchar_p),
        ("rest", ctypes.c_void_p),
    ]


class _Com:
    """A COM object. Its methods are called by their place in the interface."""

    def __init__(self, pointer: ctypes.c_void_p):
        self._pointer = pointer

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.call(2)  # Release

    def call(self, method: int, *args):
        table = ctypes.cast(self._pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))
        kinds = [type(arg) for arg in args]
        function = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *kinds)(table[0][method])
        result = function(self._pointer, *args)
        if result < 0:
            raise OSError(f"Audio call {method} failed: {result & 0xFFFFFFFF:08X}")

    def get(self, method: int, kind, *args):
        """Calls a method that answers through its last argument."""
        answer = kind()
        self.call(method, *args, ctypes.pointer(answer))
        return answer

    def object(self, method: int, *args) -> "_Com":
        return _Com(self.get(method, ctypes.c_void_p, *args))

    def as_type(self, interface: str) -> "_Com":
        return self.object(0, _guid(interface))  # QueryInterface


def _program(pid: int) -> str:
    """The full path of a process, or "" if Windows won't tell."""
    process = _kernel32.OpenProcess(0x1000, False, pid)  # QUERY_LIMITED_INFORMATION
    if not process:
        return ""
    try:
        path = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(len(path))
        found = _kernel32.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size))
        return path.value if found else ""
    finally:
        _kernel32.CloseHandle(process)


def _device_name(device: _Com) -> str:
    group, number = DEVICE_NAME
    key = _PropertyKey(uuid.UUID(group).bytes_le, number)
    with device.object(4, wintypes.DWORD(0)) as properties:
        value = properties.get(5, _PropertyValue, ctypes.pointer(key))
        name = value.text or "" if value.kind == 31 else ""  # VT_LPWSTR
        _ole32.PropVariantClear(ctypes.byref(value))
        return name


def _peak(thing: _Com) -> float:
    with thing.as_type(METER) as meter:
        return meter.get(3, ctypes.c_float).value


@contextmanager
def _default_output():
    _ole32.CoInitializeEx(None, 0)
    pointer = ctypes.c_void_p()
    made = _ole32.CoCreateInstance(
        _guid(ENUMERATOR_CLASS), None, CLSCTX_ALL, _guid(ENUMERATOR), ctypes.byref(pointer)
    )
    if made < 0:
        raise OSError(f"No audio service: {made & 0xFFFFFFFF:08X}")
    with (
        _Com(pointer) as enumerator,
        enumerator.object(4, ctypes.c_int(RENDER), ctypes.c_int(MULTIMEDIA)) as device,
    ):
        yield device


@contextmanager
def _output_volume():
    with (
        _default_output() as device,
        device.object(3, _guid(VOLUME), wintypes.DWORD(CLSCTX_ALL), ctypes.c_void_p()) as control,
    ):
        yield control


def volume() -> tuple[float, bool]:
    """The volume of the default output, from 0 to 1, and whether it is muted."""
    with _output_volume() as control:
        return control.get(9, ctypes.c_float).value, bool(control.get(15, wintypes.BOOL).value)


def set_volume(level: float):
    with _output_volume() as control:
        control.call(7, ctypes.c_float(level), ctypes.c_void_p())
        control.call(14, wintypes.BOOL(False), ctypes.c_void_p())


def playing() -> tuple[str, set[str]]:
    """The name of the default output, and the paths of the programs playing sound on it."""
    programs = set()
    with (
        _default_output() as device,
        device.object(3, _guid(SESSIONS), wintypes.DWORD(CLSCTX_ALL), ctypes.c_void_p()) as manager,
        manager.object(5) as sessions,
    ):
        name = _device_name(device)
        for i in range(sessions.get(3, ctypes.c_int).value):
            with sessions.object(4, ctypes.c_int(i)) as session:
                if _peak(session) < QUIET:
                    continue
                with session.as_type(SESSION) as details:
                    pid = details.get(14, wintypes.DWORD).value
                if pid and (path := _program(pid)):
                    programs.add(path)
    return name, programs


def open_programs() -> set[str]:
    """The paths of the programs with a window on the taskbar."""
    user32 = ctypes.WinDLL("user32")
    programs = set()

    def has_button(hwnd) -> bool:
        """Whether the window is on the taskbar, unlike overlays and suspended Store apps."""
        cloaked = wintypes.DWORD()
        ctypes.windll.dwmapi.DwmGetWindowAttribute(
            wintypes.HWND(hwnd), 14, ctypes.byref(cloaked), 4
        )
        style = user32.GetWindowLongW(wintypes.HWND(hwnd), -20)
        on_its_own = not user32.GetWindow(wintypes.HWND(hwnd), 4)  # has no owner
        hidden = style & 0x08000080  # tool window, or one that never takes the focus
        return not cloaked.value and bool(style & 0x40000 or (on_its_own and not hidden))

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def look(hwnd, _):
        if user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) and has_button(hwnd):
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            programs.add(_program(pid.value))
        return True

    user32.EnumWindows(look, 0)
    return programs - {""}


def choices() -> list[dict]:
    """The apps to pick from, the ones that play sound first."""
    try:
        _, heard = playing()
    except OSError:
        heard = set()
    own = os.path.normcase(sys.executable)
    apps = {}
    for path in heard | open_programs():
        name = os.path.basename(path).lower()
        if name not in NOT_APPS and os.path.normcase(path) != own:
            apps[name] = {"path": path, "name": display_name(path), "playing": path in heard}
    return sorted(apps.values(), key=lambda app: (not app["playing"], app["name"].lower()))


def is_earbuds(output: str) -> bool:
    return any(word in output.lower() for word in ("buds", "realme"))


def display_name(path: str) -> str:
    """What the program calls itself, such as "Google Chrome" for chrome.exe."""
    version = ctypes.WinDLL("version")
    size = version.GetFileVersionInfoSizeW(path, None)
    data = ctypes.create_string_buffer(size or 1)
    text, length = ctypes.c_wchar_p(), wintypes.UINT()
    if size and version.GetFileVersionInfoW(path, 0, size, data):
        words = ctypes.POINTER(ctypes.c_ushort)()
        if version.VerQueryValueW(
            data, "\\VarFileInfo\\Translation", ctypes.byref(words), ctypes.byref(length)
        ):
            block = f"\\StringFileInfo\\{words[0]:04x}{words[1]:04x}\\FileDescription"
            version.VerQueryValueW(data, block, ctypes.byref(text), ctypes.byref(length))
    name = (text.value or "").strip()
    return name or os.path.splitext(os.path.basename(path))[0]
