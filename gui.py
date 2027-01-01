"""The app's windows: main window, tray flyout, walk-away countdown and connection card."""

import contextlib
import ctypes
import json
import os
import platform
import threading
import time
from collections.abc import Callable
from urllib.parse import quote

import webview

import connect_card
import models
import own_presets
import settings
import windows
from auto_modes import AutoModes
from battery import BatteryEstimator
from bridge import Bridge
from buds_equalizer import BudsEqualizer, ours, preset_of, whole
from buds_protocol import ANCMode
from charge_reminder import ChargeReminder
from hearing import HearingProfile
from listening import ListeningLog
from model_files import ModelFiles
from shortcuts import Shortcuts
from sync_data import SyncData
from touch_lock import TouchLock
from ui.eq_backend import FLAT, PRESETS, EqualizerBackend, clean_gains
from updates import Updates
from version import VERSION
from wifi_sync import WifiSync

WEB_DIR = os.path.join(windows.APP_DIR, "ui", "web")
TITLE = "Earshot"
SIZE, MIN_SIZE = (1120, 660), (520, 480)
TRAY_SIZE = (320, 332)
LOCK_SIZE = (380, 300)
CARD_SIZE = (connect_card.WIDTH, connect_card.HEIGHT)

RING_SECONDS = 30
DEFAULT_NAME = "Your earbuds"
NO_BATTERY = {
    "left": None,
    "right": None,
    "case": None,
    "charging_left": False,
    "charging_right": False,
    "charging_case": False,
    "docked_left": False,  # in the case, whether or not they say that they are charging
    "docked_right": False,
}
MAKER = "samiulhoda05@gmail.com"
LONGEST_EMAIL = 2000  # characters; Windows cuts off or refuses a longer link
TRAY_KEYS = ("connected", "ancMode", "battery", "deviceName", "model")
EQ_KEYS = ("eqPreset", "eqGains", "eqCustomGains", "eqApoText", "eqOnBuds", "eqWaiting")
CONTROL_KEYS = {
    "anc_cycle_mask": "ancCycleMask",
    "in_ear": "inEar",
    "volume_enhancer": "volumeEnhancer",
    "spatial_audio": "spatialAudio",
    "game_mode": "gameMode",
    "hi_res": "hiRes",
    "wind_noise": "windNoise",
    "voice_enhancement": "voiceEnhancement",
    "auto_answer": "autoAnswer",
    "bass_boost": "bassBoost",
    "smart_volume": "smartVolume",
    "conversation": "conversation",
    "head_gestures": "headGestures",
    "sleep_pause": "sleepPause",
    "find_phone": "findPhone",
    "lost_alert": "lostAlert",
    "swift_pair": "swiftPair",
    "beep_volume": "beepVolume",
}
SETTING_NAMES = {**CONTROL_KEYS, "anc_mode": "ancMode", "dual_enabled": "dualEnabled"}
SETTING_KEYS = {key: name for name, key in SETTING_NAMES.items()}


class BudsControlGUI:
    def __init__(
        self,
        transport,
        walk_lock,
        on_mode_select: Callable[[ANCMode], bool],
        on_exit: Callable[[], None],
        start_minimized: bool = False,
    ):
        self.transport = transport
        self.on_mode_select = on_mode_select
        self.on_exit = on_exit
        self.walk_lock = walk_lock
        walk_lock.on_show = self.show_lock_countdown
        walk_lock.on_hide = self.hide_lock_countdown

        self.exiting = False
        self._ready = False
        self._hwnd = 0
        self._tray_shown_at = 0.0
        self._card_open = False
        self._windows_theme = windows.theme()
        choice = settings.load("theme_pref.json").get("override")
        self._theme_choice = choice if choice in ("dark", "light") else "auto"
        self._estimator = BatteryEstimator()

        self._equalizer = EqualizerBackend()
        self._buds_eq = BudsEqualizer(transport)
        self._hearing = HearingProfile()
        self._testing_hearing = False
        self._eq_changing = False
        transport.wants_equalizer = self._is_eq_on_buds
        eq = self._equalizer.load_settings()
        # What the pages show. The names match `state` in state.js.
        self._trying = set(settings.load("experimental.json").get("on") or ())
        transport.extras = self._wanted_extras
        self.state = {
            "connected": False,
            "deviceName": self._device_name(),
            "model": self._model(),
            **dict.fromkeys(models.EXTRA_KEYS),
            "stuck": transport.stuck,
            "hintsSeen": settings.load("hints.json").get("seen") or [],
            "ancMode": ANCMode.OFF.name,
            "battery": dict(NO_BATTERY),
            "gestures": {},  # empty until the buds have reported them
            "ancCycleMask": 0x0B,
            "inEar": True,
            "volumeEnhancer": False,
            "spatialAudio": False,
            "gameMode": False,
            "hiRes": False,
            "windNoise": None,  # until the buds say they have it
            "voiceEnhancement": None,
            "autoAnswer": None,
            "abilities": {},
            "ringing": False,
            "dualEnabled": True,
            "devices": [],
            "firmware": {},
            "colorId": None,
            "budColor": settings.load("bud_color.json").get("color"),
            "budLook": settings.load("bud_look.json") or None,
            "eqPreset": eq["preset"],
            "eqGains": eq["gains"],
            "eqCustomGains": eq["custom_gains"],
            "eqOwn": own_presets.load(),
            "eqApoText": "",
            "hearing": self._hearing.profile,
            "hearingOn": self._hearing.on,
        }
        self.state.update(self._eq_place())
        self._apply_sound()

        self.listening = ListeningLog()
        self._sync_data = SyncData()
        self.listening.set_others(list(self._sync_data.logs.values()))
        self.sync = WifiSync(
            self._sync_data,
            log=self.listening.own,
            apply=self._on_synced,
            on_change=self.update_sync,
        )
        self.model_files = ModelFiles()
        self.updates = Updates(
            on_change=lambda: self._update(update=self.updates.state()),
            on_ready=lambda: threading.Thread(target=self.on_exit, daemon=True).start(),
        )
        self.reminder = ChargeReminder(stats=self.listening.summary)
        self.shortcuts = Shortcuts(
            {"noise": self.next_mode, "battery": self.show_battery, "open": self.show_window},
            on_change=self.update_shortcuts,
        )
        self._last_cancelling = ANCMode.ANC_MAX
        self._ringing: threading.Timer | None = None
        self._hints_guard = threading.Lock()
        self.touch_lock = TouchLock(transport.set_gesture)
        self.auto_modes = AutoModes(
            current=self._auto_values, apply=self._auto_apply, on_change=self.update_auto_modes
        )

        bridge = Bridge(self)
        self.window = self._create_window(
            bridge, TITLE, "index.html", SIZE, min_size=MIN_SIZE, hidden=start_minimized
        )
        self.window.events.loaded += self._on_loaded
        self.window.events.closing += self._on_closing

        popup = {"frameless": True, "on_top": True, "hidden": True}
        fixed = {**popup, "resizable": False, "easy_drag": False}
        self._tray_win = self._create_window(
            bridge, "Noise Control", "tray.html", TRAY_SIZE, **popup
        )
        self._lock_win = self._create_window(
            bridge, "Walk-away lock", "lock.html", LOCK_SIZE, **fixed
        )
        self._lock_win.events.closing += self._on_lock_closing
        self._card_win = self._create_window(
            bridge,
            "Buds connected",
            "card.html",
            CARD_SIZE,
            min_size=CARD_SIZE,
            focus=False,
            **fixed,
        )
        self._card_win.events.closing += self._on_card_closing

        self._card = connect_card.CardWindow()
        self.connect_card = connect_card.ConnectCard(
            show=self.show_connect_card,
            hide=self.hide_connect_card,
            allowed=lambda: (
                self._ready
                and connect_card.screen_is_free()
                and not connect_card.is_in_front(self._hwnd)  # the app already shows it
            ),
        )

    def _create_window(self, bridge: Bridge, title: str, page: str, size: tuple, **options):
        return webview.create_window(
            title,
            url=os.path.join(WEB_DIR, page),
            js_api=bridge,
            width=size[0],
            height=size[1],
            background_color=windows.BACKGROUND[self._mode()],
            **options,
        )

    def mainloop(self):
        webview.start(gui="edgechromium")

    def quit(self):
        self.exiting = True
        for win in (self._card_win, self._lock_win, self._tray_win, self.window):
            try:
                win.destroy()
            except Exception as exc:
                print(f"[GUI] Couldn't close a window: {exc}")

    # Pages

    def _run_js(self, win, script: str):
        if not self._ready:
            return
        try:
            win.evaluate_js(script)
        except Exception as exc:
            print(f"[GUI] A page didn't respond: {exc}")

    def _call_js(self, win, function: str, data: dict):
        self._run_js(win, f"window.{function}?.({json.dumps(data)});")

    def _update(self, **patch):
        """Changes the state and passes the changes on to the pages that show them."""
        self.state.update(patch)
        if patch.keys() & {"connected", "battery", "ancMode"}:
            patch["batteryEstimate"] = self._estimate()
        self._call_js(self.window, "__budsUpdate", patch)

        small = {key: patch[key] for key in TRAY_KEYS if key in patch}
        if small:
            self._call_js(self._tray_win, "__trayUpdate", small)
            if self._card_open and self.state["connected"]:
                self._call_js(self._card_win, "__cardUpdate", small)

    def _estimate(self) -> dict:
        state = self.state
        return self._estimator.update(
            state["connected"], state["battery"], ANCMode[state["ancMode"]]
        )

    def snapshot(self) -> dict:
        return {
            **self.state,
            "batteryEstimate": self._estimate(),
            "startup": windows.starts_with_windows(),
            "listening": self.listening.summary(),
            "touchLock": self.touch_lock.gestures,
            **self._auto_state(),
            **self._shortcut_state(),
            "sync": self.sync.state(),
            "welcomed": settings.load("welcome.json").get("seen") is True,
            "reminder": self.reminder.enabled,
            "reminderHour": self.reminder.hour,
            "connectCard": self.connect_card.enabled,
            "walkLock": self.walk_lock.enabled,
            "walkLockDelay": self.walk_lock.delay,
            "update": self.updates.state(),
            "version": VERSION,
        }

    def _on_loaded(self):
        self._ready = True
        self._hwnd = windows.handle(self.window)
        windows.set_icon(self._hwnd)
        self._apply_theme()
        self._call_js(self.window, "__budsUpdate", self.snapshot())
        threading.Thread(target=self._follow_windows_theme, daemon=True).start()

    # Theme

    def _mode(self) -> str:
        if self._theme_choice == "auto":
            return self._windows_theme
        return self._theme_choice.capitalize()

    def theme_for_pages(self) -> dict:
        return {"mode": self._mode(), "override": self._theme_choice}

    def set_theme_choice(self, choice: str):
        if choice not in ("auto", "dark", "light"):
            return
        self._theme_choice = choice
        settings.save("theme_pref.json", {"override": choice})
        self._apply_theme()

    def _style_windows(self):
        windows.style_window(self._hwnd, self._mode())
        windows.style_window(windows.handle(self._tray_win), self._mode())
        for win in (self._lock_win, self._card_win):
            windows.style_window(windows.handle(win), self._mode(), rounded=True)

    def _apply_theme(self):
        self._style_windows()
        self._call_js(self.window, "__applyTheme", self.theme_for_pages())
        self._call_js(self._tray_win, "__trayUpdate", {"theme": self.theme_for_pages()})

    def _follow_windows_theme(self):
        while not self.exiting:
            time.sleep(2)
            theme = windows.theme()
            if theme != self._windows_theme:
                self._windows_theme = theme
                self._apply_theme()

    # Settings kept on this PC

    def set_bud_color(self, color: str | None):
        """A colour from color.js, or None to go by what the buds report."""
        self.state["budColor"] = color
        settings.save("bud_color.json", {"color": color})
        self.sync.note("color", color)

    def set_bud_look(self, look: dict | None):
        """Other earbuds to show in the app, as {name, color}, or None for the real ones."""
        self.state["budLook"] = look
        settings.save("bud_look.json", look or {})

    def _device_name(self) -> str:
        """The one someone gave them, or else what the buds call themselves."""
        given = settings.load("device_name.json").get("name")
        return given or self.transport.model or DEFAULT_NAME

    def set_device_name(self, name: str):
        name = name.strip()
        if name == DEFAULT_NAME:
            name = ""
        settings.save("device_name.json", {"name": name})
        name = self._device_name()
        self._update(deviceName=name)
        self.sync.note("name", name)

    # Sound: the equalizer here or on the buds, and the hearing profile

    def _is_eq_on_buds(self) -> bool:
        """Also before the first curve is sent, if these buds can keep one."""
        if not self.state["model"]["known"]:
            return False
        can = bool(self.state["abilities"].get("eq"))
        return self._buds_eq.active or (self._buds_eq.undecided and can)

    def _eq_place(self) -> dict:
        return {"eqOnBuds": self._is_eq_on_buds(), "eqWaiting": self._buds_eq.waiting}

    def _apply_sound(self) -> str:
        """Gives Equalizer APO everything that the buds don't do themselves."""
        gains = self.state["eqGains"]
        if self._testing_hearing or self._is_eq_on_buds():
            gains = FLAT
        hearing = None if self._testing_hearing else self._hearing.in_use
        status = self._equalizer.apply(gains, hearing)
        self.state["eqApoText"] = status
        return status

    def set_equalizer(self, preset: str, gains: list[float]) -> str:
        with self._changing_equalizer():
            self._keep_equalizer(preset, gains)
            if self._is_eq_on_buds():
                self._put_on_buds()
        self._update(**self._eq_place())
        return self._apply_sound()

    @contextlib.contextmanager
    def _changing_equalizer(self):
        """Meanwhile the buds may still report the curve they had, which is no news."""
        self._eq_changing = True
        try:
            yield
        finally:
            self._eq_changing = False

    def _put_on_buds(self) -> bool:
        first = self._buds_eq.undecided
        done = self._buds_eq.put(self.state["eqGains"])
        if first and not done:
            self._buds_eq.give_up()
        return done

    def _keep_equalizer(self, preset: str, gains: list[float]):
        custom = gains if preset == "Custom" else self.state["eqCustomGains"]
        self._equalizer.save_settings(preset, gains, custom)
        self.state.update(eqPreset=preset, eqGains=gains, eqCustomGains=custom)

    def note_equalizer(self):
        """Shares the equalizer with the phone. Not for what an automatic mode sets."""
        self.sync.note("eq", self._shared_eq())

    def _shared_eq(self) -> dict:
        return {"preset": self.state["eqPreset"], "custom": self.state["eqCustomGains"]}

    def set_own_presets(self, presets: list[dict]):
        self._use_own_presets(presets)
        self.sync.note("presets", self.state["eqOwn"])

    def _use_own_presets(self, presets):
        presets = own_presets.clean(presets)
        own_presets.save(presets)
        self._update(eqOwn=presets)

    def set_eq_on_buds(self, on: bool) -> bool:
        with self._changing_equalizer():
            if on:
                self._buds_eq.undecided = True
                done = self._put_on_buds()
            else:
                done = self._buds_eq.take_off()
        self._apply_sound()
        self.state.update(self._eq_place())
        self._show_equalizer()
        return done

    def update_equalizer(self, presets: list[dict]):
        """News of the presets on the buds. This runs on the thread that reads their messages."""
        if self._eq_changing or self._testing_hearing:
            return
        before = {key: self.state[key] for key in EQ_KEYS}
        kept = ours(presets)
        untouched = self._buds_eq.undecided and not (kept and kept["selected"])
        if untouched and not any(whole(self.state["eqGains"])):
            return  # nobody chose a sound here, so the buds keep the one they have
        if self._buds_eq.waiting or untouched:
            self._eq_changing = True
            threading.Thread(target=self._send_waiting, daemon=True).start()
            return
        was_active = self._buds_eq.active
        curve = self._buds_eq.on_report(presets)
        if curve is not None and whole(self.state["eqGains"]) != curve:  # set from the phone
            preset, gains = preset_of(curve), [float(gain) for gain in curve]
            if preset != "Custom":
                gains = list(PRESETS[preset])
            self._keep_equalizer(preset, gains)
        if curve is not None or was_active:
            self._apply_sound()
        self.state.update(self._eq_place())
        if before != {key: self.state[key] for key in EQ_KEYS}:
            self._show_equalizer()

    def _send_waiting(self):
        with self._changing_equalizer():
            self._put_on_buds()
        self._apply_sound()
        self._update(**self._eq_place())

    def set_hearing(self, profile: dict | None, on: bool) -> bool:
        saved = self._hearing.set(profile, on)
        self._apply_sound()
        self._update(hearing=self._hearing.profile, hearingOn=self._hearing.on)
        self.sync.note("hearing", {"profile": self._hearing.profile, "on": self._hearing.on})
        return saved

    def test_hearing(self, on: bool):
        """The test needs the plain sound, so everything steps aside until it is over."""
        with self._changing_equalizer():
            self._testing_hearing = on
            self._apply_sound()
            if self._buds_eq.active:
                self._buds_eq.put(FLAT if on else self.state["eqGains"])

    # Automatic modes

    def _auto_values(self) -> dict:
        state = self.state
        return {
            "mode": state["ancMode"],
            "eq": state["eqPreset"],
            "game": state["gameMode"],
        }

    def _auto_apply(self, name: str, value) -> bool:
        if name == "eq":
            own = self.state["eqCustomGains"] if value == "Custom" else None
            self.set_equalizer(value, own or PRESETS[value])
            self._show_equalizer()
            return True
        if name == "mode":
            return self.transport.set_anc_mode(ANCMode[value])
        if not self.transport.set_game_mode(value):
            return False
        self._update(gameMode=value)
        return True

    def _show_equalizer(self):
        self._update(**{key: self.state[key] for key in EQ_KEYS})

    def _auto_state(self) -> dict:
        auto = self.auto_modes
        return {"autoModes": auto.enabled, "autoRules": auto.rules, "autoActive": auto.active}

    def update_auto_modes(self):
        self._update(**self._auto_state())

    def on_listened(self):
        """The log grew. The phone adds it to its own."""
        self.update_listening()
        self.sync.tell()

    def update_listening(self):
        self._update(listening=self.listening.summary())

    def finish_welcome(self):
        settings.save("welcome.json", {"seen": True})

    def set_hint_seen(self, name: str, is_seen: bool):
        """The pages show each hint once, and ask here which ones they have shown."""
        with self._hints_guard:  # two can arrive at once
            seen = [one for one in self.state["hintsSeen"] if one != name] + [name] * is_seen
            settings.save("hints.json", {"seen": seen})
            self.state["hintsSeen"] = seen

    # Sync with the phone

    def pair_phone(self):
        state = self.state
        flat = state["eqPreset"] == "Balanced" and not state["eqCustomGains"]
        hearing = {"profile": self._hearing.profile, "on": self._hearing.on}
        self.sync.pair(
            {  # the value, and whether anyone has chosen it
                "name": (state["deviceName"], bool(settings.load("device_name.json").get("name"))),
                "color": (state["budColor"], state["budColor"] is not None),
                "eq": (self._shared_eq(), not flat),
                "presets": (state["eqOwn"], bool(state["eqOwn"])),
                "hearing": (hearing, self._hearing.profile is not None),
            }
        )

    def update_sync(self):
        self.listening.set_others(list(self._sync_data.logs.values()))
        self._update(sync=self.sync.state(), listening=self.listening.summary())

    def _on_synced(self, changed: dict):
        """Settings that were changed on the phone."""
        if isinstance(name := changed.get("name"), str) and name.strip():
            settings.save("device_name.json", {"name": name})
            self._update(deviceName=name)
        if "color" in changed:
            self.state["budColor"] = changed["color"]
            settings.save("bud_color.json", {"color": changed["color"]})
            self._update(budColor=changed["color"])
        if "presets" in changed:
            self._use_own_presets(changed["presets"])
        if isinstance(eq := changed.get("eq"), dict) and eq.get("preset") in PRESETS:
            custom = clean_gains(eq.get("custom")) or self.state["eqCustomGains"]
            self.state["eqCustomGains"] = custom
            preset = eq["preset"]
            self.set_equalizer(preset, list((preset == "Custom" and custom) or PRESETS[preset]))
            self._show_equalizer()
        if isinstance(hearing := changed.get("hearing"), dict):
            self._hearing.set(hearing.get("profile"), hearing.get("on") is True)
            self._apply_sound()
            self._update(hearing=self._hearing.profile, hearingOn=self._hearing.on)

    # Keyboard shortcuts

    def _shortcut_state(self) -> dict:
        keys = self.shortcuts
        return {"shortcuts": keys.enabled, "shortcutKeys": keys.keys, "shortcutsTaken": keys.taken}

    def update_shortcuts(self):
        self._update(**self._shortcut_state())

    def next_mode(self):
        """Cancelling, then transparency, then off."""
        has = self.state["model"]["has"]
        if has is not None and "ancMode" not in has:
            return
        now = ANCMode[self.state["ancMode"]]
        if now.is_anc:
            mode = ANCMode.TRANSPARENCY
        else:
            mode = ANCMode.OFF if now == ANCMode.TRANSPARENCY else self._last_cancelling
        if self.on_mode_select(mode):
            self.show_connect_card(note=mode.label)

    def show_battery(self):
        if self.state["connected"]:
            self.show_connect_card()
        else:
            self.show_window()

    # Find my buds

    def ring(self, on: bool) -> bool:
        """Plays a loud sound on both. It stops by itself after a while."""
        if self._ringing:
            self._ringing.cancel()
            self._ringing = None
        if not self.transport.ring(on):
            return False
        if on:
            self._ringing = threading.Timer(RING_SECONDS, self._stop_ringing)
            self._ringing.daemon = True
            self._ringing.start()
        self._update(ringing=on)
        return True

    def _stop_ringing(self):
        self.ring(False)
        self._update(ringing=False)

    def set_touch_lock(self, on: bool) -> bool:
        gestures = self.state["gestures"]
        done = self.touch_lock.lock(gestures) if on else self.touch_lock.unlock()
        self._update(touchLock=self.touch_lock.gestures)
        self.transport.refresh_touch_controls()
        return done

    # News from the earbuds

    def update_connection_state(self, connected: bool):
        was_connected = self.state["connected"]
        patch = {"connected": connected}
        if not connected:
            patch.update(battery=dict(NO_BATTERY), devices=[], gestures={}, ringing=False)
        self._update(**patch)
        if connected and not was_connected:
            self.connect_card.on_connected()
        elif was_connected and not connected:
            self.connect_card.on_disconnected()

    def update_anc_mode(self, mode: ANCMode):
        if mode.is_anc:
            self._last_cancelling = mode
        self._update(ancMode=mode.name)

    def update_battery(self, battery: dict):
        self._update(battery=dict(battery))
        self.reminder.on_battery(battery)
        self.connect_card.on_battery(battery)

    def update_controls(self, controls: dict):
        patch = {CONTROL_KEYS[key]: controls[key] for key in CONTROL_KEYS if key in controls}
        if "gestures" in controls:
            patch["gestures"] = {
                f"{side}:{gesture}": action
                for (side, gesture), action in controls["gestures"].items()
            }
            if self.touch_lock.on_gestures(patch["gestures"]):
                patch["touchLock"] = None
        self._update(**patch)

    def update_connections(self, dual_enabled: bool, devices: list[dict]):
        self._update(dualEnabled=dual_enabled, devices=devices)

    def _model(self) -> dict:
        """With the settings under the names that the pages use."""
        transport = self.transport
        reported = {SETTING_NAMES.get(name, name) for name in list(transport.reported)}
        refused = {SETTING_NAMES.get(name, name) for name in list(transport.lacking)}
        self._trying -= refused
        return models.for_pages(transport.model, reported, transport.product, self._trying, refused)

    def _wanted_extras(self) -> set[str]:
        keys = models.extras(self.transport.product) | self._trying
        return {SETTING_KEYS[key] for key in keys}

    def set_experimental(self, keys: list[str]):
        """Which settings to show although the buds don't say that they have them."""
        wanted = {key for key in keys if key in SETTING_KEYS}
        dropped = [
            key
            for key in (self._trying - wanted) & set(models.EXTRA_KEYS)
            if self.state.get(key) is True
        ]
        self._trying = wanted
        settings.save("experimental.json", {"on": sorted(wanted)})
        self.transport.allow({SETTING_KEYS[key] for key in wanted})
        self.update_model()
        for key in dropped:  # it would stay on in the buds, with nothing left to turn it off
            if self.set_extra(key, False):
                self._update(**{key: False})
        self.transport.ask_extras()

    def set_extra(self, key: str, value) -> bool:
        if key not in models.EXTRA_KEYS:
            return False
        if key == "beepVolume":
            return self.transport.set_beep_volume(max(1, min(10, int(value))))
        return self.transport.set_feature(SETTING_KEYS[key], bool(value))

    def update_model(self):
        transport = self.transport
        self._update(
            model=self._model(),
            deviceName=self._device_name(),
            stuck=transport.stuck,
        )

    def report(self) -> str:
        """For someone who tests a model that isn't known yet."""
        return "\n".join(
            [f"Earshot {VERSION} on Windows {platform.version()}", self.transport.report()]
        )

    def send_report(self) -> str | None:
        """Opens an email with the report, or one to paste it into. None without an email app."""
        subject = f"Earshot report: {self.transport.model or 'no earbuds found'}"
        address = f"mailto:{MAKER}?subject={quote(subject)}&body="
        email, answer = address + quote(self.report().replace("\n", "\r\n")), "ready"
        if len(email) > LONGEST_EMAIL:
            email, answer = address + quote("Press Ctrl+V to paste the report here."), "paste"
        try:
            os.startfile(email)
        except OSError:
            return None
        return answer

    def update_details(self, details: dict):
        patch = {}
        if "firmware" in details:
            patch["firmware"] = {**self.state["firmware"], **details["firmware"]}
        if "color_id" in details:
            patch["colorId"] = details["color_id"]
        if "abilities" in details:
            # Other models can have more bands, so their equalizer stays on this PC.
            keeps_eq = details["abilities"].get("eq") and self.state["model"]["known"]
            patch["abilities"] = {**details["abilities"], "eq": bool(keeps_eq)}
        self._update(**patch)
        if "abilities" in details:
            self._update(**self._eq_place())

    # Main window

    def show_window(self):
        self.window.show()
        if self._hwnd:
            ctypes.windll.user32.ShowWindow(self._hwnd, 9)  # SW_RESTORE
            ctypes.windll.user32.SetForegroundWindow(self._hwnd)

    def is_on_screen(self) -> bool:
        user32 = ctypes.windll.user32
        return bool(user32.IsWindowVisible(self._hwnd)) and not user32.IsIconic(self._hwnd)

    def _on_closing(self) -> bool:
        """Closing the window only hides it; the app stays in the tray."""
        if not self.exiting:
            self.window.hide()
        return self.exiting

    # Tray flyout

    def show_tray_menu(self, x: int, y: int):
        self._tray_shown_at = time.monotonic()
        screen_w, screen_h = (ctypes.windll.user32.GetSystemMetrics(i) for i in (0, 1))
        width, height = TRAY_SIZE
        now = {key: self.state[key] for key in TRAY_KEYS}
        self._call_js(self._tray_win, "__trayUpdate", {**now, "theme": self.theme_for_pages()})
        self._tray_win.move(
            max(8, min(x - width // 2, screen_w - width - 12)),
            max(8, min(y - height - 12, screen_h - height - 48)),
        )
        self._tray_win.show()
        ctypes.windll.user32.SetForegroundWindow(windows.handle(self._tray_win))
        self._run_js(self._tray_win, "window.focus();")

    def hide_tray_menu(self, from_blur: bool = False):
        # Windows can take the focus away for a moment while the flyout opens.
        if from_blur and time.monotonic() - self._tray_shown_at < 0.3:
            return
        self._tray_win.hide()

    # Connection card

    def show_connect_card(self, preview: bool = False, note: str = "Connected"):
        """Slides the card in. Returns at once; the movement runs on its own thread."""
        if self._card_open and not preview:
            self._call_js(self._card_win, "__cardUpdate", {"note": note})
            return
        hwnd = windows.handle(self._card_win)
        if not hwnd:
            return
        example = preview and not self.state["connected"]
        content = {
            "theme": self.theme_for_pages(),
            "deviceName": self.state["deviceName"],
            "model": self.state["model"],
            "colorId": self.state["colorId"],
            "budColor": self.state["budColor"],
            "budLook": self.state["budLook"],
            "note": "Preview" if preview else note,
            "battery": {"left": 82, "right": 78, "case": 64} if example else self.state["battery"],
        }
        self._card_open = True

        def fill():
            self._call_js(self._card_win, "__cardShow", content)

        def slide_in():
            self._style_windows()
            self._card.appear(
                hwnd, ready=lambda: threading.Thread(target=fill, daemon=True).start()
            )

        threading.Thread(target=slide_in, daemon=True).start()

    def hide_connect_card(self):
        if not self._card_open:
            return
        self._card_open = False

        def slide_out():
            if self._card.leave(windows.handle(self._card_win)):
                self._run_js(self._card_win, "window.__cardHide?.();")

        threading.Thread(target=slide_out, daemon=True).start()

    def _on_card_closing(self) -> bool:
        if not self.exiting:
            self.hide_connect_card()
        return self.exiting

    # Walk-away countdown

    def show_lock_countdown(self, seconds: int):
        start = {"seconds": seconds, "theme": self.theme_for_pages()}
        self._call_js(self._lock_win, "__lockStart", start)
        self._lock_win.show()
        self._style_windows()

    def hide_lock_countdown(self):
        self._lock_win.hide()
        self._run_js(self._lock_win, "window.__lockStop?.();")

    def _on_lock_closing(self) -> bool:
        if not self.exiting:
            self.walk_lock.cancel()
        return self.exiting
