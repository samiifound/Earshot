"""Where Earshot lives on a PC, for the installer and the uninstaller."""

import os
import subprocess
import time
import winreg
from collections.abc import Callable

from settings import LOCAL_APP_DATA

NAME = "Earshot"
PROGRAMS = os.path.join(LOCAL_APP_DATA, "Programs")
INSTALL_DIR = os.path.join(PROGRAMS, NAME)
EXE = os.path.join(INSTALL_DIR, f"{NAME}.exe")
ICON = os.path.join(INSTALL_DIR, "app_icon.ico")
OLD_UNINSTALLER = os.path.join(INSTALL_DIR, "Uninstall.bat")  # before version 4.0
UNINSTALL_KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\RealmeBudsAir7"
UNINSTALL = "--uninstall"  # Earshot.exe opens the uninstaller with this

PATIENCE = 15  # seconds for Windows to let go of the files of an app that was just closed


def shell_folder(name: str) -> str:
    """Where Windows keeps the Desktop or the Start menu, also when OneDrive has moved it."""
    key = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders"
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as k:
        return winreg.QueryValueEx(k, name)[0]


def shortcut(folder: str, name: str = NAME) -> str:
    return os.path.join(shell_folder(folder), f"{name}.lnk")


def run_hidden(*command: str) -> subprocess.CompletedProcess:
    return subprocess.run(command, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)


def quoted(text: str) -> str:
    """As a PowerShell string that is taken literally."""
    return "'" + text.replace("'", "''") + "'"


def retry(action: Callable[[], None]):
    deadline = time.monotonic() + PATIENCE
    while True:
        try:
            action()
            return
        except PermissionError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.25)


def remove(path: str):
    if os.path.exists(path):
        retry(lambda: os.remove(path))


def remove_if_empty(folder: str):
    if os.path.isdir(folder) and not os.listdir(folder):
        os.rmdir(folder)
