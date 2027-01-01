"""What two Earshot apps share, and how it is merged. SyncData.java does the same on the phone."""

import copy
import re
import time
import uuid
from collections.abc import Callable

import settings
from listening import clean_spans, minutes_in

FILE = "sync.json"
VALUES = ("name", "color", "eq", "presets", "hearing")
DAY, MONTH = re.compile(r"\d{4}-\d\d-\d\d"), re.compile(r"\d{4}-\d\d")
MOST_LOGS = 8


def _rows(table, key: re.Pattern, width: int) -> dict:
    if not isinstance(table, dict):
        return {}
    return {
        name: [float(n) for n in row]
        for name, row in table.items()
        if key.fullmatch(name)
        and isinstance(row, list)
        and len(row) == width
        and all(isinstance(n, (int, float)) and 0 <= n < 1e7 for n in row)
    }


def _clean_log(log) -> dict | None:
    if not isinstance(log, dict):
        return None
    worn = clean_spans(log.get("worn"))
    return {
        "name": str(log.get("name", ""))[:60],
        "days": _rows(log.get("days"), DAY, 3),
        "drain": _rows(log.get("drain"), MONTH, 4),
        "worn": {day: row for day, row in worn.items() if DAY.fullmatch(day)},
    }


def _heard(log: dict) -> float:
    worn = sum(minutes_in([row]) for row in log["worn"].values())
    return sum(map(sum, log["days"].values())) + worn * 60


class SyncData:
    """The shared settings, each with the time it was last changed, and everyone's listening."""

    def __init__(self, folder: str = settings.FOLDER, clock: Callable[[], float] = time.time):
        self._folder = folder
        self._clock = clock
        saved = settings.load(FILE, folder)
        self.key: str | None = saved.get("key") if isinstance(saved.get("key"), str) else None
        self.code: str | None = saved.get("code") if isinstance(saved.get("code"), str) else None
        self.id = saved.get("id") if isinstance(saved.get("id"), str) else uuid.uuid4().hex
        self.partner: dict | None = saved.get("partner")
        self.values = self._clean_values(saved.get("values"))
        self.logs = self._clean_logs(saved.get("logs"))

    def save(self):
        kept = ("key", "code", "id", "partner", "values", "logs")
        settings.save(FILE, {name: getattr(self, name) for name in kept}, self._folder)

    @staticmethod
    def _clean_values(values) -> dict:
        if not isinstance(values, dict):
            return {}
        return {
            name: [entry[0], entry[1]]
            for name, entry in values.items()
            if name in VALUES
            and isinstance(entry, list)
            and len(entry) == 2
            and isinstance(entry[0], (int, float))
        }

    @staticmethod
    def _clean_logs(logs) -> dict:
        if not isinstance(logs, dict):
            return {}
        cleaned = {str(who)[:64]: _clean_log(log) for who, log in logs.items()}
        return {who: log for who, log in list(cleaned.items())[:MOST_LOGS] if log}

    def forget(self):
        """Ends the sync, and drops what came from the other device."""
        self.key = self.code = self.partner = None
        self.values, self.logs = {}, {}
        self.save()

    def note(self, name: str, value, when: float | None = None):
        """Call when someone changes a setting.

        A change always counts as later than the one before it, even if the clock of the device
        that made that one is ahead.
        """
        if self.key is None:
            return
        if when is None:
            before = self.values[name][0] if name in self.values else 0
            when = max(self._clock(), before + 0.001)
        self.values[name] = [when, copy.deepcopy(value)]
        self.save()

    def bundle(self, name: str, log: dict) -> dict:
        """Everything to send. log is this device's own listening."""
        logs = {**self.logs, self.id: {"name": name, **log}}
        return {"id": self.id, "name": name, "values": self.values, "logs": logs}

    def merge(self, theirs) -> dict:
        """Takes in what is newer. Returns the settings that changed here."""
        if not isinstance(theirs, dict) or not isinstance(theirs.get("id"), str):
            raise ValueError("Not a bundle")
        changed = {}
        latest = self._clock() + 60  # a clock far ahead must not win forever
        for name, (when, value) in self._clean_values(theirs.get("values")).items():
            when = min(when, latest)
            mine = self.values.get(name)
            if mine is None or when > mine[0]:
                if mine is None or mine[1] != value:
                    changed[name] = value
                self.values[name] = [when, value]
        for who, log in self._clean_logs(theirs.get("logs")).items():
            if who == self.id:
                continue
            kept = self.logs.get(who)
            if kept is None or who == theirs["id"] or _heard(log) > _heard(kept):
                self.logs[who] = log
        return changed
