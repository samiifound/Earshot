"""Reads and writes the app's settings, one small JSON file each."""

import json
import os

LOCAL_APP_DATA = os.environ.get("LOCALAPPDATA", os.path.expanduser(r"~\AppData\Local"))
# Named after the first version of the app. Another folder would lose what people have saved.
FOLDER = os.path.join(LOCAL_APP_DATA, "Realme Buds Air 7")


def load(name: str, folder: str = FOLDER) -> dict:
    """Returns the saved settings, or an empty dict if there are none or the file is damaged."""
    try:
        with open(os.path.join(folder, name), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save(name: str, data: dict, folder: str = FOLDER) -> bool:
    try:
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
            json.dump(data, f)
        return True
    except OSError as exc:
        print(f"[Settings] Couldn't save {name}: {exc}")
        return False
