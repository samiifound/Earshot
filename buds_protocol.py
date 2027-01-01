"""The Bluetooth messages of realme, OPPO and OnePlus earbuds (OPOv1, as used by HeyMelody).

A message: AA | length | 00 00 | command (2) | sequence | payload length (2) | payload
Numbers are little-endian. The length counts everything after itself.
"""

import struct
from enum import Enum


class ANCMode(Enum):
    OFF = 0x01
    TRANSPARENCY = 0x02
    ANC_MILD = 0x04
    ANC_MAX = 0x08
    ANC_MODERATE = 0x10
    ANC_SMART = 0x20
    ANC_ADAPTIVE = 0x100  # not on realme buds; the others get their numbers from models.py

    @classmethod
    def from_value(cls, value: int) -> "ANCMode":
        try:
            return cls(value)
        except ValueError:
            return cls.OFF

    @property
    def is_anc(self) -> bool:
        return self.name.startswith("ANC_")

    @property
    def label(self) -> str:
        if self.is_anc:
            return f"Cancelling, {self.name.removeprefix('ANC_').title()}"
        return "Transparency" if self == ANCMode.TRANSPARENCY else "Noise control off"


class BudsProtocol:
    SYNC_BYTE = 0xAA

    CMD_HELLO = 0x0100
    CMD_QUERY_PRODUCT = 0x0103
    CMD_QUERY_FIRMWARE = 0x0105
    CMD_QUERY_BATTERY = 0x0106
    CMD_QUERY_GESTURES = 0x0108
    CMD_QUERY_WORN = 0x0109
    CMD_QUERY_COLOR = 0x010B
    CMD_QUERY_ANC = 0x010C
    CMD_QUERY_FEATURES = 0x010D
    CMD_QUERY_VOLUME_ENHANCER = 0x0110
    CMD_QUERY_DUAL_DEVICES = 0x0112
    CMD_QUERY_EQ = 0x010F
    CMD_QUERY_EQ_PRESETS = 0x0122
    CMD_RING = 0x0400
    CMD_SET_GESTURE = 0x0401
    CMD_SET_FEATURE = 0x0403
    CMD_QUERY_BEEP = 0x0130
    CMD_SET_ANC = 0x0404
    CMD_SET_BEEP = 0x0427
    CMD_SELECT_EQ = 0x0406
    CMD_SET_VOLUME_ENHANCER = 0x0407
    CMD_DEVICE_ACTION = 0x040B
    CMD_SET_EQ_PRESET = 0x0418
    CMD_AUTH = 0x8500

    RSP_BROADCAST = 0x0204  # sent by the buds on their own when something changes
    RSP_HELLO = 0x8100
    RSP_EQ_CHANGED = 0x0504
    RSP_QUERY_PRODUCT = 0x8103
    RSP_QUERY_FIRMWARE = 0x8105
    RSP_QUERY_BATTERY = 0x8106
    RSP_QUERY_GESTURES = 0x8108
    RSP_QUERY_WORN = 0x8109
    RSP_QUERY_COLOR = 0x810B
    RSP_QUERY_ANC = 0x810C
    RSP_QUERY_FEATURES = 0x810D
    RSP_QUERY_VOLUME_ENHANCER = 0x8110
    RSP_QUERY_DUAL_DEVICES = 0x8112
    RSP_QUERY_EQ = 0x810F
    RSP_QUERY_EQ_PRESETS = 0x8122
    RSP_ACK_RING = 0x8400
    RSP_ACK_GESTURE = 0x8401
    RSP_QUERY_BEEP = 0x8130
    RSP_ACK_FEATURE = 0x8403
    RSP_ACK_VOLUME_ENHANCER = 0x8407
    RSP_ACK_BEEP = 0x8427
    RSP_ACK_ANC = 0x8404
    RSP_ACK_SELECT_EQ = 0x8406
    RSP_ACK_EQ_PRESET = 0x8418

    AUTH_TOKEN = b"\x00\xb5\x50\xa0\x69"  # the same on every device

    FEATURES = {
        0x04: "in_ear",
        0x06: "game_mode",
        0x08: "auto_answer",
        0x09: "voice_enhancement",
        0x11: "dual_enabled",
        0x18: "hi_res",
        0x1A: "wind_noise",
        0x1B: "spatial_audio",
    }
    # On other models only. They are asked for apart: some buds hang up on a long question.
    EXTRAS = {
        0x16: "lost_alert",
        0x1C: "smart_volume",
        0x1D: "bass_boost",
        0x26: "find_phone",
        0x32: "conversation",
        0x37: "swift_pair",
        0x3A: "sleep_pause",
        0x3B: "head_gestures",
    }
    SWITCHES = {**FEATURES, **EXTRAS}
    # The buds answer the greeting with a row of bits, one for each group of commands they know.
    ABILITIES = {"ring": (5,), "noise": (8,), "eq": (10, 34), "beep": (57,)}
    EQ_HZ = (62, 250, 1000, 4000, 8000, 16000)
    EQ_LIMIT = 6
    # Every touch action the app has a name for; see GESTURE_LABELS in state.js.
    GESTURE_ACTIONS = bytes(
        (0x1F, 0x1B, 0x1A, 0x11, 0x0D, 0x0C, 0x0B, 0x08, 0x06, 0x05, 0x04, 0x03, 0x01, 0x00)
    )
    SWIPE_ACTIONS = bytes((0x0A, 0x07))  # tracks and volume, on other models only
    SIDES = {"left": 0x01, "right": 0x02}
    GESTURES = {
        "single": 0x01,
        "double": 0x02,
        "triple": 0x03,
        "hold": 0x04,
        "slide": 0x05,
        "long": 0x06,
    }
    TOUCH_AREA = 0x01
    CYCLE_ALL = 0x0B  # off 1, transparency 2, noise cancelling 8

    def __init__(self):
        self._sequence = 0

    # Messages to the buds

    def build_frame(self, command: int, payload: bytes = b"") -> bytes:
        self._sequence = self._sequence % 255 + 1
        body = struct.pack("<HHBH", 0, command, self._sequence, len(payload)) + payload
        return bytes((self.SYNC_BYTE, len(body))) + body

    def build_hello(self) -> bytes:
        return self.build_frame(self.CMD_HELLO)

    def build_auth_token(self) -> bytes:
        return self.build_frame(self.CMD_AUTH, self.AUTH_TOKEN)

    def build_query_battery(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_BATTERY)

    def build_query_firmware(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_FIRMWARE)

    def build_query_product(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_PRODUCT)

    def build_query_color(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_COLOR)

    def build_query_anc(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_ANC, b"\x01\x01")

    def build_set_anc(self, mode: ANCMode) -> bytes:
        return self.build_frame(self.CMD_SET_ANC, bytes((0x01, 0x01, mode.value)))

    def build_set_anc_bit(self, bit: int) -> bytes:
        """For OPPO and OnePlus buds, which number their modes as bits in a mask."""
        return self.build_frame(self.CMD_SET_ANC, b"\x01\x01" + self._mask(1 << bit))

    @staticmethod
    def _mask(value: int) -> bytes:
        return value.to_bytes(max(1, (value.bit_length() + 7) // 8), "little")

    def build_query_anc_cycle(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_ANC, b"\x02\x01")

    def build_set_anc_cycle(self, mask: int) -> bytes:
        return self.build_frame(self.CMD_SET_ANC, bytes((0x02, 0x01, mask & self.CYCLE_ALL)))

    def build_set_anc_cycle_bits(self, mask: int) -> bytes:
        return self.build_frame(self.CMD_SET_ANC, b"\x02\x01" + self._mask(mask))

    def build_query_gestures(self, with_swipes: bool = False) -> bytes:
        actions = self.GESTURE_ACTIONS + (self.SWIPE_ACTIONS if with_swipes else b"")
        return self.build_frame(self.CMD_QUERY_GESTURES, bytes((len(actions),)) + actions)

    def build_set_gesture(self, side: str, gesture: str, action: int) -> bytes:
        where = (0x01, self.SIDES[side], self.TOUCH_AREA, self.GESTURES[gesture])
        return self.build_frame(self.CMD_SET_GESTURE, bytes((*where, action)))

    def build_query_features(self) -> bytes:
        return self.build_frame(
            self.CMD_QUERY_FEATURES, bytes((len(self.FEATURES), *self.FEATURES))
        )

    def build_query_extras(self, names: set[str]) -> bytes:
        codes = [code for code, name in self.EXTRAS.items() if name in names]
        return self.build_frame(self.CMD_QUERY_FEATURES, bytes((len(codes), *codes)))

    def build_query_beep(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_BEEP)

    def build_set_beep(self, level: int) -> bytes:
        return self.build_frame(self.CMD_SET_BEEP, bytes((level,)))

    def build_set_feature(self, name: str, enabled: bool) -> bytes:
        feature = next(code for code, known in self.SWITCHES.items() if known == name)
        return self.build_frame(self.CMD_SET_FEATURE, bytes((feature, enabled)))

    def build_query_volume_enhancer(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_VOLUME_ENHANCER)

    def build_set_volume_enhancer(self, enabled: bool) -> bytes:
        return self.build_frame(self.CMD_SET_VOLUME_ENHANCER, bytes((enabled,)))

    def build_query_dual_devices(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_DUAL_DEVICES)

    def build_device_action(self, mac: bytes, action: int) -> bytes:
        """action: 0 disconnects, 1 connects, 2 forgets. mac is in the order the buds sent it."""
        return self.build_frame(self.CMD_DEVICE_ACTION, b"\x01" + mac[:6] + bytes((action,)))

    def build_query_worn(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_WORN)

    def build_ring(self, on: bool) -> bytes:
        return self.build_frame(self.CMD_RING, bytes((on,)))

    def build_query_eq(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_EQ)

    def build_query_eq_presets(self) -> bytes:
        return self.build_frame(self.CMD_QUERY_EQ_PRESETS)

    def build_select_eq(self, preset_id: int) -> bytes:
        return self.build_frame(self.CMD_SELECT_EQ, bytes((preset_id,)))

    def build_set_eq_preset(self, preset_id: int | None, name: str, gains: list[int]) -> bytes:
        """Saves and selects a preset, or makes a new one if there is no id yet."""
        text = name.encode()
        head = (0x01 if preset_id is None else 0x02, -self.EQ_LIMIT & 0xFF, self.EQ_LIMIT)
        bands = b"".join(
            struct.pack("<Hb", hz, gain) for hz, gain in zip(self.EQ_HZ, gains, strict=True)
        )
        payload = bytes((*head, preset_id or 0, len(text))) + text + bytes((len(gains),)) + bands
        return self.build_frame(self.CMD_SET_EQ_PRESET, payload)

    # Messages from the buds

    @classmethod
    def parse_frames(cls, data: bytes) -> tuple[list[dict], bytes]:
        """Returns the decoded messages and any bytes left over from an unfinished one."""
        frames = []
        start = 0
        while start < len(data):
            if data[start] != cls.SYNC_BYTE:
                start += 1
                continue
            # From 128 up the length takes more bytes: 7 bits each, low bits first.
            length = shift = 0
            at = start + 1
            while at < len(data) and shift < 21:
                byte = data[at]
                length |= (byte & 0x7F) << shift
                shift += 7
                at += 1
                if byte < 0x80:
                    break
            else:
                if shift < 21:
                    break  # the length itself hasn't fully arrived
                start += 1  # not a real message
                continue
            if at + length > len(data):
                break
            if length >= 7:
                frames.append(cls.decode(data[at : at + length]))
            start = at + length
        return frames, data[start:]

    @classmethod
    def decode(cls, body: bytes) -> dict:
        """Reads one message. Values the app understands are added under their own names."""
        _, command, _, size = struct.unpack_from("<HHBH", body)
        payload = body[7 : 7 + size]
        frame = {"cmd": command, "payload": payload}

        if command == cls.RSP_BROADCAST:
            frame.update(cls._decode_broadcast(payload))
        elif command == cls.RSP_QUERY_BATTERY:
            frame.update(cls._decode_battery(payload))
        elif command == cls.RSP_EQ_CHANGED:
            frame["eq_changed"] = True
        elif command == cls.RSP_QUERY_WORN and payload[:1] == b"\x00":
            frame.update(cls._decode_places(payload[2:]))
        elif len(payload) < 2 or payload[0] != 0x00:  # the answers below start with a status
            pass
        elif command == cls.RSP_HELLO:
            bits = int.from_bytes(payload[1:], "little")
            frame["abilities"] = {
                name: all(bits >> bit & 1 for bit in needed)
                for name, needed in cls.ABILITIES.items()
            }
        elif command == cls.RSP_QUERY_EQ:
            frame["eq_id"] = payload[1]
        elif command == cls.RSP_QUERY_EQ_PRESETS:
            frame["eq_presets"] = cls._decode_eq_presets(payload[2:], payload[1])
        elif command == cls.RSP_QUERY_FIRMWARE:
            frame["firmware"] = cls._decode_firmware(payload[2:])
        elif command == cls.RSP_QUERY_PRODUCT:
            frame["product"] = payload[1:4][::-1].hex().upper()
        elif command == cls.RSP_QUERY_COLOR:
            frame["color_id"] = payload[1]
        elif command == cls.RSP_QUERY_ANC and len(payload) >= 4:
            frame.update(cls._decode_noise_bits(payload[1:]))
            if payload[3] == 0:
                pass
            elif payload[1] == 0x01:
                frame["anc_mode"] = ANCMode.from_value(payload[3])
            elif payload[1] == 0x02:
                frame["anc_cycle_mask"] = payload[3] & cls.CYCLE_ALL
        elif command == cls.RSP_QUERY_GESTURES:
            frame.update(cls._decode_gestures(payload[2:], payload[1]))
        elif command == cls.RSP_QUERY_FEATURES:
            pairs = zip(payload[2::2], payload[3::2], strict=False)
            for _, (code, value) in zip(range(payload[1]), pairs, strict=False):
                if code in cls.SWITCHES:
                    frame[cls.SWITCHES[code]] = bool(value)
        elif command == cls.RSP_QUERY_BEEP:
            frame["beep_volume"] = payload[1]
        elif command == cls.RSP_QUERY_VOLUME_ENHANCER:
            frame["volume_enhancer"] = bool(payload[1])
        elif command == cls.RSP_QUERY_DUAL_DEVICES:
            frame["dual_devices"] = cls._decode_devices(payload[1:])
        return frame

    @classmethod
    def _decode_broadcast(cls, payload: bytes) -> dict:
        kind = payload[:1]
        if kind == b"\x01" and len(payload) >= 3:
            return cls._decode_battery(payload[1:])
        if kind == b"\x02":
            return cls._decode_places(payload[2:])
        if kind == b"\x03" and len(payload) >= 4:
            bits = cls._decode_noise_bits(payload[1:])
            if payload[1] == 0x01:
                return {"anc_mode": ANCMode.from_value(payload[3]), **bits}
            if payload[1] == 0x02:
                return {"anc_cycle_mask": payload[3] & cls.CYCLE_ALL, **bits}
        if kind == b"\x06" and len(payload) >= 2:
            return {"dual_devices": cls._decode_devices(payload[1:])}
        return {}

    @staticmethod
    def _decode_noise_bits(payload: bytes) -> dict:
        """The same answer as OPPO and OnePlus buds mean it: what, which, then a mask."""
        names = {b"\x01\x01": "noise_bits", b"\x02\x01": "cycle_bits"}
        name = names.get(payload[:2])
        return {name: int.from_bytes(payload[2:6], "little")} if name else {}

    @staticmethod
    def _decode_places(data: bytes) -> dict:
        """Part and place for each. Bit 0 of a place: out of the case, bit 1: in an ear."""
        sides = {1: "left", 2: "right"}
        places = {
            sides[part]: place
            for part, place in zip(data[::2], data[1::2], strict=False)
            if part in sides
        }
        if not places:
            return {"worn": False}
        return {
            "worn": any(place & 0x02 for place in places.values()),
            "docked": {side: not place & 0x01 for side, place in places.items()},
        }

    @staticmethod
    def _decode_battery(payload: bytes) -> dict:
        """[status], count, then part and level for each. The top bit of a level means charging."""
        if len(payload) >= 3 and payload[0] == 0x00 and payload[1] in (1, 2, 3, 4):
            payload = payload[2:]
        elif payload[:1] in (b"\x01", b"\x02", b"\x03", b"\x04"):
            payload = payload[1:]

        battery = {}
        for part, value in zip(payload[::2], payload[1::2], strict=False):
            level, charging = value & 0x7F, bool(value & 0x80)
            if level > 100:
                continue
            if part in (1, 2):
                side = "left" if part == 1 else "right"
                battery.update({side: level, f"charging_{side}": charging})
            elif part == 3:
                battery.update({"case": level or None, "charging_case": charging})
            elif part == 4:
                battery.update({"left": level, "right": level})
        return battery

    @staticmethod
    def _decode_firmware(data: bytes) -> dict:
        """Text: part, kind and version, over and over. Kind 2 is the version realme Link shows."""
        words = data.decode("ascii", errors="replace").rstrip("\x00").split(",")
        parts = {"1": "left", "2": "right", "3": "case"}
        return {
            parts[part]: version
            for part, kind, version in zip(words[::3], words[1::3], words[2::3], strict=False)
            if part in parts and kind == "2"
        }

    @classmethod
    def _decode_gestures(cls, data: bytes, count: int) -> dict:
        sides = {code: name for name, code in cls.SIDES.items()}
        names = {code: name for name, code in cls.GESTURES.items()}
        gestures = {}
        for at in range(0, min(count * 4, len(data) - 3), 4):
            side, area, gesture, action = data[at : at + 4]
            if side in sides and gesture in names and area == cls.TOUCH_AREA:
                gestures[sides[side], names[gesture]] = action
        return {"gestures": gestures} if gestures else {}

    @staticmethod
    def _decode_eq_presets(data: bytes, count: int) -> list[dict]:
        """For each: selected, lowest, highest, id, name length, name, count, then the bands."""
        presets = []
        at = 0
        for _ in range(count):
            name_at = at + 5
            if name_at > len(data):
                break
            name_end = name_at + data[at + 4]
            if name_end >= len(data):
                break
            bands_at = name_end + 1
            end = bands_at + data[name_end] * 3
            if end > len(data):
                break
            presets.append(
                {
                    "id": data[at + 3],
                    "selected": data[at] == 0x01,
                    "name": data[name_at:name_end].decode("utf-8", errors="replace"),
                    "gains": [gain for _, gain in struct.iter_unpack("<Hb", data[bands_at:end])],
                }
            )
            at = end
        return presets

    @staticmethod
    def _decode_devices(data: bytes) -> list[dict]:
        """Count, then for each: address (6, reversed), size, state, flags, name length, name."""
        devices = []
        at = 1
        for _ in range(data[0] if data else 0):
            if at + 7 > len(data):
                break
            mac, size = data[at : at + 6], data[at + 6]
            entry = data[at + 7 : at + 7 + size]
            at += 7 + size
            if size < 3 or len(entry) < size:
                break
            state, flags, name_length = entry[:3]
            name = entry[3 : 3 + name_length].decode("utf-8", errors="replace").rstrip("\x00")
            devices.append(
                {
                    "name": name or "Unknown Device",
                    "mac": ":".join(f"{byte:02X}" for byte in reversed(mac)),
                    "mac_hex": mac.hex(),
                    "connected": state == 0x02,
                    "is_this_device": bool(flags & 0x01),
                    "is_playing": bool(flags & 0x04),
                }
            )
        return devices
