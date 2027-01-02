// Fits the pages to the earbuds. The Buds Air 7 has everything. Other models only show the settings
// they have reported, because those are the ones that are sure to work.
(() => {
  const app = window.BudsApp;
  const { $, state } = app;

  const has = (key) => {
    const { has: usual, extras } = state.model;
    if (app.EXTRA_KEYS?.includes(key)) return extras.includes(key);
    return !usual || usual.includes(key);
  };
  // Some settings stay out until the buds have said whether they are on, unless the model has them.
  const shows = (key) => {
    const { trying, listed = [] } = state.model;
    return has(key) && (state[key] != null || trying.includes(key) || listed.includes(key));
  };
  const hasNoise = () => state.model.levels.length > 0 && has("ancMode");
  const isHeadphones = () => /headphone/i.test(state.model.name ?? "");
  const rowOf = (id) => $(id).closest(".row");

  // Settings every model shows until it has said what it has. The rest hide by themselves.
  const ROWS = {
    "sw-vol-enhancer": "volumeEnhancer",
    "sw-spatial": "spatialAudio",
    "sw-game-mode": "gameMode",
    "sw-hi-res": "hiRes",
    "sw-in-ear": "inEar",
    "sw-touch-lock": "gestures",
    "sw-dual": "dualEnabled",
  };

  // These also wait until the buds have said whether they are on.
  const LATE_ROWS = {
    "row-wind": "windNoise",
    "row-voice": "voiceEnhancement",
    "row-auto-answer": "autoAnswer",
  };

  // Buds can list a touch they don't have, so what is known about the model goes first.
  function hasTouch(side, touch) {
    const { touches, refusedTouches } = state.model;
    const action = state.gestures[`${side}:${touch}`];
    if (refusedTouches?.[touch] === null) return false;
    // Double-tap, triple-tap and hold wait in their place until the buds have answered.
    const isUsual = ["double", "triple", "hold"].includes(touch);
    if (touches) return touch in touches && (action != null || isUsual);
    if (isUsual) return true;
    return touch === "single" ? action != null : !!action;
  }

  function renderModel() {
    $("listen-kinds").parentElement.hidden = !hasNoise();
    const { known, levels, name, codec, product } = state.model;
    document.body.classList.toggle("is-other-model", !known);
    document.body.classList.toggle("has-no-colors", !app.shapeFor(state));
    const isWhole = isHeadphones(); // one battery, and maybe nothing to control on the outside
    const isAlone = !!product?.startsWith("05") || isWhole; // neckbands have no case either
    $("lane-case").hidden = isAlone;
    $("lane-right").hidden = isWhole;
    $("lane-left").querySelector(".lane-name").textContent = isWhole ? "Level" : "Left";
    document.querySelector('.nav-item[data-page="device_controls"]').hidden =
      isWhole && !has("gestures") && !has("inEar");
    $("details-case-firmware").closest(".row").hidden = isAlone;
    Object.entries(ROWS).forEach(([id, key]) => (rowOf(id).hidden = !has(key)));
    Object.entries(LATE_ROWS).forEach(([id, key]) => {
      $(id).hidden = !shows(key);
    });

    rowOf("sw-hi-res").querySelector(".row-hint").textContent = codec
      ? `Uses ${codec}, if your phone or PC supports it`
      : "A higher-quality Bluetooth codec, when supported";

    $("sec-anc").hidden = !hasNoise();
    $("nc-strength-wrap").hidden = levels.length < 2;
    $("sw-smart").parentElement.hidden = !levels.includes("ANC_SMART");
    $("sw-adaptive").parentElement.hidden = !levels.includes("ANC_ADAPTIVE");
    document.querySelectorAll(".stepper-lvl").forEach((button) => {
      button.style.visibility = levels.includes(button.dataset.ancLevel) ? "" : "hidden";
    });
    $("home-anc-val").closest(".tray-cell").hidden = !hasNoise();
    $("home-anc-val").closest(".tray").classList.toggle("tray-2", !hasNoise());
    $("sound-none").textContent = levels.length
      ? "These earbuds haven't reported any sound settings. You can still use the equalizer."
      : "Earshot can't change the noise control of these earbuds yet. You can still use the equalizer.";
    $("sound-none").hidden =
      hasNoise() || !!document.querySelector("#page-noise_control .row:not([hidden])");
    $("page-device_controls").querySelector(".taps").hidden = !has("gestures");
    $("taps-note").hidden = !has("gestures");
    document.querySelectorAll(".tap-row").forEach((row) => {
      row.hidden = !hasTouch(row.dataset.gestureSide, row.dataset.gestureKey);
    });

    $("model-name").textContent = name ?? (state.connected ? "Unknown" : "Not connected yet");
    $("model-note").hidden = known;
  }

  async function copyReport() {
    const copied = await app.copyReportText();
    app.showToast(copied ? "Report copied" : "Couldn't copy. Try again.");
  }
  $("btn-report").addEventListener("click", copyReport);

  // It is copied as well, for an email app that opens without the text.
  async function sendReport() {
    const copied = await app.copyReportText();
    const opened = await app.api()?.send_report();
    const words = !copied
      ? !opened && "No email app found."
      : opened === "paste"
        ? "The report is copied. Paste it into the email."
        : opened
          ? "The report is copied too, in case no email opens."
          : "No email app found. The report is copied.";
    if (words) app.showToast(words);
  }
  $("btn-send-report").addEventListener("click", sendReport);

  Object.assign(app, { has, shows, hasTouch, hasNoise, isHeadphones, renderModel });
})();
