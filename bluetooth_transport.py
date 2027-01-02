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

import models
import paired_buds
import settings
from buds_protocol import ANCMode, BudsProtocol
from nothing_protocol import NothingProtocol

AF_BTH, SOCK_STREAM, BTHPROTO_RFCOMM = 32, 1, 3
SOL_SOCKET, SO_SNDTIMEO, SO_RCVTIMEO = 0xFFFF, 0x1005, 0x1006
WSAEWOULDBLOCK, WSAETIMEDOUT = 10035, 10060
CONTROL_SERVICE = uuid.UUID("0000079A-D102-11E1-9B23-00025B00A5A5")
SERIAL_SERVICE = uuid.UUID("00001101-0000-1000-8000-00805F9B34FB")  # what many realme buds use
NOTHING_SERVICE = uuid.UUID("AEAC4A03-DFF5-498F-843A-34487CF133EB")  # CMF and Nothing

CHOOSE_SECONDS = 3  # between looks at the paired buds, while nothing is connected
MOST_ANSWERS, MOST_CHANGES = 6, 20  # what a report keeps
PRIVATE = (0x0112, 0x8112)  # answers that name other devices, so they stay out of reports

FILE = "earbuds.json"  # where they were last found, for when Windows can't be asked

CHECK_SECONDS = 5
BATTERY_EVERY = 24  # checks between battery questions; the buds also report changes themselves
LOOK_SECONDS = 1  # between questions to Windows, which cost nothing over the air
ARRIVAL_LOOK_SECONDS = 0.3  # the same while nothing is connected, to notice them at once
GREETING_SECONDS = 0.3  # for an answer, before going on without it
RETRIES = (10, 20, 40, 60)  # seconds to wait after each failed try; the last one repeats
WATCHED_RETRY = 10  # while someone is looking at the app
# While Windows is connected already, and only the control channel is missing
LINKED_RETRIES = (0.5, 1, 2, 3, 6, 12, 15)
STUCK_TRIES = 4  # failed ones in a row, while Windows is connected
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
    "beep_volume",
    *BudsProtocol.EXTRAS.values(),
)
NOT_ON_ALL_BUDS = (
    "wind_noise",
    "voice_enhancement",
    "auto_answer",
    "beep_volume",
    *BudsProtocol.EXTRAS.values(),
)
DOES_NOT_KNOW = 1  # the answer to a setting the buds don't have, though some do list it
TOGETHER = ("anc_mode", "anc_cycle_mask", "gestures", "dual_enabled")
DETAILS = ("firmware", "color_id", "abilities", "product")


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
        self.com_port: str | None = last.get("port")
        self.product: str | None = last.get("product")  # its number, as they report it
        self.model: str | None = last.get("model")  # the name the buds give themselves
        self.reported = set(last.get("reported") or ())  # the controls they turned out to have
        self.lacking = set(last.get("lacking") or ())  # reported, but then they didn't know them
        self.heard: dict[int, list[bytes]] = {}  # the answers to each question, for a report
        self.changes: list[str] = []  # the settings someone tried and the answers, for a report
        self.tries: list[str] = []  # what happened on the way to a connection, for a report
        self.service: str | None = last.get("service")  # the channel that worked last
        self.stuck = False  # connected to this PC, but they don't let Earshot in
        self._failed = 0
        self._announced = False  # the rest of the app knows about this connection
        self.protocol = BudsProtocol()

        self.on_state_change: Callable[[bool], None] = lambda connected: None
        self.on_mode_change: Callable[[ANCMode], None] = lambda mode: None
        self.on_battery_change: Callable[[dict], None] = lambda battery: None
        self.on_controls_change: Callable[[dict], None] = lambda controls: None
        self.on_connections_change: Callable[[bool, list], None] = lambda dual, devices: None
        self.on_details_change: Callable[[dict], None] = lambda details: None
        self.on_model_change: Callable[[], None] = lambda: None
        self.on_equalizer_change: Callable[[list], None] = lambda presets: None
        self.wants_equalizer: Callable[[], bool] = lambda: False
        self.link_state: Callable[[], str] = lambda: "unknown"  # what Windows says
        self.extras: Callable[[], set[str]] = set  # which of EXTRAS to ask for
        self.is_watched: Callable[[], bool] = lambda: False  # the app is on screen

        self.current_mode = ANCMode.OFF
        self.battery_info = {"left": None, "right": None, "case": None}
        self._can_beep = False
        self._says_charging = {}  # by part, as the buds report it themselves
        self._undock()
        self._controls = {"gestures": {}, "anc_cycle_mask": None}  # empty until reported
        self._controls.update(dict.fromkeys(CONTROLS, False), in_ear=True)
        self._controls.update(dict.fromkeys(NOT_ON_ALL_BUDS))
        self._cycle_bits = 0  # as the buds have it, with modes this app has no name for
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
            "Where-Object { $_.Name -match 'Buds|realme|Bluetooth.*COM\\d' } | "
            "ForEach-Object { $_.Name + '|' + $_.DeviceID }"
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
        named = [line for line in output.splitlines() if re.search("buds|realme", line, re.I)]
        if not self.choose() and (mac := re.search(r"DEV_([0-9A-F]{12})", "\n".join(named), re.I)):
            self.target_mac = ":".join(re.findall("..", mac.group(1).upper()))
        digits = (self.target_mac or "").replace(":", "") or "none"
        own = [line for line in output.splitlines() if digits in line.upper()]
        if port := re.search(r"COM\d+", "\n".join(own or named)):
            self.com_port = port.group()
        self._save()
        print(f"[Bluetooth] Earbuds: {self.target_mac}, {self.com_port}")

    def choose(self) -> bool:
        """Picks the pair to talk to. True if Windows knows of any."""
        buds = paired_buds.choose(paired_buds.paired(), self.target_mac)
        if buds is None:
            return False
        if (buds.address, buds.name) != (self.target_mac, self.model):
            if buds.address != self.target_mac:
                self.com_port = None  # it belonged to the other pair
                self.reported, self.lacking = set(), set()
                self.product = self.service = None
            self.target_mac, self.model = buds.address, buds.name
            self._save()
            self.on_model_change()
        return True

    def _save(self):
        settings.save(
            FILE,
            {
                "address": self.target_mac,
                "port": self.com_port,
                "model": self.model,
                "product": self.product,
                "service": self.service,
                "reported": sorted(self.reported),
                "lacking": sorted(self.lacking),
            },
        )

    @property
    def is_known(self) -> bool:
        """A Buds Air 7, or buds whose own name Windows doesn't tell."""
        return not self.model or models.is_air_7(self.model)

    @property
    def is_nothing(self) -> bool:
        """Made by CMF or Nothing, which speak another language."""
        return models.is_nothing(self.model)

    def start(self):
        self._running = True
        threading.Thread(target=self.auto_detect_device, daemon=True).start()
        threading.Thread(target=self._keep_connected, daemon=True).start()

    def stop(self):
        self._running = False
        self.disconnect()

    def connect(self) -> bool:
        with self._lock:
            if self._connected:
                return True
            self.tries.clear()
            self.protocol = NothingProtocol() if self.is_nothing else BudsProtocol()
            if not any(self._try(name, opener) for name, opener in self._ways()):
                self._note_failure()
                return False
            return True

    def _announce(self, service: str):
        """Tells the rest of the app, which doesn't have to wait for all the answers."""
        if not self._connected:
            return
        print(f"[Bluetooth] Connected to {self.model} by {service}")
        if service != self.service:
            self.service = service
            self._save()
        self._failed, self.stuck = 0, False
        self._announced = True
        self.on_state_change(True)

    def _note_failure(self):
        self._failed = self._failed + 1 if self.link_state() == "connected" else 0
        stuck = self._failed >= STUCK_TRIES
        if stuck != self.stuck:
            self.stuck = stuck
            self.on_model_change()

    def _ways(self) -> list[tuple[str, Callable[[], bool]]]:
        """The channels to try, the one that worked last time first."""
        if self.is_nothing:
            return [("control", lambda: self._open_socket(NOTHING_SERVICE))]
        ways = [("control", lambda: self._open_socket(CONTROL_SERVICE))]
        if models.uses_serial(self.model):
            ways.append(("serial", lambda: self._open_socket(SERIAL_SERVICE)))
        ways.append(("port", self._open_serial))
        return sorted(ways, key=lambda way: way[0] != self.service)

    def _try(self, name: str, opener: Callable[[], bool]) -> bool:
        if not opener():
            self.tries.append(f"{name}: no connection")
            return False
        self._connected = True
        self._link_seen, self._gone_looks = False, 0
        self.heard.clear()
        self._undock()
        threading.Thread(target=self._read_loop, daemon=True).start()
        # Something else may be listening on a general channel, so there the buds have to answer.
        must_answer = name != "control"
        if not self._say_hello(2.5 if must_answer else GREETING_SECONDS) and must_answer:
            self.tries.append(f"{name}: no answer")
            self.disconnect()
            return False
        self._announce(name)
        self._ask_everything()
        self.tries.append(f"{name}: {'connected' if self._connected else 'lost'}")
        return self._connected

    def disconnect(self):
        with self._lock:
            was_connected, self._announced = self._announced, False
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

    def _open_socket(self, service: uuid.UUID) -> bool:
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
        ctypes.memmove(ctypes.byref(address.serviceClassId), service.bytes_le, 16)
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

    def _say_hello(self, patience: float) -> bool:
        """True if they answer. Right after connecting, they can miss the first one."""
        hello = self.protocol.build_hello(), self.protocol.RSP_HELLO
        return bool(self._ask(*hello, GREETING_SECONDS) or self._ask(*hello, patience))

    def _ask_everything(self):
        """Asks for all that the app shows, the battery first."""
        self._send_raw(self.protocol.build_auth_token())
        battery = self.protocol.build_query_battery()
        if not self._ask(battery, self.protocol.RSP_QUERY_BATTERY, GREETING_SECONDS):
            self._send_raw(battery)  # the token may have kept them busy
        if not self.is_known:  # the number decides how the next answers are read
            self._ask(self.protocol.build_query_product(), self.protocol.RSP_QUERY_PRODUCT)
        if self.is_nothing:
            return self._ask_nothing()
        for message in (
            self.protocol.build_query_anc(),
            self.protocol.build_query_worn(),
            self.protocol.build_query_gestures(not self.is_known),
            self.protocol.build_query_anc_cycle(),
            self.protocol.build_query_features(),
            self.protocol.build_query_volume_enhancer(),
            self.protocol.build_query_dual_devices(),
            self.protocol.build_query_firmware(),
            self.protocol.build_query_color(),
            self.protocol.build_query_product(),
        ):
            self._send_raw(message)
            if not self.is_known:
                time.sleep(0.05)  # some buds take only one question at a time

    def _ask_nothing(self):
        """These have a question for each setting. Only ask for what this model has."""
        if models.noise_levels(self.model, self.product):
            self._send_raw(self.protocol.build_query_anc())
        for name in models.nothing_switches(self.product):
            time.sleep(0.1)
            self._send_raw(self.protocol.build_query_switch(name))

    def _keep_connected(self):
        looks = tries = 0
        next_retry = next_choice = 0.0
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
                if time.monotonic() >= next_choice:
                    self.choose()
                    next_choice = time.monotonic() + CHOOSE_SECONDS
                if linked != was_linked:
                    tries = 0
                    if linked:  # they have just arrived
                        next_retry = 0.0
                if self.is_watched():
                    next_retry = min(next_retry, time.monotonic() + WATCHED_RETRY)
                if time.monotonic() >= next_retry:
                    if self.connect():
                        looks = tries = 0
                    else:
                        waits = LINKED_RETRIES if linked else RETRIES
                        next_retry = time.monotonic() + waits[min(tries, len(waits) - 1)]
                        tries += 1
            was_linked = linked
            time.sleep(LOOK_SECONDS if self._connected else ARRIVAL_LOOK_SECONDS)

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
        self._send_raw(self.protocol.build_query_worn())
        if self.wants_equalizer():  # they don't say when another device changes it
            self._send_raw(self.protocol.build_query_eq_presets())
        if count % BATTERY_EVERY == 0:
            self._send_raw(self.protocol.build_query_battery())

    # Messages

    def _send_raw(self, data: bytes) -> bool:
        if not self._connected:
            return False
        if not data:  # a question these buds don't know
            return True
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
        if not message:
            return None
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
            frames, pending = self.protocol.parse_frames(pending + received)
            for frame in frames:
                self._handle_frame(frame)
                if frame["cmd"] == self._reply_cmd:
                    self._reply = frame
                    self._reply_came.set()

    def _handle_frame(self, frame: dict):
        if frame["cmd"] not in PRIVATE and frame["cmd"] >= 0x8000:
            answers = self.heard.setdefault(frame["cmd"], [])
            if frame["payload"] in answers:
                answers.remove(frame["payload"])
            answers.append(frame["payload"])
            del answers[:-MOST_ANSWERS]
        if frame.get("product", self.product) != self.product:
            self.product = frame["product"]
            self._save()
            self.on_model_change()
        if "product" in frame or "abilities" in frame:
            self._can_beep = frame.get("abilities", {}).get("beep", self._can_beep)
            self.ask_extras()
        if not self.is_known:
            self._read_noise(frame)
        found = {*CONTROLS, *TOGETHER} & frame.keys()
        if frame.get("abilities", {}).get("noise"):
            found.add("anc_mode")  # they have it, even if they never say which mode is on
        found -= self.lacking
        if not found <= self.reported:
            self.reported |= found
            self._save()
            self.on_model_change()

        mode = frame.get("anc_mode", self.current_mode)
        if mode != self.current_mode:
            self.current_mode = mode
            self.on_mode_change(mode)

        has_levels = bool(frame.keys() & {"left", "right", "case"})
        if has_levels:
            for part in ("left", "right", "case"):
                self.battery_info[part] = frame.get(part)
                self._says_charging[part] = frame.get(f"charging_{part}", False)
        docked = {f"docked_{side}": inside for side, inside in frame.get("docked", {}).items()}
        moved = not docked.items() <= self.battery_info.items()
        self.battery_info.update(docked)
        self._note_charging()
        if has_levels or moved:
            self.on_battery_change(self.battery_info)

        controls = {key: frame[key] for key in (*CONTROLS, "anc_cycle_mask") if key in frame}
        if controls or "gestures" in frame:
            self._controls.update(controls)
            real = models.touches(self.model, self.product)
            self._controls["gestures"].update(
                {
                    key: action
                    for key, action in frame.get("gestures", {}).items()
                    if real is None or key[1] in real
                }
            )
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
        if self.is_known and (frame.get("abilities", {}).get("eq") or "eq_changed" in frame):
            self._send_raw(self.protocol.build_query_eq_presets())

    def _note_charging(self):
        """Not all buds say it: one that isn't full charges while it is in a case with power."""
        info = self.battery_info
        for part in ("left", "right", "case"):
            info[f"charging_{part}"] = self._says_charging.get(part, False)
        for side in ("left", "right"):
            level = info[side]
            if info[f"docked_{side}"] and info["case"] and level is not None and level < 100:
                info[f"charging_{side}"] = True

    def allow(self, names: set[str]):
        """Lets the owner try settings again that the buds have refused before."""
        if names & self.lacking:
            self.lacking -= names
            self._save()

    def ask_extras(self):
        """The settings only other models have. The answers arrive like any other news."""
        wanted = self.extras()
        if names := wanted & set(BudsProtocol.EXTRAS.values()):
            self._send_raw(self.protocol.build_query_extras(names))
        if self._can_beep or "beep_volume" in wanted:
            self._send_raw(self.protocol.build_query_beep())

    def _undock(self):
        """Out of the case until they say otherwise."""
        self.battery_info.update(docked_left=False, docked_right=False)

    def _read_noise(self, frame: dict):
        """Puts the noise mode of OPPO and OnePlus buds into the app's own terms."""
        table = models.noise_table(self.product)
        if table is None and models.noise_levels(self.model, self.product):
            return  # a realme, CMF or Nothing model
        frame.pop("anc_mode", None)
        frame.pop("anc_cycle_mask", None)
        if table is None:
            return
        if bits := frame.get("noise_bits"):
            mode = table.read.get((bits & -bits).bit_length() - 1)
            if mode:
                frame["anc_mode"] = ANCMode[mode]
        if (bits := frame.get("cycle_bits")) and table.cycle:
            self._cycle_bits = bits
            frame["anc_cycle_mask"] = sum(
                ours for ours, bit in table.cycle.items() if bits >> bit & 1
            )

    # Settings on the earbuds

    def set_anc_mode(self, mode: ANCMode) -> bool:
        mode = models.nearest(self.model, mode, self.product)
        if mode is None:
            return False
        if table := models.noise_table(self.product):
            # They refuse it while no bud is in an ear, and may choose another level themselves.
            message = self.protocol.build_set_anc_bit(table.write[mode.name])
            if not self._accepted(message, self.protocol.RSP_ACK_ANC):
                self._send_raw(self.protocol.build_query_anc())
                return False
        elif self.is_known:
            if not self._send_raw(self.protocol.build_set_anc(mode)):
                return False
        elif self._refused(self._ask(self.protocol.build_set_anc(mode), self.protocol.RSP_ACK_ANC)):
            self._send_raw(self.protocol.build_query_anc())
            return False
        self.current_mode = mode
        self.on_mode_change(mode)
        if table or self.is_nothing:
            self._send_raw(self.protocol.build_query_anc())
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
            if answer["payload"][0] == DOES_NOT_KNOW:
                self._note_touch(gesture, action, False)
            return False
        question = protocol.build_query_gestures(not self.is_known)
        stored = self._ask(question, protocol.RSP_QUERY_GESTURES)
        if stored and (side, gesture) in stored.get("gestures", {}):
            is_kept = stored["gestures"][side, gesture] == action
            self._note_touch(gesture, action, is_kept)
            return is_kept
        return answer is not None

    def _note_touch(self, gesture: str, action: int, is_kept: bool):
        """Remembers what a touch took and what it refused, for models Earshot knows little of."""
        if self.is_known or not action:
            return
        found = self.reported if is_kept else self.lacking
        note = models.touch_note(gesture, None if is_kept else action)
        if note in found:
            return
        found.add(note)
        self._save()
        self.on_model_change()

    def set_anc_cycle_mask(self, mask: int) -> bool:
        protocol = self.protocol
        message = protocol.build_set_anc_cycle(mask)
        if table := models.noise_table(self.product):
            bits = self._cycle_bits
            for ours, bit in table.cycle.items():
                bits = bits | 1 << bit if mask & ours else bits & ~(1 << bit)
            message = protocol.build_set_anc_cycle_bits(bits)
        answer = self._ask(message, protocol.RSP_ACK_ANC)
        if self._refused(answer):
            return False
        stored = self._ask(protocol.build_query_anc_cycle(), protocol.RSP_QUERY_ANC)
        if stored and "anc_cycle_mask" in stored:
            return stored["anc_cycle_mask"] == mask
        return answer is not None

    def refresh_touch_controls(self):
        """Asks again, in case they were changed from a phone. The answer updates the pages."""
        self._send_raw(self.protocol.build_query_gestures(not self.is_known))
        self._send_raw(self.protocol.build_query_anc_cycle())

    def report(self) -> str:
        """What a tester sends: how the connection went and what the buds answered.

        It leaves out addresses and the names of other devices.
        """
        lines = [
            f"Buds: {self.model or 'not found'}, {self.product or 'no number'}",
            f"Windows says: {self.link_state()}",
        ]
        lines += [f"Tried {line}" for line in self.tries] or ["Nothing tried yet"]
        lines.append(f"Has: {', '.join(sorted(self.reported)) or 'nothing yet'}")
        lines += [f"Set {line}" for line in self.changes]
        for cmd, answers in sorted(self.heard.items()):
            lines += [f"{cmd:04X}: {data.hex()}" for data in list(answers)]
        return "\n".join(lines)

    def refresh_details(self):
        """Asks again: an earbud in the closed case doesn't report its firmware."""
        self._send_raw(self.protocol.build_query_firmware())
        self._send_raw(self.protocol.build_query_color())

    def _set_checked(self, name: str, value, message: bytes, reply_cmd: int) -> bool:
        """Sends a setting and listens for a refusal, which other models can give."""
        answer = self._ask(message, reply_cmd)
        result = answer["payload"].hex() if answer else "no answer"
        self.changes = [*self.changes, f"{name} {value}: {result}"][-MOST_CHANGES:]
        if self._refused(answer):
            if answer["payload"][0] == DOES_NOT_KNOW:
                self.lacking.add(name)
                self.reported.discard(name)
                self._save()
                self.on_model_change()
            return False
        self._controls[name] = value
        return self._connected

    def set_feature(self, name: str, enabled: bool) -> bool:
        message = self.protocol.build_set_feature(name, enabled)
        if self.is_known and name in BudsProtocol.FEATURES.values():
            if self._send_raw(message):
                self._controls[name] = enabled
                return True
            return False
        if not self._set_checked(name, enabled, message, self.protocol.RSP_ACK_FEATURE):
            return False
        if self.is_nothing:  # they say yes to settings they don't have, so read it back
            question = self.protocol.build_query_switch(name)
            stored = self._ask(question, self.protocol.RSP_QUERY_FEATURES)
            return stored is None or stored.get(name) == enabled
        return True

    def set_beep_volume(self, level: int) -> bool:
        message = self.protocol.build_set_beep(level)
        return self._set_checked("beep_volume", level, message, self.protocol.RSP_ACK_BEEP)

    def set_in_ear_detection(self, enabled: bool) -> bool:
        return self.set_feature("in_ear", enabled)

    def set_spatial_audio(self, enabled: bool) -> bool:
        return self.set_feature("spatial_audio", enabled)

    def set_game_mode(self, enabled: bool) -> bool:
        return self.set_feature("game_mode", enabled)

    def set_hi_res(self, enabled: bool) -> bool:
        return self.set_feature("hi_res", enabled)

    def set_wind_noise(self, enabled: bool) -> bool:
        return self.set_feature("wind_noise", enabled)

    def set_voice_enhancement(self, enabled: bool) -> bool:
        return self.set_feature("voice_enhancement", enabled)

    def set_auto_answer(self, enabled: bool) -> bool:
        return self.set_feature("auto_answer", enabled)

    def set_volume_enhancer(self, enabled: bool) -> bool:
        message = self.protocol.build_set_volume_enhancer(enabled)
        if self.is_known:
            if self._send_raw(message):
                self._controls["volume_enhancer"] = enabled
                return True
            return False
        reply = self.protocol.RSP_ACK_VOLUME_ENHANCER
        return self._set_checked("volume_enhancer", enabled, message, reply)

    def set_dual_connection(self, enabled: bool) -> bool:
        if not self.set_feature("dual_enabled", enabled):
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
