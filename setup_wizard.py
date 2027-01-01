"""The installer: copies Earshot into the user's profile, so it needs no administrator rights."""

import json
import os
import shutil
import subprocess
import winreg
from collections.abc import Callable

import webview

import windows
from installation import (
    EXE,
    ICON,
    INSTALL_DIR,
    NAME,
    OLD_UNINSTALLER,
    PROGRAMS,
    UNINSTALL,
    UNINSTALL_KEY,
    quoted,
    remove,
    remove_if_empty,
    retry,
    run_hidden,
    shortcut,
)
from ui.eq_backend import has_equalizer_apo
from version import VERSION

OLD_NAME = "Realme Buds Air 7"  # before version 2.4
FILES = windows.APP_DIR  # where the packaged installer unpacks what it carries
EQUALIZER_SETUP = "EqualizerAPO-x64-1.4.2.exe"


def installed_version() -> str | None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY) as k:
            return winreg.QueryValueEx(k, "DisplayVersion")[0]
    except OSError:
        return None


def current_choices() -> dict:
    """The switches to start with: the usual ones for a new install, unchanged for an update."""
    new = installed_version() is None

    def has_shortcut(folder):
        return new or any(os.path.exists(shortcut(folder, name)) for name in (NAME, OLD_NAME))

    return {
        "desktop": has_shortcut("Desktop"),
        "startMenu": has_shortcut("Programs"),
        "startup": windows.starts_with_windows(),
        "equalizer": False,
    }


def run_powershell(script: str) -> bool:
    return run_hidden("powershell", "-NoProfile", "-Command", script).returncode == 0


def remove_old_name():
    """Clears away the app under its old name. Its settings are still in use, so they stay."""
    old_dir = os.path.join(PROGRAMS, OLD_NAME)
    for file in (f"{OLD_NAME}.exe", "app_icon.ico", "Uninstall.bat"):
        remove(os.path.join(old_dir, file))
    for folder in ("Desktop", "Programs"):
        remove(shortcut(folder, OLD_NAME))
    remove_if_empty(old_dir)


def register():
    """Adds Earshot to the installed apps in Windows settings."""
    values = {
        "DisplayName": NAME,
        "DisplayVersion": VERSION,
        "Publisher": NAME,
        "DisplayIcon": ICON,
        "InstallLocation": INSTALL_DIR,
        "UninstallString": f'"{EXE}" {UNINSTALL}',
        "NoModify": 1,
        "NoRepair": 1,
    }
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY) as k:
        for name, value in values.items():
            kind = winreg.REG_DWORD if isinstance(value, int) else winreg.REG_SZ
            winreg.SetValueEx(k, name, 0, kind, value)


def set_shortcut(folder: str, wanted: bool):
    path = shortcut(folder)
    if not wanted:
        remove(path)
        return
    run_powershell(
        f"$s = (New-Object -ComObject WScript.Shell).CreateShortcut({quoted(path)});"
        f"$s.TargetPath = {quoted(EXE)};"
        f"$s.WorkingDirectory = {quoted(INSTALL_DIR)};"
        f"$s.IconLocation = {quoted(ICON + ',0')};"
        f"$s.Description = {quoted(NAME)};"
        "$s.Save()"
    )


def install_equalizer() -> bool:
    """Runs Equalizer APO's own setup, which asks for administrator rights itself."""
    path = quoted(os.path.join(FILES, EQUALIZER_SETUP))
    return run_powershell(f"Start-Process -FilePath {path} -Wait -ErrorAction Stop")


def install(choices: dict, report: Callable[[float, str], None]) -> str:
    """Installs or updates Earshot. Returns a note for the user, usually empty."""
    report(0.05, "Closing Earshot if it's open")
    for name in (NAME, OLD_NAME):
        run_hidden("taskkill", "/F", "/IM", f"{name}.exe")

    report(0.25, "Copying files")
    os.makedirs(INSTALL_DIR, exist_ok=True)
    retry(lambda: shutil.copyfile(os.path.join(FILES, f"{NAME}.exe"), EXE))
    shutil.copyfile(os.path.join(FILES, "app_icon.ico"), ICON)
    remove(OLD_UNINSTALLER)

    report(0.55, "Adding it to your apps")
    remove_old_name()
    register()

    report(0.7, "Setting up shortcuts")
    set_shortcut("Desktop", choices["desktop"])
    set_shortcut("Programs", choices["startMenu"])
    windows.set_start_with_windows(choices["startup"], f'"{EXE}"')
    windows.refresh_icons()

    if choices["equalizer"] and not has_equalizer_apo():
        report(0.85, "Finish the Equalizer APO setup in its own window")
        if not install_equalizer():
            return "Equalizer APO wasn't installed. Run this setup again to add it."
    return ""


class SetupBridge:
    """The methods the setup page can call."""

    def __init__(self):
        self._window = None
        self._busy = False

    def get_setup(self) -> dict:
        return {
            "theme": {"mode": windows.theme()},
            "version": VERSION,
            "installed": installed_version(),
            "folder": INSTALL_DIR,
            "hasEqualizer": has_equalizer_apo(),
            "choices": current_choices(),
        }

    def install(self, choices: dict) -> dict:
        self._busy = True
        try:
            return {"ok": True, "note": install(choices, self._report)}
        except OSError as exc:
            return {"ok": False, "note": exc.strerror or str(exc)}
        finally:
            self._busy = False

    def finish(self, open_app: bool):
        if open_app:
            subprocess.Popen([EXE], cwd=INSTALL_DIR)
        self._window.destroy()

    def _report(self, progress: float, step: str):
        self._window.evaluate_js(f"window.__setupProgress?.({progress}, {json.dumps(step)});")

    def _on_loaded(self):
        hwnd = windows.handle(self._window)
        windows.style_window(hwnd, windows.theme())
        windows.set_icon(hwnd)

    def _on_closing(self) -> bool:
        return not self._busy  # half an install helps nobody


def main():
    windows.use_full_resolution()
    if not windows.has_webview2():
        return
    bridge = SetupBridge()
    window = webview.create_window(
        f"{NAME} Setup",
        url=os.path.join(FILES, "ui", "web", "setup.html"),
        js_api=bridge,
        width=760,
        height=560,
        resizable=False,
        background_color=windows.BACKGROUND[windows.theme()],
    )
    bridge._window = window
    window.events.loaded += bridge._on_loaded
    window.events.closing += bridge._on_closing
    webview.start(gui="edgechromium")


if __name__ == "__main__":
    main()
