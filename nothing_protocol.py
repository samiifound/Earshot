"""The Bluetooth messages of CMF and Nothing earbuds and headphones, in terms of BudsProtocol.

A message: 55 60 01 | command (2) | payload length (2) | sequence | payload | CRC-16 (2)
Numbers are little-endian. Questions are C0xx and their answers 40xx, settings are F0xx and the
answers to those 70xx, and news is E0xx.

The rest of the app asks for things as it does with other earbuds. Whatever these don't have becomes
an empty message, which is never sent.
"""

import struct

from buds_protocol import ANCMode, BudsProtocol

CHECKED = 0x20  # in the second byte: a checksum follows the payload
MOST = 1024  # a longer payload isn't the start of a real message

ASK_PRODUCT, ASK_BATTERY, ASK_NOISE = 0xC01C, 0xC007, 0xC01E
SET_NOISE = 0xF00F
BATTERY_NEWS, NOISE_NEWS = 0xE001, 0xE003

NOISE = {
    ANCMode.ANC_MAX: 1,
    ANCMode.ANC_MODERATE: 2,
    ANCMode.ANC_MILD: 3,
    ANCMode.ANC_ADAPTIVE: 4,
    ANCMode.OFF: 5,
    ANCMode.TRANSPARENCY: 7,
}
MODES = {number: mode for mode, number in NOISE.items()}
# The question and the command of each switch
SWITCHES = {
    "in_ear": (0xC00E, 0xF004),
    "game_mode": (0xC041, 0xF040),
    "bass_boost": (0xC04E, 0xF051),
    "spatial_audio": (0xC04F, 0xF052),
}
IN_EAR = 1  # its number in a list of settings


def _checksum(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = crc >> 1 ^ 0xA001 if crc & 1 else crc >> 1
    return crc


class NothingProtocol(BudsProtocol):
    def __init__(self):
        super().__init__()
        self._bass_level = 6  # as they report it, to send along

    # Messages to the buds

    def build_frame(self, command: int, payload: bytes = b"") -> bytes:
        """Only the questions that both kinds have. The others are below."""
        known = {self.CMD_QUERY_PRODUCT: ASK_PRODUCT, self.CMD_QUERY_BATTERY: ASK_BATTERY}
        return self._build(known[command]) if command in known else b""

    def _build(self, command: int, payload: bytes = b"") -> bytes:
        self._sequence = self._sequence % 255 + 1
        head = struct.pack("<3BHHB", 0x55, 0x60, 0x01, command, len(payload), self._sequence)
        return head + payload + struct.pack("<H", _checksum(head + payload))

    def build_query_anc(self) -> bytes:
        return self._build(ASK_NOISE)

    def build_set_anc(self, mode: ANCMode) -> bytes:
        return self._build(SET_NOISE, bytes((1, NOISE[mode], 0))) if mode in NOISE else b""

    def build_query_switch(self, name: str) -> bytes:
        return self._build(SWITCHES[name][0]) if name in SWITCHES else b""

    def build_set_feature(self, name: str, enabled: bool) -> bytes:
        if name not in SWITCHES:
            return b""
        payload = {
            "in_ear": (1, IN_EAR, enabled),
            "game_mode": (1 if enabled else 2, 0),
            "bass_boost": (enabled, self._bass_level),
            "spatial_audio": (enabled,),
        }[name]
        return self._build(SWITCHES[name][1], bytes(payload))

    # Messages from the buds

    def parse_frames(self, data: bytes) -> tuple[list[dict], bytes]:
        """Returns the decoded messages and any bytes left over from an unfinished one."""
        frames = []
        start = 0
        while start < len(data):
            if data[start] != 0x55:
                start += 1
                continue
            if start + 8 > len(data):
                break
            command, size = struct.unpack_from("<HH", data, start + 3)
            if size > MOST:
                start += 1
                continue
            body = start + 8 + size
            end = body + (2 if data[start + 1] & CHECKED else 0)
            if end > len(data):
                break
            if end > body and _checksum(data[start:body]) != int.from_bytes(
                data[body:end], "little"
            ):
                start += 1
                continue
            frames.append(self.decode(command, data[start + 8 : body]))
            start = end
        return frames, data[start:]

    def decode(self, command: int, payload: bytes) -> dict:
        """Reads one message, as the answer that other earbuds would have given."""
        if command == SET_NOISE - 0x8000:
            return {"cmd": self.RSP_ACK_ANC, "payload": b"\x00"}
        if command in {setting - 0x8000 for _, setting in SWITCHES.values()}:
            return {"cmd": self.RSP_ACK_FEATURE, "payload": b"\x00"}

        frame = {"cmd": command, "payload": payload}
        if command == ASK_PRODUCT - 0x8000 and len(payload) >= 2:
            frame |= {"cmd": self.RSP_QUERY_PRODUCT, "product": payload[1::-1].hex().upper()}
        elif command == ASK_BATTERY - 0x8000:
            frame |= {"cmd": self.RSP_QUERY_BATTERY, **self._decode_levels(payload)}
        elif command == BATTERY_NEWS:
            frame |= {"cmd": self.RSP_BROADCAST, **self._decode_levels(payload)}
        elif command in (ASK_NOISE - 0x8000, NOISE_NEWS):
            frame["cmd"] = self.RSP_BROADCAST if command == NOISE_NEWS else self.RSP_QUERY_ANC
            if payload[:1] == b"\x01" and len(payload) >= 2 and payload[1] in MODES:
                frame["anc_mode"] = MODES[payload[1]]
        else:
            for name, (question, _) in SWITCHES.items():
                if command == question - 0x8000:
                    frame |= {"cmd": self.RSP_QUERY_FEATURES, **self._decode_switch(name, payload)}
        return frame

    @staticmethod
    def _decode_levels(payload: bytes) -> dict:
        """Count, then part and level for each. The top bit of a level means charging."""
        parts = {2: ("left",), 3: ("right",), 4: ("case",), 6: ("left", "right")}  # 6: headphones
        battery = {}
        for part, value in zip(payload[1::2], payload[2::2], strict=False):
            if value & 0x7F > 100:
                continue
            for name in parts.get(part, ()):
                battery.update({name: value & 0x7F, f"charging_{name}": bool(value & 0x80)})
        return battery

    def _decode_switch(self, name: str, payload: bytes) -> dict:
        """Empty if they don't have it."""
        if name == "in_ear":  # a count, then a number and a value for each setting
            pairs = zip(payload[1::2], payload[2::2], strict=False)
            value = next((value for number, value in pairs if number == IN_EAR), None)
        else:
            value = payload[0] if payload else None
        if name == "bass_boost" and len(payload) >= 2 and payload[1]:
            self._bass_level = payload[1]  # at level 0 it would be on without doing anything
        if value not in ((0, 1, 2) if name == "game_mode" else (0, 1)):
            return {}
        return {name: value == 1}
