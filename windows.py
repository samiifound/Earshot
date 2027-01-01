"""What the app reads from Windows and changes in it: theme, title bar, icon and start-up."""

import ctypes
import os
import sys
import winreg

APP_DIR = os.path.dirname(os.path.abspath(__file__))
BACKGROUND = {"Dark": "#111111", "Light": "#EFEEEB"}  # --bg in tokens.css

RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "RealmeBudsControl"  # the first name of the app, kept so the entry isn't doubled

DWM_DARK_MODE, DWM_CORNERS, DWM_CAPTION_COLOR, DWM_BACKDROP = 20, 33, 35, 38


def theme() -> str:
    """Returns "Dark" or "Light", as chosen in Windows settings."""
    key = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as k:
            return "Light" if winreg.QueryValueEx(k, "AppsUseLightTheme")[0] else "Dark"
    except OSError:
        return "Dark"


def handle(window) -> int:
    """The native handle of a pywebview window, or 0 before it exists."""
    try:
        return int(window.native.Handle.ToInt64())
    except Exception:  # not created yet, or already closed
        return 0


def _set_dwm(hwnd: int, attribute: int, value: int):
    value = ctypes.c_int(value)
    ctypes.windll.dwmapi.DwmSetWindowAttribute(
        hwnd, attribute, ctypes.byref(value), ctypes.sizeof(value)
    )


def style_window(hwnd: int, mode: str, rounded: bool = False):
    """Colours the title bar like the page below it."""
    if not hwnd:
        return
    red, green, blue = bytes.fromhex(BACKGROUND[mode][1:])
    try:
        _set_dwm(hwnd, DWM_DARK_MODE, mode == "Dark")
        _set_dwm(hwnd, DWM_CAPTION_COLOR, blue << 16 | green << 8 | red)
        _set_dwm(hwnd, DWM_BACKDROP, 1)  # none
        if rounded:
            _set_dwm(hwnd, DWM_CORNERS, 2)
    except (AttributeError, OSError) as exc:
        print(f"[Windows] Couldn't style the window: {exc}")


def set_icon(hwnd: int):
    """Uses app_icon.ico for the window and its taskbar button, whatever the .exe was built with."""
    path = os.path.join(APP_DIR, "app_icon.ico")
    if not hwnd or not os.path.exists(path):
        return
    user32 = ctypes.WinDLL("user32")
    user32.LoadImageW.restype = ctypes.c_void_p
    user32.LoadImageW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p] + [ctypes.c_uint] * 4
    user32.SendMessageW.argtypes = [
        ctypes.c_void_p,
        ctypes.c_uint,
        ctypes.c_size_t,
        ctypes.c_void_p,
    ]
    for which, metric in ((0, 49), (1, 11)):  # small: title bar, big: taskbar
        size = user32.GetSystemMetrics(metric)
        icon = user32.LoadImageW(None, path, 1, size, size, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
        if icon:
            user32.SendMessageW(hwnd, 0x0080, which, icon)  # WM_SETICON


def starts_with_windows() -> bool:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
            winreg.QueryValueEx(k, RUN_NAME)
        return True
    except OSError:
        return False


def launch_command() -> str:
    command = f'"{sys.executable}"'
    if not getattr(sys, "frozen", False):
        command += f' "{os.path.join(APP_DIR, "app.py")}"'
    return command


def set_start_with_windows(enabled: bool, command: str = ""):
    try:
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
            if enabled:
                value = f"{command or launch_command()} --minimized"
                winreg.SetValueEx(k, RUN_NAME, 0, winreg.REG_SZ, value)
            else:
                winreg.DeleteValue(k, RUN_NAME)
    except FileNotFoundError:
        pass  # already off
    except OSError as exc:
        print(f"[Windows] Couldn't change the start-up entry: {exc}")


def use_full_resolution():
    """Keeps the windows sharp on screens with scaling. Call before the first window opens."""
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # per monitor
    except (AttributeError, OSError) as exc:
        print(f"[Windows] {exc}")


def ask(question: str) -> bool:
    """A plain yes or no, for when there are no pages to ask it on."""
    MB_YESNO, MB_ICONWARNING, IDYES = 0x04, 0x30, 6
    return (
        ctypes.windll.user32.MessageBoxW(0, question, "Earshot", MB_YESNO | MB_ICONWARNING) == IDYES
    )


def can_show_pages() -> bool:
    """The pages need Microsoft's WebView2. Windows 11 has it; some Windows 10 PCs don't."""
    from webview.platforms import winforms

    return winforms.is_chromium


def has_webview2() -> bool:
    """Offers the download if WebView2 is missing."""
    if can_show_pages():
        return True
    if ask(
        "Earshot needs Microsoft Edge WebView2, which isn't on this PC.\n\nOpen the download page?"
    ):
        os.startfile("https://developer.microsoft.com/microsoft-edge/webview2/#download")
    return False


def refresh_icons():
    """Tells Explorer that shortcuts and icons may have changed."""
    ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)  # SHCNE_ASSOCCHANGED
