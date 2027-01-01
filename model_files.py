"""The 3D drawings of the earbuds. Most come with the app; a newer one is downloaded and kept."""

import base64
import hashlib
import json
import os
import re
import threading
import time
import urllib.request
from collections.abc import Callable

import settings
from windows import APP_DIR

SOURCE = "https://raw.githubusercontent.com/samiifound/Earshot/main/models/"
FOLDER = os.path.join(settings.FOLDER, "models")
BUILT_IN = os.path.join(APP_DIR, "models")
CATALOG = "models.json"
PLAIN = "plain"  # stands in for earbuds without a drawing
ASK_AGAIN = 600  # seconds, if there was no answer or no drawing
TIMEOUT = 15


def _open(url: str):
    request = urllib.request.Request(url, headers={"User-Agent": "Earshot"})
    return urllib.request.urlopen(request, timeout=TIMEOUT)


def find(catalog: dict, name: str, product: str | None = None) -> str | None:
    """The key of the model with this Bluetooth name, or else with this product number."""
    for key, model in catalog.items():
        if re.search(model["match"], name, re.IGNORECASE):
            return key
    for key, model in catalog.items():
        if product and product in model.get("products", ()):
            return key
    return None


class ModelFiles:
    def __init__(self, folder: str = FOLDER, open_url: Callable = _open, built_in: str = BUILT_IN):
        self._folder = folder
        self._built_in = built_in
        self._open = open_url
        self._asked = -float(ASK_AGAIN)
        self._guard = threading.Lock()

    def get(self, name: str, product: str | None = None) -> dict | None:
        """All that the pages need to draw this model, or None if there is no drawing of it yet."""
        with self._guard:
            try:
                return self._get(name, product)
            except (OSError, ValueError, KeyError, TypeError, re.error) as exc:
                print(f"[Models] {exc}")
                return None

    def list(self) -> list[dict]:
        """Every model with a drawing: its name, and a tint for each of its colours."""
        catalog = settings.load(CATALOG, self._folder) | settings.load(CATALOG, self._built_in)
        return [
            {
                "name": model["title"],
                "colors": model.get("tints") or [c["chip"][0] for c in model["colors"].values()],
            }
            for key, model in catalog.items()
            if key != PLAIN
        ]

    def _get(self, name: str, product: str | None) -> dict | None:
        catalog = settings.load(CATALOG, self._built_in)
        if not find(catalog, name, product):
            catalog = settings.load(CATALOG, self._folder)
        if not find(catalog, name, product) and self._may_ask():
            catalog = json.loads(self._download(CATALOG))
            settings.save(CATALOG, catalog, self._folder)
        key = find(catalog, name, product)
        if not key:
            return None
        model = dict(catalog[key])
        files = [base64.b64encode(self._file(file)).decode() for file in model.get("files", ())]
        model["files"] = [f"data:application/octet-stream;base64,{file}" for file in files]
        return {**model, "id": key}

    def _may_ask(self) -> bool:
        if time.monotonic() - self._asked < ASK_AGAIN:
            return False
        self._asked = time.monotonic()
        return True

    def _file(self, file: dict) -> bytes:
        name = str(file["name"])
        if not re.fullmatch(r"[\w-]+\.bin", name):
            raise ValueError(f"Not a drawing: {name}")
        path = os.path.join(self._folder, name)
        for kept in (os.path.join(self._built_in, name), path):
            if os.path.exists(kept):
                with open(kept, "rb") as f:
                    data = f.read()
                if self._is_whole(data, file):
                    return data
        data = self._download(name)
        if not self._is_whole(data, file):
            raise ValueError(f"The download of {name} is damaged")
        with open(path, "wb") as f:
            f.write(data)
        return data

    @staticmethod
    def _is_whole(data: bytes, file: dict) -> bool:
        return hashlib.sha256(data).hexdigest() == file["sha256"]

    def _download(self, name: str) -> bytes:
        with self._open(SOURCE + name) as answer:
            return answer.read()
