"""The methods the pages can call, as window.pywebview.api. Each call runs on its own thread."""

import os
import threading

import webview

import sound_apps
import windows
from buds_protocol import ANCMode

TEST_VOLUME, VOLUME_MARGIN = 0.5, 0.1


class Bridge:
    def __init__(self, gui):
        self._own_volume: float | None = None  # from before the hearing test
        self._gui = gui  # the underscore keeps pywebview from exposing it to the pages

    def _send(self, key: str, value, setter) -> bool:
        """Sends a setting to the earbuds and records it only if they got it."""
        try:
            sent = bool(setter(value))
        except Exception as exc:
            print(f"[Bridge] Couldn't set {key}: {exc}")
            return False
        if sent:
            self._gui.state[key] = value
        return sent

    def get_initial_state(self) -> dict:
        return {"theme": self._gui.theme_for_pages(), "state": self._gui.snapshot()}

    # Earbuds

    def set_anc_mode(self, name: str) -> bool:
        return self._gui.on_mode_select(ANCMode[name])

    def set_gesture(self, side: str, gesture: str, action: int) -> bool:
        try:
            stored = self._gui.transport.set_gesture(side, gesture, action)
        except Exception as exc:
            print(f"[Bridge] Couldn't set {side} {gesture}: {exc}")
            return False
        if stored:
            self._gui.state["gestures"][f"{side}:{gesture}"] = action
        return stored

    def refresh_touch_controls(self):
        self._gui.transport.refresh_touch_controls()

    def report(self) -> str:
        return self._gui.report()

    def send_report(self) -> str | None:
        return self._gui.send_report()

    def refresh_details(self):
        self._gui.transport.refresh_details()

    def set_anc_cycle(self, mask: int) -> bool:
        return self._send("ancCycleMask", mask, self._gui.transport.set_anc_cycle_mask)

    def set_in_ear(self, enabled: bool) -> bool:
        return self._send("inEar", enabled, self._gui.transport.set_in_ear_detection)

    def set_volume_enhancer(self, enabled: bool) -> bool:
        return self._send("volumeEnhancer", enabled, self._gui.transport.set_volume_enhancer)

    def set_spatial_audio(self, enabled: bool) -> bool:
        return self._send("spatialAudio", enabled, self._gui.transport.set_spatial_audio)

    def set_game_mode(self, enabled: bool) -> bool:
        return self._send("gameMode", enabled, self._gui.transport.set_game_mode)

    def set_hi_res(self, enabled: bool) -> bool:
        return self._send("hiRes", enabled, self._gui.transport.set_hi_res)

    def set_wind_noise(self, enabled: bool) -> bool:
        return self._send("windNoise", enabled, self._gui.transport.set_wind_noise)

    def set_voice_enhancement(self, enabled: bool) -> bool:
        return self._send("voiceEnhancement", enabled, self._gui.transport.set_voice_enhancement)

    def set_auto_answer(self, enabled: bool) -> bool:
        return self._send("autoAnswer", enabled, self._gui.transport.set_auto_answer)

    def is_worn(self) -> bool:
        return bool(self._gui.transport.is_worn())

    def ring_buds(self, on: bool) -> bool:
        return self._gui.ring(on)

    def set_touch_lock(self, enabled: bool) -> bool:
        return self._gui.set_touch_lock(enabled)

    def set_extra(self, key: str, value) -> bool:
        return self._send(key, value, lambda value: self._gui.set_extra(key, value))

    def set_experimental(self, keys: list[str]):
        self._gui.set_experimental(keys)

    def set_dual_connection(self, enabled: bool) -> bool:
        return self._send("dualEnabled", enabled, self._gui.transport.set_dual_connection)

    def refresh_connections(self):
        self._gui.transport.refresh_connections()

    def look_at_connections(self):
        self._gui.transport.look_at_connections()

    def device_action(self, mac: str, action: int):
        self._gui.transport.device_action(bytes.fromhex(mac), action)

    def reconnect(self):
        self._gui.transport.connect()

    # App

    def set_eq(self, preset: str, gains: list) -> dict:
        status = self._gui.set_equalizer(preset, [float(g) for g in gains])
        self._gui.note_equalizer()
        return {"status": status}

    def set_own_presets(self, presets: list[dict]):
        self._gui.set_own_presets(presets)

    def set_eq_on_buds(self, on: bool) -> bool:
        return self._gui.set_eq_on_buds(on)

    def start_hearing_test(self) -> bool:
        """False if the sound of this PC doesn't go to the earbuds."""
        try:
            output, _ = sound_apps.playing()
        except OSError:
            return False
        if not sound_apps.is_earbuds(output):
            return False
        self._gui.test_hearing(True)
        return True

    def is_test_volume(self) -> bool:
        """Whether the volume suits the hearing test. True if Windows won't tell."""
        try:
            level, is_muted = sound_apps.volume()
        except OSError:
            return True
        return not is_muted and abs(level - TEST_VOLUME) <= VOLUME_MARGIN

    def set_test_volume(self) -> bool:
        try:
            before, _ = sound_apps.volume()
            sound_apps.set_volume(TEST_VOLUME)
        except OSError:
            return False
        self._own_volume = before
        return True

    def stop_hearing_test(self):
        self._gui.test_hearing(False)
        before, self._own_volume = self._own_volume, None
        if before is None:
            return
        try:
            # Someone who changed it during the test keeps what they chose.
            if abs(sound_apps.volume()[0] - TEST_VOLUME) < 0.02:
                sound_apps.set_volume(before)
        except OSError as exc:
            print(f"[Hearing] Couldn't put the volume back: {exc}")

    def set_hearing(self, profile: dict | None, on: bool) -> bool:
        return self._gui.set_hearing(profile, on)

    def pair_phone(self):
        self._gui.pair_phone()

    def stop_sync(self):
        self._gui.sync.stop_syncing()

    def set_hint_seen(self, name: str, is_seen: bool):
        self._gui.set_hint_seen(name, is_seen)

    def finish_welcome(self):
        self._gui.finish_welcome()

    def open_bluetooth(self):
        os.startfile("ms-settings:bluetooth")

    def open_website(self):
        os.startfile("https://github.com/samiifound/Earshot")

    def open_maker(self):
        os.startfile("https://samiii.framer.website")

    def set_shortcuts(self, enabled: bool) -> bool:
        return self._gui.shortcuts.set_enabled(enabled)

    def set_shortcut_keys(self, name: str, held: int, key: int) -> bool:
        return self._gui.shortcuts.set_keys(name, held, key)

    def pause_shortcuts(self, paused: bool):
        self._gui.shortcuts.pause(paused)

    def set_reminder(self, enabled: bool) -> bool:
        return self._gui.reminder.set_enabled(enabled)

    def set_reminder_hour(self, hour: int) -> bool:
        return self._gui.reminder.set_hour(hour)

    def set_device_name(self, name: str):
        self._gui.set_device_name(name)

    def get_model(self, name: str, product: str | None = None) -> dict | None:
        """How to draw this model. A new one may have to be downloaded first."""
        return self._gui.model_files.get(name, product)

    def list_models(self) -> list[dict]:
        return self._gui.model_files.list()

    def set_bud_look(self, look: dict | None):
        self._gui.set_bud_look(look)

    def set_bud_color(self, color: str | None):
        self._gui.set_bud_color(color)

    def set_theme_override(self, choice: str):
        self._gui.set_theme_choice(choice)

    def set_startup(self, enabled: bool):
        windows.set_start_with_windows(enabled)

    def set_auto_modes(self, enabled: bool) -> bool:
        return self._gui.auto_modes.set_enabled(enabled)

    def set_auto_rules(self, rules: list) -> bool:
        return self._gui.auto_modes.set_rules(rules)

    def list_apps(self) -> list[dict]:
        return sound_apps.choices()

    def choose_app(self) -> dict | None:
        picked = self._gui.window.create_file_dialog(
            webview.FileDialog.OPEN, file_types=("Programs (*.exe)",)
        )
        if not picked:
            return None
        path = os.path.normpath(picked if isinstance(picked, str) else picked[0])
        return {"path": path, "name": sound_apps.display_name(path)}

    def refresh_listening(self):
        self._gui.update_listening()

    def set_walk_lock(self, enabled: bool) -> bool:
        return self._gui.walk_lock.set_enabled(enabled)

    def set_walk_lock_delay(self, seconds: int) -> bool:
        return self._gui.walk_lock.set_delay(seconds)

    def cancel_walk_lock(self):
        self._gui.walk_lock.cancel()

    def set_connect_card(self, enabled: bool) -> bool:
        if not enabled:
            self._gui.hide_connect_card()
        return self._gui.connect_card.set_enabled(enabled)

    def preview_connect_card(self):
        self._gui.show_connect_card(preview=True)

    def close_connect_card(self):
        self._gui.hide_connect_card()

    def check_for_update(self) -> bool:
        """True if GitHub answered."""
        return self._gui.updates.check()

    def install_update(self):
        self._gui.updates.install()

    # Windows

    def open_app(self):
        self._gui.hide_tray_menu()
        self._gui.hide_connect_card()
        self._gui.show_window()

    def hide_to_tray(self):
        self._gui.window.hide()

    def tray_hide(self, from_blur: bool = False):
        self._gui.hide_tray_menu(from_blur)

    def exit_app(self):
        threading.Thread(target=self._gui.on_exit, daemon=True).start()
