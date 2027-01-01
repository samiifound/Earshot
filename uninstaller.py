"""The uninstaller: a window of its own, opened from the installed apps in Windows settings."""

import json
import os
import subprocess
import sys
import tempfile
import winreg
from collections.abc import Callable

import webview

import battery
import model_files
import settings
import windows
from installation import (
    EXE,
    ICON,
    INSTALL_DIR,
    NAME,
    OLD_UNINSTALLER,
    PATIENCE,
    UNINSTALL_KEY,
    quoted,
    remove,
    remove_if_empty,
    run_hidden,
    shortcut,
)
from ui.eq_backend import has_equalizer_apo, leave_equalizer_apo


def close_app():
    """Closes Earshot, but not this window, which is the same program."""
    ours = (os.getpid(), os.getppid())  # the packaged app runs as a pair
    others = [part for pid in ours for part in ("/FI", f"PID ne {pid}")]
    run_hidden("taskkill", "/F", "/IM", f"{NAME}.exe", *others)


def remove_settings():
    """Deletes what Earshot has saved, file by file, and nothing that isn't its own."""
    for folder in (model_files.FOLDER, settings.FOLDER, battery.FOLDER):
        if not os.path.isdir(folder):
            continue
        for file in os.listdir(folder):
            if file.endswith((".json", ".bin")):
                remove(os.path.join(folder, file))
        remove_if_empty(folder)


def unregister():
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY)
    except FileNotFoundError:
        pass


def remove_program_afterwards():
    """A program can't delete itself, so Windows does it once this window has closed."""
    if not getattr(sys, "frozen", False):
        return
    script = (
        f"Wait-Process -Id {os.getpid()},{os.getppid()} -ErrorAction SilentlyContinue;"
        f"for ($i = 0; $i -lt {PATIENCE * 4} -and (Test-Path -LiteralPath {quoted(EXE)}); $i++) {{"
        f"Remove-Item -LiteralPath {quoted(EXE)} -Force -ErrorAction SilentlyContinue;"
        "Start-Sleep -Milliseconds 250};"
        f"[IO.Directory]::Delete({quoted(INSTALL_DIR)})"  # only works on an empty folder
    )
    subprocess.Popen(
        ["powershell", "-NoProfile", "-Command", script],
        cwd=tempfile.gettempdir(),
        creationflags=subprocess.CREATE_NO_WINDOW,
    )


def uninstall(keep_settings: bool, report: Callable[[float, str], None]):
    report(0.1, "Closing Earshot if it's open")
    close_app()

    report(0.4, "Removing shortcuts")
    for folder in ("Desktop", "Programs"):
        remove(shortcut(folder))
    windows.set_start_with_windows(False)

    report(0.7, "Removing files")
    leave_equalizer_apo()
    if not keep_settings:
        remove_settings()
    for file in (ICON, OLD_UNINSTALLER):
        remove(file)

    unregister()
    windows.refresh_icons()
    remove_program_afterwards()


class UninstallBridge:
    """The methods the uninstall page can call."""

    def __init__(self):
        self._window = None
        self._busy = False

    def get_setup(self) -> dict:
        return {
            "theme": {"mode": windows.theme()},
            "folder": INSTALL_DIR,
            "hasEqualizer": has_equalizer_apo(),
        }

    def uninstall(self, keep_settings: bool) -> dict:
        self._busy = True
        try:
            uninstall(keep_settings, self._report)
            return {"ok": True, "note": ""}
        except OSError as exc:
            return {"ok": False, "note": exc.strerror or str(exc)}
        finally:
            self._busy = False

    def finish(self):
        self._window.destroy()

    def _report(self, progress: float, step: str):
        self._window.evaluate_js(f"window.__setupProgress?.({progress}, {json.dumps(step)});")

    def _on_loaded(self):
        hwnd = windows.handle(self._window)
        windows.style_window(hwnd, windows.theme())
        windows.set_icon(hwnd)

    def _on_closing(self) -> bool:
        return not self._busy


def main():
    windows.use_full_resolution()
    if not windows.can_show_pages():
        if windows.ask("Uninstall Earshot?\n\nYour settings and Stats stay on this PC."):
            uninstall(True, lambda progress, step: None)
        return
    bridge = UninstallBridge()
    window = webview.create_window(
        f"Uninstall {NAME}",
        url=os.path.join(windows.APP_DIR, "ui", "web", "uninstall.html"),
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
