"""The earbuds that are paired with this PC, as Windows lists them. Nothing is sent over the air."""

import ctypes
import re
from ctypes import wintypes
from typing import NamedTuple

import models


class Buds(NamedTuple):
    name: str
    address: str
    connected: bool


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


class _SearchParams(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("fReturnAuthenticated", wintypes.BOOL),
        ("fReturnRemembered", wintypes.BOOL),
        ("fReturnUnknown", wintypes.BOOL),
        ("fReturnConnected", wintypes.BOOL),
        ("fIssueInquiry", wintypes.BOOL),
        ("cTimeoutMultiplier", ctypes.c_ubyte),
        ("hRadio", wintypes.HANDLE),
    ]


def _load():
    api = ctypes.WinDLL("bthprops.cpl")
    api.BluetoothFindFirstDevice.argtypes = [
        ctypes.POINTER(_SearchParams),
        ctypes.POINTER(_DeviceInfo),
    ]
    api.BluetoothFindFirstDevice.restype = wintypes.HANDLE
    api.BluetoothFindNextDevice.argtypes = [wintypes.HANDLE, ctypes.POINTER(_DeviceInfo)]
    api.BluetoothFindNextDevice.restype = wintypes.BOOL
    api.BluetoothFindDeviceClose.argtypes = [wintypes.HANDLE]
    return api


def paired() -> list[Buds]:
    """Every pair this app may be able to talk to. Empty if there are none or Windows won't say."""
    found = []
    try:
        api = _load()
        params = _SearchParams(
            ctypes.sizeof(_SearchParams), True, True, False, True, False, 0, None
        )
        info = _DeviceInfo()
        info.dwSize = ctypes.sizeof(info)
        search = api.BluetoothFindFirstDevice(ctypes.byref(params), ctypes.byref(info))
        if not search:
            return []
        try:
            more = True
            while more:
                if info.fAuthenticated and models.is_supported(info.szName):
                    digits = f"{info.Address & 0xFFFFFFFFFFFF:012X}"
                    address = ":".join(re.findall("..", digits))
                    found.append(Buds(info.szName, address, bool(info.fConnected)))
                more = api.BluetoothFindNextDevice(search, ctypes.byref(info))
        finally:
            api.BluetoothFindDeviceClose(search)
    except Exception as exc:
        print(f"[Bluetooth] Couldn't list the paired devices: {exc}")
    return found


def choose(candidates: list[Buds], last: str | None) -> Buds | None:
    """The pair to talk to: one that is connected, then the one used last, then a Buds Air 7."""
    return max(
        candidates,
        key=lambda buds: (buds.connected, buds.address == last, models.is_air_7(buds.name)),
        default=None,
    )
