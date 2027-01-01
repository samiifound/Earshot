// What the pages show, and small helpers every window uses.
window.BudsApp = (() => {
  const $ = (id) => document.getElementById(id);

  // window.EarshotAndroid is Bridge in MainActivity.java. Every method answers true or false.
  const calls = new Map();
  let lastCall = 0;
  const bridge =
    window.EarshotAndroid &&
    new Proxy(
      {},
      {
        get:
          (_, method) =>
          (...args) =>
            new Promise((resolve) => {
              calls.set(++lastCall, resolve);
              window.EarshotAndroid.call(lastCall, method, JSON.stringify(args));
            }),
      },
    );
  window.__answer = (id, ok) => {
    calls.get(id)?.(ok);
    calls.delete(id);
  };
  const api = () => bridge;
  const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The app sends the real values once the page has loaded; see snapshot() in EarshotApp.java.
  const state = {
    page: "home",
    connected: false,
    missing: null, // what stops the app from connecting; see missing() in EarshotApp.java
    deviceName: "Your earbuds",
    // Which earbuds these are, and what they have reported; see model.js.
    model: {
      name: null,
      known: true,
      levels: ["ANC_MILD", "ANC_MODERATE", "ANC_MAX", "ANC_SMART"],
      has: null,
      listed: [], // what this model should have, even if the buds haven't mentioned it
      codec: "LHDC", // what high-definition audio stands for
      extras: [], // see experimental.js
      trying: [],
      offer: [],
      refused: [],
      touches: null, // what each touch can do, if that is known
      refusedTouches: {}, // actions a touch didn't take; null if it doesn't work at all
    },
    ancMode: "OFF",
    lastAncLevel: "ANC_MAX",
    battery: {
      left: null,
      right: null,
      case: null,
      charging_left: false,
      charging_right: false,
      charging_case: false,
      docked_left: false, // in the case, whether or not they say that they are charging
      docked_right: false,
    },
    batteryEstimate: { left: null, right: null }, // minutes
    gestures: {}, // empty until the buds have reported them
    touchLock: null, // while on, the gestures to put back
    ancCycleMask: 0x0b,
    inEar: true,
    volumeEnhancer: false,
    spatialAudio: false,
    gameMode: false,
    hiRes: false,
    windNoise: null, // stays null on buds that don't have it
    voiceEnhancement: null,
    autoAnswer: null,
    abilities: {}, // what these buds can do: ring, eq
    ringing: false,
    dualEnabled: true,
    devices: [],
    firmware: {}, // version of the left and right earbud and the case
    colorId: null, // the colour the buds report, as a number
    budColor: null, // the colour picked in the app; see color.js
    budLook: null, // other earbuds to show, such as { name, color }; see looks.js
    eqPreset: "Balanced",
    eqGains: [0, 0, 0, 0, 0, 0],
    eqCustomGains: null,
    eqOwn: [], // the presets someone saved: { name, gains }
    eqOnBuds: false, // the buds do the work instead of this phone
    eqWaiting: false, // changed while they were away
    hearing: null, // the gains for each ear; see hearing.js
    hearingOn: false,
    sync: { code: null, name: null, time: null, live: false, waiting: false },
    hintsSeen: null, // the names of the hints that have been shown; see hints.js
    welcomed: true, // false until someone has seen the introduction
    reminder: true,
    reminderHour: 21,
    eqStatus: "off",
    background: true,
    lowAlert: true,
    awayAlert: false,
    themeOverride: "auto",
    listening: { today: new Date().toISOString().slice(0, 10), days: {}, devices: [], battery: {} }, // minutes; see EarshotApp.java
    lastSeen: null, // see LastSeen.java
    lastSeenOn: false,
    mayLocate: "no", // "open": only while the app is on screen, "always"
    version: "",
    crashed: false, // since the last look; see LastCrash.java
    update: { version: null, size: null, progress: null, failed: false }, // see Updates.java
  };

  // Codes as the buds use them. The last three exist on other models that share the protocol.
  const GESTURE_LABELS = {
    0x00: "None",
    0x01: "Play/Pause",
    0x03: "Voice Assistant",
    0x04: "Voice Assistant",
    0x05: "Previous track",
    0x06: "Next track",
    0x07: "Volume",
    0x08: "Switch noise control modes",
    0x0a: "Previous or next track",
    0x0b: "Volume up",
    0x0c: "Volume down",
    0x0d: "Switch device",
    0x11: "Game mode",
    0x1a: "AI translate",
    0x1b: "AI translate",
    0x1f: "AI assistant",
  };

  // For models that nothing is known about; see Touches.java.
  const GESTURE_OPTIONS = {
    single: [0x01, 0x06, 0x05, 0x04, 0x00],
    double: [0x01, 0x06, 0x05, 0x04, 0x00],
    triple: [0x06, 0x05, 0x0b, 0x0c, 0x04, 0x11, 0x00],
    hold: [0x08, 0x04, 0x11, 0x00],
    slide: [0x07, 0x0a, 0x00],
    long: [0x0b, 0x0c, 0x0d, 0x00],
  };
  const ANC_CYCLE_BITS = [
    { bit: 1, label: "Off" },
    { bit: 2, label: "Transparency" },
    { bit: 8, label: "Noise cancellation" },
  ];

  const EQ_PRESETS = {
    Balanced: [0, 0, 0, 0, 0, 0],
    "Bass Boost": [4.5, 3.0, 0.5, 0, 0.5, 1.0],
    Serenade: [-1.0, 1.0, 3.0, 3.5, 2.0, 0.5],
    "Clear Vocals": [-2.0, -0.5, 2.5, 4.0, 2.5, 1.0],
    Custom: [0, 0, 0, 0, 0, 0],
  };

  const HEARING_BLOCKED = "This phone doesn't let apps change the sound, so it can't be used";

  const applyTheme = ({ mode }) =>
    document.documentElement.setAttribute("data-theme", mode === "Light" ? "light" : "dark");

  // Arrow keys, Home and End move through a row of tabs.
  function addTabKeys(tablist) {
    tablist.addEventListener("keydown", (e) => {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      const at = tabs.indexOf(document.activeElement);
      const next = {
        ArrowRight: (at + 1) % tabs.length,
        ArrowLeft: (at - 1 + tabs.length) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[e.key];
      if (at < 0 || next == null) return;
      e.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    });
  }

  // How to draw a model of earbuds that didn't come with the app, or null. See ModelFiles.java.
  const findModel = (name, product) =>
    fetch(`models/find?${new URLSearchParams({ name, product: product ?? "" })}`).then((answer) =>
      answer.json(),
    );
  /** Every model there is a drawing of: its name, and a tint for each of its colours. */
  const listModels = () => fetch("models/list").then((answer) => answer.json());

  return {
    $,
    api,
    findModel,
    listModels,
    prefersReducedMotion,
    state,
    GESTURE_LABELS,
    GESTURE_OPTIONS,
    ANC_CYCLE_BITS,
    EQ_PRESETS,
    HEARING_BLOCKED,
    applyTheme,
    addTabKeys,
  };
})();
