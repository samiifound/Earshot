"""The Bluetooth connection to the earbuds: finds them, stays connected and passes messages."""

import ctypes
import re
import subprocess
import threading
import time
import uuid
from collections.abc import Callable
from ctypes.wintypes import ULONG, USHORT

import serial

import settings
from buds_protocol import ANCMode, BudsProtocol

AF_BTH, SOCK_STREAM, BTHPROTO_RFCOMM = 32, 1, 3
SOL_SOCKET, SO_SNDTIMEO, SO_RCVTIMEO = 0xFFFF, 0x1005, 0x1006
WSAEWOULDBLOCK, WSAETIMEDOUT = 10035, 10060
NOT_AN_ADDRESS = "00:80:5F:9B:34:FB"  # version 3.0.0 could save this end of every service id
CONTROL_SERVICE = uuid.UUID("0000079A-D102-11E1-9B23-00025B00A5A5")

FILE = "earbuds.json"  # where they were last found, for when Windows can't be asked

CHECK_SECONDS = 5
BATTERY_EVERY = 24  # checks between battery questions; the buds also report changes themselves
LOOK_SECONDS = 1  # between questions to Windows, which cost nothing over the air
FIRST_RETRY, LONGEST_RETRY = 10, 60
# While Windows is connected already, and only the control channel is missing
LINKED_RETRY, LONGEST_LINKED_RETRY = 3, 15
GONE_LOOKS = 2  # in a row, before Windows is believed
CONTROLS = (
    "in_ear",
    "volume_enhancer",
    "spatial_audio",
    "game_mode",
    "hi_res",
    "wind_noise",
    "voice_enhancement",
    "auto_answer",
)
NOT_ON_ALL_BUDS = ("wind_noise", "voice_enhancement", "auto_answer")
DETAILS = ("firmware", "color_id", "abilities")


class GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_ulong),
        ("Data2", ctypes.c_ushort),
        ("Data3", ctypes.c_ushort),
        ("Data4", ctypes.c_ubyte * 8),
    ]


class SOCKADDR_BTH(ctypes.Structure):
    _pack_ = 1
    _fields_ = [
        ("addressFamily", USHORT),
        ("btAddr", ctypes.c_ulonglong),
        ("serviceClassId", GUID),
        ("port", ULONG),
    ]


_winsock = ctypes.windll.ws2_32
_winsock.WSAStartup(0x0202, ctypes.create_string_buffer(512))


class BluetoothTransport:
    def __init__(self):
        last = settings.load(FILE)
        self.target_mac: str | None = last.get("address")
        if self.target_mac == NOT_AN_ADDRESS:
            self.target_mac = None
        self.com_port: str | None = last.get("port")
        self.protocol = BudsProtocol()

        self.on_state_change: Callable[[bool], None] = lambda connected: None
        self.on_mode_change: Callable[[ANCMode], None] = lambda mode: None
        self.on_battery_change: Callable[[dict], None] = lambda battery: None
        self.on_controls_change: Callable[[dict], None] = lambda controls: None
        self.on_connections_change: Callable[[bool, list], None] = lambda dual, devices: None
        self.on_details_change: Callable[[dict], None] = lambda details: None
        self.on_equalizer_change: Callable[[list], None] = lambda presets: None
        self.wants_equalizer: Callable[[], bool] = lambda: False
        self.link_state: Callable[[], str] = lambda: "unknown"  # what Windows says

        self.current_mode = ANCMode.OFF
        self.battery_info = {"left": None, "right": None, "case": None}
        self._controls = {"gestures": {}, "anc_cycle_mask": None}  # empty until reported
        self._controls.update(dict.fromkeys(CONTROLS, False), in_ear=True)
        self._controls.update(dict.fromkeys(NOT_ON_ALL_BUDS))
        self._dual_enabled = True
        self._devices = []

        self._connected = False
        self._running = False
        self._link_seen, self._gone_looks = False, 0
        self._socket = None
        self._serial = None
        # Reentrant: a failed send during the greeting calls disconnect() while connect() holds it.
        self._lock = threading.RLock()

        self._ask_lock = threading.Lock()  # one question at a time
        self._reply_cmd = None
        self._reply = None
        self._reply_came = threading.Event()

    @property
    def is_connected(self) -> bool:
        return self._connected

    # Connection

    def auto_detect_device(self):
        """Looks up the paired earbuds' address and serial port in Windows."""
        command = (
            "Get-CimInstance Win32_PnPEntity | "
            "Where-Object { $_.Name -like '*Buds*' -or $_.Name -like '*realme*' } | "
            "Select-Object Name, DeviceID"
        )
        try:
            output = subprocess.run(
                ["powershell", "-Command", command],
                capture_output=True,
                text=True,
                timeout=5,
                creationflags=subprocess.CREATE_NO_WINDOW,
            ).stdout
        except (OSError, subprocess.SubprocessError) as exc:
            print(f"[Bluetooth] Couldn't look up the earbuds: {exc}")
            return
        # Only the device itself: the ids of its services have 12 other hex digits in them.
        if mac := re.search(r"BTHENUM\\DEV_([0-9A-F]{12})", output, re.IGNORECASE):
            self.target_mac = ":".join(re.findall("..", mac.group(1).upper()))
        if port := re.search(r"COM\d+", output):
            self.com_port = port.group()
        if mac or port:
            settings.save(FILE, {"address": self.target_mac, "port": self.com_port})
        print(f"[Bluetooth] Earbuds: {self.target_mac}, {self.com_port}")

    def start(self):
        self._running = True
        threading.Thread(target=self._keep_connected, daemon=True).start()

    def stop(self):
        self._running = False
        self.disconnect()

    def connect(self) -> bool:
        with self._lock:
            if self._connected:
                return True
            if not (self._open_socket() or self._open_serial()):
                return False
            self._connected = True
            self._link_seen, self._gone_looks = False, 0
            threading.Thread(target=self._read_loop, daemon=True).start()
            self._greet()
            if not self._connected:
                print("[Bluetooth] Lost the connection during the greeting")
                return False
            print("[Bluetooth] Connected")
            self.on_state_change(True)
            return True

    def disconnect(self):
        with self._lock:
            was_connected = self._connected
            self._connected = False
            if self._socket is not None:
                _winsock.closesocket(self._socket)
                self._socket = None
            if self._serial is not None:
                self._serial.close()
                self._serial = None
            self._controls["gestures"] = {}  # they may be changed from a phone meanwhile
            self._controls["anc_cycle_mask"] = None
        if was_connected:
            self.on_state_change(False)

    def _open_socket(self) -> bool:
        if not self.target_mac:
            return False
        sock = _winsock.socket(AF_BTH, SOCK_STREAM, BTHPROTO_RFCOMM)
        if sock == -1:
            return False
        timeout = ctypes.c_int(2500)
        for option in (SO_SNDTIMEO, SO_RCVTIMEO):
            _winsock.setsockopt(
                sock, SOL_SOCKET, option, ctypes.byref(timeout), ctypes.sizeof(timeout)
            )
        address = SOCKADDR_BTH()
        size = ctypes.c_int(ctypes.sizeof(address))
        _winsock.WSAStringToAddressW(
            f"({self.target_mac})", AF_BTH, None, ctypes.byref(address), ctypes.byref(size)
        )
        ctypes.memmove(ctypes.byref(address.serviceClassId), CONTROL_SERVICE.bytes_le, 16)
        address.port = 0  # let the service id decide
        if _winsock.connect(sock, ctypes.byref(address), ctypes.sizeof(address)) != 0:
            _winsock.closesocket(sock)
            return False
        self._socket = sock
        return True

    def _open_serial(self) -> bool:
        if not self.com_port:
            return False
        try:
            self._serial = serial.Serial(self.com_port, 115200, timeout=1.5, write_timeout=1.5)
        except (OSError, ValueError):
            return False
        return True

    def _greet(self):
        """Says hello, then asks for everything the app shows."""
        for message in (self.protocol.build_hello(), self.protocol.build_auth_token()):
            time.sleep(0.3)
            self._send_raw(message)
        time.sleep(0.3)
        for message in (
            self.protocol.build_query_anc(),
            self.protocol.build_query_battery(),
            self.protocol.build_query_gestures(),
            self.protocol.build_query_anc_cycle(),
            self.protocol.build_query_features(),
            self.protocol.build_query_volume_enhancer(),
            self.protocol.build_query_dual_devices(),
            self.protocol.build_query_firmware(),
            self.protocol.build_query_color(),
        ):
            self._send_raw(message)

    def _keep_connected(self):
        looks = retry_after = 0
        next_retry = 0.0
        was_linked = False
        while self._running:
            link = self.link_state()
            linked = link == "connected"
            if self._connected:
                if self._is_gone(link):
                    print("[Bluetooth] Windows says the earbuds are gone")
                    self.disconnect()
                else:
                    looks += 1
                    if looks % CHECK_SECONDS == 0:
                        self._check(looks // CHECK_SECONDS)
            else:
                if linked and not was_linked:  # they have just arrived
                    next_retry, retry_after = 0.0, 0
                if time.monotonic() >= next_retry:
                    if not self.target_mac:  # Bluetooth may have been off until now
                        self.auto_detect_device()
                    if self.connect():
                        looks = retry_after = 0
                    else:
                        first = LINKED_RETRY if linked else FIRST_RETRY
                        longest = LONGEST_LINKED_RETRY if linked else LONGEST_RETRY
                        retry_after = min(longest, max(first, retry_after * 2))
                        next_retry = time.monotonic() + retry_after
            was_linked = linked
            time.sleep(LOOK_SECONDS)

    def _is_gone(self, link: str) -> bool:
        """A socket can outlive the radio link, so Windows is asked too.

        Only trust "gone" after Windows has reported this connection as up at least once.
        """
        if link == "connected":
            self._link_seen, self._gone_looks = True, 0
        elif link in ("gone", "radio_off") and self._link_seen:
            self._gone_looks += 1
        return self._gone_looks >= GONE_LOOKS

    def _check(self, count: int):
        """The questions that need repeating while the earbuds are connected."""
        if not self._controls["gestures"] and count <= 3:
            self.refresh_touch_controls()
        if self.wants_equalizer():  # they don't say when another device changes it
            self._send_raw(self.protocol.build_query_eq_presets())
        if count % BATTERY_EVERY == 0:
            self._send_raw(self.protocol.build_query_battery())

    # Messages

    def _send_raw(self, data: bytes) -> bool:
        if not self._connected:
            return False
        try:
            if self._serial is not None:
                self._serial.write(data)
                return True
            if self._socket is not None:
                sent = _winsock.send(self._socket, data, len(data), 0)
                if sent > 0:
                    return sent == len(data)
        except OSError as exc:
            print(f"[Bluetooth] Couldn't send: {exc}")
        self.disconnect()
        return False

    def _recv_raw(self) -> bytes:
        try:
            if self._serial is not None:
                return self._serial.read(self._serial.in_waiting or 1)
            if self._socket is not None:
                buffer = ctypes.create_string_buffer(512)
                received = _winsock.recv(self._socket, buffer, len(buffer), 0)
                if received > 0:
                    return buffer.raw[:received]
                if received < 0 and _winsock.WSAGetLastError() in (WSAETIMEDOUT, WSAEWOULDBLOCK):
                    return b""
        except (OSError, TypeError, AttributeError) as exc:  # closed while reading
            print(f"[Bluetooth] Couldn't read: {exc}")
        self.disconnect()
        return b""

    def _ask(self, message: bytes, reply_cmd: int, timeout: float = 1.5) -> dict | None:
        """Sends a message and waits for the answer. Never call this from the read loop."""
        with self._ask_lock:
            self._reply_came.clear()
            self._reply = None
            self._reply_cmd = reply_cmd
            try:
                if self._send_raw(message) and self._reply_came.wait(timeout):
                    return self._reply
                return None
            finally:
                self._reply_cmd = None

    def _read_loop(self):
        pending = b""
        while self._connected and self._running:
            received = self._recv_raw()
            if not received:
                time.sleep(0.05)
                continue
            frames, pending = BudsProtocol.parse_frames(pending + received)
            for frame in frames:
                self._handle_frame(frame)
                if frame["cmd"] == self._reply_cmd:
                    self._reply = frame
                    self._reply_came.set()

    def _handle_frame(self, frame: dict):
        mode = frame.get("anc_mode", self.current_mode)
        if mode != self.current_mode:
            self.current_mode = mode
            self.on_mode_change(mode)

        if frame.keys() & {"left", "right", "case"}:
            for part in ("left", "right", "case"):
                self.battery_info[part] = frame.get(part)
                self.battery_info[f"charging_{part}"] = frame.get(f"charging_{part}", False)
            self.on_battery_change(self.battery_info)

        controls = {key: frame[key] for key in (*CONTROLS, "anc_cycle_mask") if key in frame}
        if controls or "gestures" in frame:
            self._controls.update(controls)
            self._controls["gestures"].update(frame.get("gestures", {}))
            # Touch settings stay out until the buds have reported them.
            self.on_controls_change(
                {k: v for k, v in self._controls.items() if v not in (None, {})}
            )

        if "dual_enabled" in frame or "dual_devices" in frame:
            self._dual_enabled = frame.get("dual_enabled", self._dual_enabled)
            self._devices = frame.get("dual_devices", self._devices)
            self.on_connections_change(self._dual_enabled, self._devices)

        details = {key: frame[key] for key in DETAILS if key in frame}
        if details:
            self.on_details_change(details)
        if "eq_presets" in frame:
            self.on_equalizer_change(frame["eq_presets"])
        if frame.get("abilities", {}).get("eq") or "eq_changed" in frame:
            self._send_raw(self.protocol.build_query_eq_presets())

    # Settings on the earbuds

    def set_anc_mode(self, mode: ANCMode) -> bool:
        if not self._send_raw(self.protocol.build_set_anc(mode)):
            return False
        self.current_mode = mode
        self.on_mode_change(mode)
        return True

    @staticmethod
    def _refused(answer: dict | None) -> bool:
        return bool(answer) and answer["payload"][:1] not in (b"", b"\x00")

    def set_gesture(self, side: str, gesture: str, action: int) -> bool:
        """True only if the buds really stored it: they answer, then the setting is read back."""
        protocol = self.protocol
        answer = self._ask(
            protocol.build_set_gesture(side, gesture, action), protocol.RSP_ACK_GESTURE
        )
        if self._refused(answer):
            return False
        stored = self._ask(protocol.build_query_gestures(), protocol.RSP_QUERY_GESTURES)
        if stored and (side, gesture) in stored.get("gestures", {}):
            return stored["gestures"][side, gesture] == action
        return answer is not None

    def set_anc_cycle_mask(self, mask: int) -> bool:
        protocol = self.protocol
        answer = self._ask(protocol.build_set_anc_cycle(mask), protocol.RSP_ACK_ANC)
        if self._refused(answer):
            return False
        stored = self._ask(protocol.build_query_anc_cycle(), protocol.RSP_QUERY_ANC)
        if stored and "anc_cycle_mask" in stored:
            return stored["anc_cycle_mask"] == mask
        return answer is not None

    def refresh_touch_controls(self):
        """Asks again, in case they were changed from a phone. The answer updates the pages."""
        self._send_raw(self.protocol.build_query_gestures())
        self._send_raw(self.protocol.build_query_anc_cycle())

    def refresh_details(self):
        """Asks again: an earbud in the closed case doesn't report its firmware."""
        self._send_raw(self.protocol.build_query_firmware())
        self._send_raw(self.protocol.build_query_color())

    def _set_control(self, name: str, enabled: bool, message: bytes) -> bool:
        if not self._send_raw(message):
            return False
        self._controls[name] = enabled
        return True

    def _set_feature(self, name: str, enabled: bool) -> bool:
        return self._set_control(name, enabled, self.protocol.build_set_feature(name, enabled))

    def set_in_ear_detection(self, enabled: bool) -> bool:
        return self._set_feature("in_ear", enabled)

    def set_spatial_audio(self, enabled: bool) -> bool:
        return self._set_feature("spatial_audio", enabled)

    def set_game_mode(self, enabled: bool) -> bool:
        return self._set_feature("game_mode", enabled)

    def set_hi_res(self, enabled: bool) -> bool:
        return self._set_feature("hi_res", enabled)

    def set_wind_noise(self, enabled: bool) -> bool:
        return self._set_feature("wind_noise", enabled)

    def set_voice_enhancement(self, enabled: bool) -> bool:
        return self._set_feature("voice_enhancement", enabled)

    def set_auto_answer(self, enabled: bool) -> bool:
        return self._set_feature("auto_answer", enabled)

    def set_volume_enhancer(self, enabled: bool) -> bool:
        message = self.protocol.build_set_volume_enhancer(enabled)
        return self._set_control("volume_enhancer", enabled, message)

    def set_dual_connection(self, enabled: bool) -> bool:
        if not self._send_raw(self.protocol.build_set_feature("dual_enabled", enabled)):
            return False
        self._dual_enabled = enabled
        return True

    def refresh_connections(self):
        self._send_raw(self.protocol.build_query_features())
        self.look_at_connections()

    def look_at_connections(self):
        """The quick question, for a page that is on screen."""
        self._send_raw(self.protocol.build_query_dual_devices())

    def device_action(self, mac: bytes, action: int):
        if self._send_raw(self.protocol.build_device_action(mac, action)):
            time.sleep(0.3)
            self._send_raw(self.protocol.build_query_dual_devices())

    # The equalizer on the buds

    def _accepted(self, message: bytes, reply_cmd: int) -> bool:
        answer = self._ask(message, reply_cmd)
        return answer is not None and not self._refused(answer)

    def eq_in_use(self) -> int | None:
        answer = self._ask(self.protocol.build_query_eq(), self.protocol.RSP_QUERY_EQ)
        return None if answer is None else answer.get("eq_id")

    def eq_presets(self) -> list[dict] | None:
        """The presets saved on the buds, or None if they don't answer."""
        protocol = self.protocol
        answer = self._ask(protocol.build_query_eq_presets(), protocol.RSP_QUERY_EQ_PRESETS)
        return None if answer is None else answer.get("eq_presets")

    def save_eq_preset(self, preset_id: int | None, name: str, gains: list[int]) -> bool:
        message = self.protocol.build_set_eq_preset(preset_id, name, gains)
        return self._accepted(message, self.protocol.RSP_ACK_EQ_PRESET)

    def select_eq(self, preset_id: int) -> bool:
        message = self.protocol.build_select_eq(preset_id)
        return self._accepted(message, self.protocol.RSP_ACK_SELECT_EQ)

    # Find my buds

    def is_worn(self) -> bool | None:
        """Whether an earbud is in an ear, or None if they don't say."""
        answer = self._ask(self.protocol.build_query_worn(), self.protocol.RSP_QUERY_WORN)
        return None if answer is None else answer.get("worn")

    def ring(self, on: bool) -> bool:
        return self._accepted(self.protocol.build_ring(on), self.protocol.RSP_ACK_RING)
