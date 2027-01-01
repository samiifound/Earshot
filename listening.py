"""Counts how long the earbuds are worn and play sound each day, and how long a charge lasts.

Everything stays on this PC, unless it is synced with a phone; see wifi_sync.py.
"""

import datetime
import time
from collections.abc import Callable

import settings

FILE = "listening.json"
KEEP_DAYS = 400
SHOW_DAYS = 31
SAVE_EVERY = 120  # seconds of listening
SAVE_WORN_EVERY = 5  # minutes
ENOUGH_DROP = 15  # percent used in a month before its battery life means anything
BIGGEST_STEP = 5  # percent; a bigger jump is a swapped or freshly reported earbud
KINDS = ("cancelling", "transparency", "off")
MIDNIGHT = 24 * 60


def kind_of(mode: str) -> str:
    if mode.startswith("ANC_"):
        return "cancelling"
    return "transparency" if mode == "TRANSPARENCY" else "off"


def clean_spans(table) -> dict[str, list[int]]:
    """Minutes of the day, as start, end, start, end, for each date."""
    if not isinstance(table, dict):
        return {}
    return {
        day: list(row)
        for day, row in table.items()
        if isinstance(row, list)
        and len(row) % 2 == 0
        and all(isinstance(n, int) and 0 <= n <= MIDNIGHT for n in row)
        and row == sorted(row)
    }


def add_span(row: list[int], start: int, end: int):
    """Adds a stretch that comes after the others, and joins it to the last one if they touch."""
    if row and start <= row[-1]:
        row[-1] = max(row[-1], end)
    else:
        row += [start, end]


def minutes_in(rows: list[list[int]]) -> int:
    """The minutes that are in any of the rows. Two devices may have seen the same ones."""
    spans = [span for row in rows for span in zip(row[::2], row[1::2], strict=True)]
    joined: list[int] = []
    for start, end in sorted(spans):
        add_span(joined, start, end)
    return sum(joined[1::2]) - sum(joined[::2])


class ListeningLog:
    def __init__(
        self,
        folder: str = settings.FOLDER,
        now: Callable[[], datetime.datetime] = datetime.datetime.now,
    ):
        self._folder = folder
        self._now = now
        saved = settings.load(FILE, folder)
        self._days = self._clean(saved.get("days"), len(KINDS))  # seconds per kind
        self._drain = self._clean(saved.get("drain"), 4)  # month: noise control s, %, off s, %
        self._worn = clean_spans(saved.get("worn"))
        self._others: list[dict] = []  # what synced devices counted
        self._last: tuple | None = None
        self._unsaved = 0.0

    @staticmethod
    def _clean(table, width: int) -> dict[str, list[float]]:
        if not isinstance(table, dict):
            return {}
        return {
            key: [float(n) for n in row]
            for key, row in table.items()
            if isinstance(row, list)
            and len(row) == width
            and all(isinstance(n, (int, float)) for n in row)
        }

    def add(self, seconds: float, mode: str, battery: dict) -> bool:
        """Counts a stretch of listening. True when the pages should hear about it."""
        date = self._now().date()
        kind = KINDS.index(kind_of(mode))
        day = self._days.setdefault(date.isoformat(), [0.0] * len(KINDS))
        day[kind] += seconds
        self._add_drain(seconds, f"{date:%Y-%m}", 2 if mode == "OFF" else 0, battery)
        self._unsaved += seconds
        if self._unsaved < SAVE_EVERY:
            return False
        self.save()
        return True

    def wear(self, seconds: float) -> bool:
        """They were in an ear until now. True when the pages should hear about it."""
        now = self._now()
        start = max(now - datetime.timedelta(seconds=seconds), now.replace(hour=0, minute=0))
        row = self._worn.setdefault(now.date().isoformat(), [])
        before = sum(row)
        add_span(row, start.hour * 60 + start.minute, now.hour * 60 + now.minute + 1)
        if sum(row) == before or row[-1] % SAVE_WORN_EVERY:
            return False
        self.save()
        return True

    def _add_drain(self, seconds: float, month: str, at: int, battery: dict):
        sides = [s for s in ("left", "right") if battery.get(s) is not None]
        if not sides or any(
            battery.get(f"charging_{s}") or battery.get(f"docked_{s}") for s in sides
        ):
            self._last = None
            return
        level = sum(battery[s] for s in sides) / len(sides)
        before, self._last = self._last, (sides, at, level)
        if before is None or before[:2] != (sides, at):
            return
        drop = before[2] - level
        if 0 <= drop <= BIGGEST_STEP:
            row = self._drain.setdefault(month, [0.0] * 4)
            row[at] += seconds
            row[at + 1] += drop

    def pause(self):
        """Nothing is playing. The battery used until the next sound doesn't count."""
        self._last = None

    def save(self):
        self._unsaved = 0.0
        for table in (self._days, self._worn):
            for old in sorted(table)[:-KEEP_DAYS]:
                del table[old]
        for old in sorted(self._drain)[:-24]:
            del self._drain[old]
        data = {"days": self._days, "drain": self._drain, "worn": self._worn}
        settings.save(FILE, data, self._folder)

    def own(self) -> dict:
        """What this PC counted, for other devices."""
        return {
            name: {key: [round(n, 1) for n in row] for key, row in table.items()}
            for name, table in (("days", self._days), ("drain", self._drain), ("worn", self._worn))
        }

    def set_others(self, logs: list[dict]):
        self._others = logs

    def _with_others(self, name: str, own: dict) -> dict[str, list[float]]:
        total = {key: list(row) for key, row in own.items()}
        for log in self._others:
            for key, row in log[name].items():
                mine = total.get(key, [0.0] * len(row))
                total[key] = [a + b for a, b in zip(mine, row, strict=True)]
        return total

    @staticmethod
    def _minutes(*logs: dict) -> dict[str, list[float]]:
        dates = sorted({day for log in logs for day in (*log["days"], *log["worn"])})
        table = {}
        for day in dates[-SHOW_DAYS:]:
            heard = [log["days"][day] for log in logs if day in log["days"]]
            minutes = [round(sum(kind) / 60, 1) for kind in zip(*heard, strict=True)] or [0, 0, 0]
            worn = minutes_in([log["worn"][day] for log in logs if day in log["worn"]])
            table[day] = [*minutes, max(worn, round(sum(minutes), 1))]
        return table

    def summary(self) -> dict:
        """What the Stats page shows; see listening.js.

        For each day the minutes of each kind and the minutes in an ear, for everything together
        and for each device. And the minutes a full charge lasted in each month.
        """
        own = {"days": self._days, "worn": self._worn}
        drain = self._with_others("drain", self._drain)

        def life(seconds: float, drop: float) -> int | None:
            return round(seconds / drop * 100 / 60) if drop >= ENOUGH_DROP else None

        return {
            "today": self._now().date().isoformat(),
            "days": self._minutes(own, *self._others),
            "devices": [
                {"name": log.get("name"), "days": self._minutes(log)}
                for log in ([own, *self._others] if self._others else [])
            ],
            "battery": {
                month: {"noise": life(*row[:2]), "off": life(*row[2:])}
                for month, row in drain.items()
                if row[1] >= ENOUGH_DROP or row[3] >= ENOUGH_DROP
            },
        }


class SoundWatch:
    """Looks at what is playing every couple of seconds, for the listening log and auto modes."""

    EVERY = 2.0
    ASK_EVERY = 16.0  # between asking the buds whether they are in an ear

    def __init__(self, playing, is_earbuds, transport, auto_modes, log, on_listening):
        self._playing = playing
        self._is_earbuds = is_earbuds
        self._transport = transport
        self._auto_modes = auto_modes
        self._log = log
        self._on_listening = on_listening
        self._running = True
        self._quiet = 0.0  # seconds since the buds were last heard or asked
        self._worn = False

    def stop(self):
        self._running = False
        self._auto_modes.release()
        self._log.save()

    def run(self):
        before = time.monotonic()
        while self._running:
            time.sleep(self.EVERY)
            now = time.monotonic()
            passed, before = now - before, now
            # The PC slept, so nothing was heard for most of that time.
            self.look(passed if passed < self.EVERY * 5 else 0)

    def look(self, seconds: float):
        connected = self._transport.is_connected
        output, programs = "", set()
        if connected:
            try:
                output, programs = self._playing()
            except OSError as exc:  # no speakers or headphones at all
                print(f"[Sound] {exc}")
        self._auto_modes.update(connected, programs)
        news = False
        if programs and self._is_earbuds(output):
            self._worn, self._quiet = True, 0.0
            mode, battery = self._transport.current_mode.name, self._transport.battery_info
            news = self._log.add(seconds, mode, battery)
        else:
            self._log.pause()
            self._ask(connected, seconds)
        if connected and self._worn:
            news = self._log.wear(seconds) or news
        if news:
            self._on_listening()

    def _ask(self, connected: bool, seconds: float):
        if not connected:
            self._worn, self._quiet = False, self.ASK_EVERY  # ask as soon as they are back
            return
        self._quiet += seconds
        if self._quiet >= self.ASK_EVERY:
            self._quiet = 0.0
            # Buds that don't say count as worn: in the case they would disconnect.
            self._worn = self._transport.is_worn() is not False
