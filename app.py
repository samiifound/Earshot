"""Starts Earshot and connects its parts: Bluetooth, windows, tray and walk-away lock."""

import ctypes
import sys
import threading
import time
from ctypes import wintypes

import sound_apps
import uninstaller
import windows
from bluetooth_transport import BluetoothTransport
from buds_protocol import ANCMode
from gui import BudsControlGUI
from installation import UNINSTALL
from listening import SoundWatch
from tray_app import BudsTray
from walk_lock import WalkAwayLock, bluetooth_link_state

MUTEX_NAME = "Local\\RealmeBudsAir7_SingleInstance_Mutex"
SHOW_EVENT_NAME = "Local\\RealmeBudsAir7_RestoreEvent"
ERROR_ALREADY_EXISTS = 183
EVENT_MODIFY_STATE = 0x0002

_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
_kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
_kernel32.CreateMutexW.restype = wintypes.HANDLE
_kernel32.CreateEventW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR]
_kernel32.CreateEventW.restype = wintypes.HANDLE
_kernel32.OpenEventW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
_kernel32.OpenEventW.restype = wintypes.HANDLE
_kernel32.SetEvent.argtypes = [wintypes.HANDLE]
_kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
_kernel32.CloseHandle.argtypes = [wintypes.HANDLE]


def claim_single_instance() -> bool:
    """False if Earshot is already running. Windows frees the claim when this process ends."""
    mutex = _kernel32.CreateMutexW(None, False, MUTEX_NAME)
    if ctypes.get_last_error() != ERROR_ALREADY_EXISTS:
        return True
    _kernel32.CloseHandle(mutex)
    return False


def show_running_instance():
    event = _kernel32.OpenEventW(EVENT_MODIFY_STATE, False, SHOW_EVENT_NAME)
    if event:
        _kernel32.SetEvent(event)
        _kernel32.CloseHandle(event)


def watch_for_second_start(on_start):
    """Calls on_start whenever someone opens the app again while it is running."""
    event = _kernel32.CreateEventW(None, False, False, SHOW_EVENT_NAME)

    def wait():
        while _kernel32.WaitForSingleObject(event, 0xFFFFFFFF) == 0:
            on_start()

    if event:
        threading.Thread(target=wait, daemon=True).start()


def main():
    if UNINSTALL in sys.argv:
        uninstaller.main()
        return
    if not claim_single_instance():
        show_running_instance()
        return
    windows.use_full_resolution()
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Earshot.App")
    if not windows.has_webview2():
        return

    transport = BluetoothTransport()
    transport.auto_detect_device()
    transport.link_state = lambda: bluetooth_link_state(transport.target_mac)
    walk_lock = WalkAwayLock(link_state=transport.link_state)

    def select_mode(mode: ANCMode) -> bool:
        if transport.set_anc_mode(mode):
            return True
        gui.update_anc_mode(transport.current_mode)
        if not transport.is_connected:
            tray.notify("Earbuds not connected", "Take them out of the case, close to this PC.")
        return False

    def exit_app():
        sound_watch.stop()
        gui.sync.stop()
        walk_lock.stop()
        if gui.state["ringing"]:
            transport.ring(False)
        transport.stop()
        tray.stop()
        gui.quit()

    gui = BudsControlGUI(
        transport=transport,
        walk_lock=walk_lock,
        on_mode_select=select_mode,
        on_exit=exit_app,
        start_minimized="--minimized" in sys.argv,
    )
    # The tray reports clicks on the thread that keeps the icon alive, so don't hold it up.
    tray = BudsTray(
        on_open=lambda: threading.Thread(target=gui.show_window, daemon=True).start(),
        on_menu=lambda x, y: threading.Thread(
            target=gui.show_tray_menu, args=(x, y), daemon=True
        ).start(),
    )

    sound_watch = SoundWatch(
        playing=sound_apps.playing,
        is_earbuds=sound_apps.is_earbuds,
        transport=transport,
        auto_modes=gui.auto_modes,
        log=gui.listening,
        on_listening=gui.on_listened,
    )
    gui.reminder.notify = tray.notify
    gui.updates.notify = tray.notify

    def look_at_the_clock():
        while not gui.exiting:
            gui.reminder.look()
            time.sleep(60)

    def on_state_change(connected: bool):
        walk_lock.on_connection(connected, dict(transport.battery_info))
        gui.update_connection_state(connected)
        tray.update_state(connected, transport.current_mode)
        if connected and not gui.connect_card.enabled:  # the card says it instead
            tray.notify("Earbuds connected", "Ready to use.")

    def on_mode_change(mode: ANCMode):
        gui.update_anc_mode(mode)
        tray.update_state(transport.is_connected, mode)

    transport.on_state_change = on_state_change
    transport.on_mode_change = on_mode_change
    transport.is_watched = gui.is_on_screen
    transport.on_battery_change = gui.update_battery
    transport.on_controls_change = gui.update_controls
    transport.on_connections_change = gui.update_connections
    transport.on_details_change = gui.update_details
    transport.on_model_change = gui.update_model
    transport.on_equalizer_change = gui.update_equalizer

    tray.run()
    transport.start()
    threading.Thread(target=sound_watch.run, daemon=True).start()
    threading.Thread(target=look_at_the_clock, daemon=True).start()
    gui.sync.start()
    gui.updates.start()
    gui.shortcuts.start()
    watch_for_second_start(gui.show_window)

    try:
        gui.mainloop()
    except KeyboardInterrupt:
        exit_app()


if __name__ == "__main__":
    main()
