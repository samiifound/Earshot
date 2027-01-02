(() => {
  const app = window.BudsApp;
  const {
    $,
    prefersReducedMotion,
    api,
    state,
    applyTheme,
    addTabKeys,
    GESTURE_LABELS,
    GESTURE_OPTIONS,
    ANC_CYCLE_BITS,
    renderColor,
    hasNoise,
    renderModel,
    renderListening,
    renderShare,
    renderUpdate,
    renderHearing,
    renderSync,
    renderWelcome,
    renderShortcuts,
    renderAutoModes,
    createSelect,
    buildEqualizerUI,
    renderEqualizer,
    springTo,
    rollNumber,
    swapWords,
    makeRuler,
    lightEdges,
    makeBuds,
    makeNoise,
    onScreen,
  } = app;

  function setSwitch(id, on) {
    const sw = $(id);
    if (sw.classList.contains("on") === !!on) return;
    sw.classList.toggle("on", !!on);
    sw.setAttribute("aria-checked", String(!!on));
    if (!sw.checkVisibility()) return;
    sw.classList.remove("moved");
    void sw.offsetWidth;
    sw.classList.add("moved"); // the thumb stretches on its way across
    sw.onanimationend = () => sw.classList.remove("moved");
  }

  function setSegment(segId, thumbId, isSelected) {
    document.querySelectorAll(`#${segId} .segmented-btn`).forEach((b, i) => {
      const sel = isSelected(b.dataset);
      b.classList.toggle("active", sel);
      b.setAttribute("aria-selected", String(sel));
      if (sel) $(thumbId).style.transform = `translate3d(${i * 100}%, 0, 0)`;
    });
  }

  // Shows a change at once, then puts back the last accepted value if the earbuds didn't get it.
  const pendingSettings = {};
  Object.assign(app, { setSwitch, setSegment, sendSetting, renderDetails, renderConnectionHeader });

  function sendSetting(key, next, render, call) {
    if (!state.connected) {
      render();
      app.showToast("Connect your earbuds first.");
      return;
    }
    const p = (pendingSettings[key] ??= { accepted: state[key], seq: 0 });
    const seq = ++p.seq;
    state[key] = next;
    render();
    const settle = (ok) => {
      if (ok !== false) p.accepted = next;
      if (seq !== p.seq) return;
      delete pendingSettings[key];
      if (ok === false) {
        state[key] = p.accepted;
        render();
        // OPPO and OnePlus buds only change their noise mode while they are worn.
        const unworn = key === "ancMode" && !state.model.known;
        const explain = () =>
          app.showToast(
            unworn
              ? "Put an earbud in your ear, then try again."
              : app.has(key)
                ? "Couldn't update. Try again."
                : "These earbuds don't have this setting.",
          );
        setTimeout(explain, 200); // by then the page knows if the buds don't have it
      }
    };
    Promise.resolve(call()).then(settle, () => settle(false));
  }

  // Home

  const TICKS = 51; // one per 2%
  const LOW = 20;
  const laneTicks = {};

  ["left", "right", "case"].forEach((slot) => {
    laneTicks[slot] = Array.from({ length: TICKS }, (_, i) => {
      const t = document.createElement("i");
      t.style.setProperty("--w", i);
      if (i % 25 === 0) t.className = "major";
      $(`meter-${slot}`).appendChild(t);
      return t;
    });
  });

  function formatMinutes(minutes) {
    if (minutes == null) return "";
    if (minutes < 10) return "Under 10 min";
    const rounded = Math.round(minutes / 5) * 5;
    if (rounded < 60) return `${rounded} min`;
    const rest = rounded % 60;
    return `${Math.floor(rounded / 60)}h${rest ? `\u2009${rest}m` : ""}`;
  }

  // Small changes in the time estimate wait 30 seconds, so the number doesn't flicker.
  const shownEst = {};
  function steadyMinutes(key, mins) {
    const prev = shownEst[key];
    if (
      mins != null &&
      prev?.mins != null &&
      Math.abs(mins - prev.mins) < 20 &&
      mins < 10 === prev.mins < 10 &&
      Date.now() - prev.at < 30000
    )
      return prev.mins;
    shownEst[key] = { mins, at: Date.now() };
    return mins;
  }

  function renderLane(slot, pct, charging, docked, note) {
    const known = pct != null;
    const low = known && pct <= LOW && !charging && !docked;
    const lane = $(`lane-${slot}`);
    lane.classList.toggle("is-charging", !!charging);
    lane.classList.toggle("is-low", low);
    lane.classList.toggle("is-empty", !known);
    const last = known ? Math.round(pct / 2) : -1;
    laneTicks[slot].forEach((t, i) => {
      t.classList.toggle("on", i <= last && pct > 0);
      t.classList.toggle("head", i === last && pct > 0);
    });
    const val = $(`batt-${slot}-val`);
    if (known) rollNumber(val, pct, "%");
    else swapWords(val, "Not available");
    swapWords(
      $(`batt-${slot}-est`),
      charging
        ? "Charging"
        : docked
          ? pct === 100
            ? "Fully charged"
            : "In the case"
          : low
            ? `Low${note ? `, ${note.replace("Under ", "<")}` : ""}`
            : note,
    );
  }

  const homeBuds = makeBuds($("home-buds"), {
    scale: 5.6,
    rest: { x: 13.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
    left: { z: -2.5 },
    caseScale: 2.45,
  });
  homeBuds.follow($("active-charge-card"));

  function renderBattery() {
    const b = state.battery;
    const on = state.connected;
    const minutes = {};
    ["left", "right"].forEach((side) => {
      const live = on && b[side] > 0 && !b[`charging_${side}`] && !b[`docked_${side}`];
      minutes[side] = steadyMinutes(side, live ? state.batteryEstimate[side] : null);
      const time = formatMinutes(minutes[side]);
      renderLane(
        side,
        b[side],
        b[`charging_${side}`],
        b[`docked_${side}`] && b[side] != null,
        time || (on && b[side] == null ? "Take it out to read" : ""),
      );
    });
    renderLane(
      "case",
      b.case,
      b.charging_case,
      false,
      on && b.case == null ? "Open it to read" : "",
    );

    const buds = [b.left, b.right].filter((v) => v != null);
    const lowest = buds.length ? Math.min(...buds) : null;
    const hero = $("home-avg-val");
    const showNumber = on && lowest != null;
    hero.classList.toggle("is-words", !showNumber);
    hero.classList.toggle("shimmer", !on);
    if (showNumber) rollNumber(hero, lowest, "%");
    else {
      const looking = state.stuck ? "Can't reach your buds" : "Looking for your buds";
      swapWords(hero, on ? "Battery not available" : looking);
    }
    swapWords(
      $("home-avg-sub"),
      !on
        ? state.stuck
          ? "They are connected, but another app may be using them. Close realme Link or Nothing X on your phone."
          : "Take them out of the case, close to this PC."
        : lowest == null
          ? "Your buds are connected but haven't reported a level."
          : buds.length === 1
            ? `${b.left != null ? "Left" : "Right"} earbud only`
            : b.left === b.right
              ? app.isHeadphones()
                ? "Headphones"
                : "Both earbuds"
              : `${b.left < b.right ? "Left" : "Right"} earbud, the lower of the two`,
    );

    const mins = [minutes.left, minutes.right].filter((v) => v != null);
    const budCharging = b.charging_left || b.charging_right;
    const docked = {
      left: !!(b.charging_left || b.docked_left),
      right: !!(b.charging_right || b.docked_right),
    };
    const anyDocked = docked.left || docked.right;
    swapWords(
      $("home-avg-est"),
      mins.length
        ? formatMinutes(Math.min(...mins))
        : on && budCharging
          ? "Charging"
          : on && anyDocked
            ? lowest === 100
              ? "Fully charged"
              : "In the case"
            : "Not available",
    );

    const charging = budCharging || b.charging_case;
    const tone = !on
      ? "none"
      : charging
        ? "live"
        : lowest == null
          ? "none"
          : lowest <= LOW
            ? "low"
            : "signal";
    $("home-glow").dataset.tone = tone;

    const stage = $("home-stage");
    stage.classList.toggle("is-on", on);
    // If the lid closes over the buds, let it finish before the circles come back.
    if (on) stage.classList.toggle("was-docked", anyDocked);
    stage.classList.toggle("no-left", on && b.left == null && b.right != null);
    stage.classList.toggle("no-right", on && b.right == null && b.left != null);
    // Buds that are sitting in the case are shown in it.
    homeBuds.show(
      on,
      { left: b.left != null || b.right == null, right: b.right != null || b.left == null },
      docked,
    );
    homeBuds.setCaseLight(b.case != null && b.case <= LOW && !b.charging_case);
    homeBuds.setStatus(tone);
  }

  // Sound control

  const LEVELS = ["ANC_MILD", "ANC_MODERATE", "ANC_MAX"];
  const MODES = {
    ANC_MILD: ["Mild", "Takes the edge off the noise around you."],
    ANC_MODERATE: ["Moderate", "Balanced for most places."],
    ANC_MAX: ["Max", "As quiet as it gets."],
    ANC_SMART: ["Smart", "Adapts to the noise around you."],
    ANC_ADAPTIVE: ["Adaptive", "Moves between cancelling and transparency by itself."],
    TRANSPARENCY: ["Transparency", "Lets the outside in."],
    OFF: ["Off", "No cancelling, just your music."],
  };
  const strength = $("nc-strength-meter");
  const noise = makeNoise($("nc-noise"));
  const strengthRuler = makeRuler(strength, {
    count: 61,
    major: (i) => i % 30 === 0,
    reach: 0.028,
  });
  // The ruler and the picture of the noise always move together.
  const drawStrength = (p) => {
    strengthRuler.draw(p);
    noise.setStrength(Math.max(0, Math.min(1, p)));
  };
  let fixedLevel = "ANC_MAX"; // where the playhead rests when Smart is off
  let draggingStrength = false;

  function selectAncMode(modeName) {
    sendSetting("ancMode", modeName, renderAncMode, () => api()?.set_anc_mode(modeName));
  }

  const adjustsItself = (mode) => mode === "ANC_SMART" || mode === "ANC_ADAPTIVE";

  // Smart has no fixed strength, so the playhead wanders instead of resting.
  let drifting = false;
  function drift(now) {
    if (!adjustsItself(state.ancMode) || !onScreen("noise_control") || prefersReducedMotion()) {
      drifting = false;
      return;
    }
    const t = now / 1000;
    const p = 0.56 + 0.24 * Math.sin(t * 0.7) + 0.1 * Math.sin(t * 1.63);
    springTo("anc", p, drawStrength, { k: 14, c: 8 });
    requestAnimationFrame(drift);
  }
  function startDrift() {
    if (drifting) return;
    drifting = true;
    requestAnimationFrame(drift);
  }

  function renderAncMode() {
    const m = MODES[state.ancMode] ? state.ancMode : "OFF";
    const isAnc = m.startsWith("ANC_");
    const smart = adjustsItself(m);
    if (isAnc) state.lastAncLevel = m;
    if (LEVELS.includes(m)) fixedLevel = m;
    const group = isAnc ? "cancelling" : m === "TRANSPARENCY" ? "transparency" : "off";
    const oneLevel = isAnc && state.model.levels.length === 1;
    const [name, about] = oneLevel ? ["Cancelling", "Keeps the noise around you out."] : MODES[m];

    swapWords($("home-anc-val"), isAnc && !oneLevel ? `Cancelling, ${name}` : name);
    swapWords($("nc-strength-big"), name);
    swapWords($("nc-strength-sub"), about);
    setSegment("nc-segmented", "nc-thumb", (d) => d.ncGroup === group);
    renderWelcome();

    $("nc-strength-wrap").classList.toggle("is-idle", !isAnc);
    $("nc-strength-wrap").classList.toggle("is-smart", smart);
    setSwitch("sw-smart", m === "ANC_SMART");
    setSwitch("sw-adaptive", m === "ANC_ADAPTIVE");
    strength.setAttribute("aria-valuenow", String(LEVELS.indexOf(fixedLevel)));
    strength.setAttribute(
      "aria-valuetext",
      smart ? `${name}, adjusts by itself` : MODES[fixedLevel][0],
    );
    document.querySelectorAll(".stepper-lvl").forEach((btn) => {
      const sel = btn.dataset.ancLevel === m;
      btn.classList.toggle("active", sel);
      btn.setAttribute("aria-pressed", String(sel));
    });

    noise.setMode(group, smart, state.connected);
    if (draggingStrength) return;
    if (smart && !prefersReducedMotion()) startDrift();
    else springTo("anc", smart ? 0.5 : LEVELS.indexOf(fixedLevel) / 2, drawStrength);
  }

  function chooseNoise(group) {
    selectAncMode(
      group === "cancelling"
        ? state.lastAncLevel
        : group === "transparency"
          ? "TRANSPARENCY"
          : "OFF",
    );
  }
  Object.assign(app, { chooseNoise });
  document
    .querySelectorAll("#nc-segmented .segmented-btn")
    .forEach((btn) => btn.addEventListener("click", () => chooseNoise(btn.dataset.ncGroup)));
  document.querySelectorAll(".stepper-lvl").forEach((btn) => {
    btn.addEventListener("click", () => selectAncMode(btn.dataset.ancLevel));
  });
  $("sw-adaptive").addEventListener("click", () =>
    selectAncMode(state.ancMode === "ANC_ADAPTIVE" ? fixedLevel : "ANC_ADAPTIVE"),
  );
  $("sw-smart").addEventListener("click", () =>
    selectAncMode(state.ancMode === "ANC_SMART" ? fixedLevel : "ANC_SMART"),
  );

  strength.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    if (!state.connected) {
      app.showToast("Connect your earbuds first.");
      return;
    }
    strength.setPointerCapture(e.pointerId);
    draggingStrength = true;
    springTo("anc", strengthRuler.at(e), drawStrength, { k: 700, c: 48 });
  });
  strength.addEventListener("pointermove", (e) => {
    if (draggingStrength) springTo("anc", strengthRuler.at(e), drawStrength, { k: 700, c: 48 });
  });
  const dropStrength = (e) => {
    if (!draggingStrength) return;
    draggingStrength = false;
    if (e.type === "pointercancel") renderAncMode();
    else selectAncMode(LEVELS[Math.round(strengthRuler.at(e) * 2)]);
  };
  strength.addEventListener("pointerup", dropStrength);
  strength.addEventListener("pointercancel", dropStrength);
  strength.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = LEVELS.indexOf(fixedLevel);
    selectAncMode(LEVELS[Math.max(0, Math.min(2, at + step))]);
  });

  const EFFECTS = [
    ["sw-wind", "windNoise", "set_wind_noise"],
    ["sw-voice", "voiceEnhancement", "set_voice_enhancement"],
    ["sw-vol-enhancer", "volumeEnhancer", "set_volume_enhancer"],
    ["sw-spatial", "spatialAudio", "set_spatial_audio"],
    ["sw-game-mode", "gameMode", "set_game_mode"],
    ["sw-hi-res", "hiRes", "set_hi_res"],
  ];
  function renderSoundEffects() {
    $("row-wind").hidden = !app.shows("windNoise");
    $("row-voice").hidden = !app.shows("voiceEnhancement");
    EFFECTS.forEach(([id, key]) => setSwitch(id, state[key]));
  }
  EFFECTS.forEach(([id, key, method]) => {
    $(id).addEventListener("click", () => {
      const next = !state[key];
      sendSetting(key, next, renderSoundEffects, () => api()?.[method](next));
    });
  });

  // Device controls

  const gestureSelects = {};
  const gestureOptions = []; // the gesture, and what its menu lists
  const GESTURE_ROW_TITLES = {
    single: "single tap action",
    double: "double-tap action",
    triple: "triple-tap action",
    hold: "touch and hold action",
    long: "longer hold action",
    slide: "swipe action",
  };

  ["left", "right"].forEach((side) => {
    Object.keys(GESTURE_ROW_TITLES).forEach((gKey) => {
      const fullKey = `${side}:${gKey}`;
      const mountEl = $(`select-${side}-${gKey}`);
      const rowEl = document.querySelector(
        `[data-gesture-side="${side}"][data-gesture-key="${gKey}"]`,
      );

      const options = [];
      gestureOptions.push([gKey, options]);

      gestureSelects[fullKey] = createSelect({
        mountEl,
        rowEl,
        label: `${side === "left" ? "Left" : "Right"} earbud, ${GESTURE_ROW_TITLES[gKey]}`,
        value: state.gestures[fullKey],
        nameOf: (code) =>
          code != null
            ? GESTURE_LABELS[code] || "Set in realme Link"
            : state.connected
              ? "Reading..."
              : "Not connected",
        options,
        mutedValue: 0x00,
        canOpen: () => {
          if (!state.connected) app.showToast("Connect your earbuds first.");
          return state.connected;
        },
        renderFooter:
          gKey !== "hold"
            ? null
            : (optVal) => {
                if (optVal !== 0x08 || !hasNoise() || !app.has("ancCycleMask")) return null;
                const cycleBox = document.createElement("div");
                cycleBox.className = "select-cycle-group";
                ANC_CYCLE_BITS.forEach(({ bit, label }) => {
                  const lbl = document.createElement("label");
                  lbl.className = "select-cycle-item";
                  const cb = document.createElement("input");
                  cb.type = "checkbox";
                  cb.checked = !!(state.ancCycleMask & bit);
                  cb.addEventListener("change", () => {
                    const nextMask = cb.checked
                      ? state.ancCycleMask | bit
                      : state.ancCycleMask & ~bit;
                    // Stepping through modes needs at least two of them.
                    if (ANC_CYCLE_BITS.filter(({ bit }) => nextMask & bit).length < 2) {
                      cb.checked = true;
                      return;
                    }
                    sendSetting(
                      "ancCycleMask",
                      nextMask,
                      () =>
                        cycleBox.querySelectorAll("input").forEach((box, i) => {
                          box.checked = !!(state.ancCycleMask & ANC_CYCLE_BITS[i].bit);
                        }),
                      () => api()?.set_anc_cycle(nextMask),
                    );
                  });
                  lbl.appendChild(cb);
                  lbl.appendChild(document.createTextNode(label));
                  cycleBox.appendChild(lbl);
                });
                return cycleBox;
              },
        onChange: (code, prevCode) => {
          state.gestures[fullKey] = code;
          if (code !== 0x00) pairBuds.act(side, TAPS[gKey]);
          const revert = () => {
            state.gestures[fullKey] = prevCode;
            return false;
          };
          return api()
            ?.set_gesture(side, gKey, code)
            .then((ok) => (ok === false ? revert() : true), revert);
        },
      });
    });
  });

  // Leaves out what these buds can't do.
  function fillGestureOptions() {
    const canDo = (code) =>
      code === 0x08 ? hasNoise() : code === 0x11 ? app.has("gameMode") : true;
    gestureOptions.forEach(([gKey, options]) => {
      const { touches, refusedTouches } = state.model;
      const codes = (touches?.[gKey] ?? GESTURE_OPTIONS[gKey])
        .filter(canDo)
        .filter((code) => !refusedTouches?.[gKey]?.includes(code));
      options.splice(
        0,
        options.length,
        ...codes.map((code) => ({ value: code, label: GESTURE_LABELS[code] })),
      );
    });
  }

  function renderDeviceControls() {
    fillGestureOptions();
    const { touchLock, gestures } = state;
    Object.entries(gestureSelects).forEach(([key, select]) =>
      select.setValue(touchLock?.[key] ?? gestures[key]),
    );
    setSwitch("sw-touch-lock", !!touchLock);
    document.querySelectorAll(".bud-col").forEach((col) => {
      col.inert = !!touchLock;
    });
    setSwitch("sw-in-ear", state.inEar);
    $("row-auto-answer").hidden = !app.shows("autoAnswer");
    setSwitch("sw-auto-answer", state.autoAnswer);
  }

  const TAPS = { single: 1, double: 2, triple: 3, hold: 0, long: 0, slide: 1 };
  // Pointing at one side's settings brings that bud forward.
  const pairBuds = makeBuds($("controls-buds"), {
    scale: 4.7,
    rest: { x: 10.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
    left: { z: -2.5 },
  });
  pairBuds.show(true, { left: true, right: true });
  document.querySelectorAll(".bud-col").forEach((col, i) => {
    const side = i ? "right" : "left";
    const other = i ? "left" : "right";
    const focus = (on) => {
      const { sign, home } = pairBuds.buds[side];
      const spring = { k: 90, c: 15 };
      pairBuds.move(
        side,
        {
          yaw: on ? sign * -30 : home.yaw,
          x: on ? home.x * 0.8 : home.x,
          size: on ? 1.06 : 1,
          alpha: 1,
        },
        spring,
      );
      pairBuds.move(
        other,
        { alpha: on ? 0.3 : 1, size: on ? 0.95 : 1, yaw: pairBuds.buds[other].home.yaw },
        spring,
      );
    };
    ["pointerenter", "focusin"].forEach((e) => col.addEventListener(e, () => focus(true)));
    ["pointerleave", "focusout"].forEach((e) =>
      col.addEventListener(e, () => {
        focus(false);
        pairBuds.stopActing();
      }),
    );
    // Resting on a gesture shows it on the bud.
    col.querySelectorAll(".tap-row").forEach((row) => {
      let wait = 0;
      row.addEventListener("pointerenter", () => {
        wait = setTimeout(() => pairBuds.act(side, TAPS[row.dataset.gestureKey]), 220);
      });
      row.addEventListener("pointerleave", () => clearTimeout(wait));
      row.addEventListener("focusin", (e) => {
        if (e.target.matches(":focus-visible")) pairBuds.act(side, TAPS[row.dataset.gestureKey]);
      });
    });
  });

  $("sw-in-ear").addEventListener("click", () => {
    const next = !state.inEar;
    sendSetting("inEar", next, renderDeviceControls, () => api()?.set_in_ear(next));
  });

  $("sw-auto-answer").addEventListener("click", () => {
    const next = !state.autoAnswer;
    sendSetting("autoAnswer", next, renderDeviceControls, () => api()?.set_auto_answer(next));
  });

  // Connections

  const map = $("conn-map");
  const MAP_LIMIT = 8;
  const LOOK_EVERY = 1500; // while the page is on screen
  const PATIENCE = 12000; // for a device to come or go
  const DISCONNECT = 0;
  const CONNECT = 1;
  const FORGET = 2;
  const asked = new Map(); // the address of a device, and what was asked of it
  let shownDevices = "";
  let knownOpen = false;

  function make(tag, className, text = "") {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  const isHere = (d) => d.connected || (d.is_this_device && state.connected);
  const connectedDevices = () =>
    state.devices
      .filter(isHere)
      .sort((a, b) => Number(b.is_this_device) - Number(a.is_this_device));

  // The buds sit in the middle with one line out to each device they are connected to.
  function drawMap() {
    const w = map.clientWidth;
    const h = map.clientHeight;
    if (!w) return;
    map.replaceChildren();
    const devices = connectedDevices().slice(0, MAP_LIMIT);
    const rx = Math.min(w / 2 - 70, 300);
    const ry = h / 2 - 46;
    devices.forEach((d, i) => {
      const angle =
        ((devices.length === 1 ? 0 : 180) + (i * 360) / devices.length) * (Math.PI / 180);
      const x = Math.cos(angle) * rx;
      const y = Math.sin(angle) * ry;
      const line = make("div", "map-line is-on");
      line.style.width = `${Math.hypot(x, y) - 17}px`;
      line.style.setProperty("--a", `${Math.atan2(y, x)}rad`);
      line.style.setProperty("--i", i);
      const node = make("div", `map-node is-on${y < -ry * 0.3 ? " is-up" : ""}`);
      node.style.translate = `${x}px ${y}px`;
      node.style.setProperty("--i", i);
      const ring = make("span", "map-ring");
      ring.innerHTML = '<svg viewBox="0 0 24 24"><path d="m7 12.5 3.5 3.5 7-8"/></svg>';
      node.append(ring, make("span", "map-name", d.name));
      map.append(line, node);
    });
    map.append(make("div", `map-core${state.connected ? " is-on" : ""}`));
  }

  function playMap() {
    map.classList.remove("is-drawn");
    void map.offsetWidth;
    map.classList.add("is-drawn");
  }

  function askDevice(device, action) {
    asked.set(device.mac_hex, action);
    setTimeout(() => {
      if (!asked.delete(device.mac_hex)) return;
      app.showToast(`${device.name} didn't respond. Is it on and close by?`);
      renderConnections();
    }, PATIENCE);
    renderConnections();
    api()?.device_action(device.mac_hex, action);
  }

  function deviceRow(d) {
    const row = make("div", "row");
    const text = make("div", "row-text");
    const doing = asked.get(d.mac_hex);
    const status = [
      d.is_this_device && "This PC",
      d.is_playing && (d.is_this_device ? "playing now" : "Playing now"),
    ];
    const hint = ["Disconnecting...", "Connecting...", "Forgetting..."][doing];
    text.append(
      make("div", "row-title", d.name),
      make(
        "div",
        "row-hint",
        hint ?? (status.filter(Boolean).join(", ") || (isHere(d) ? "Connected" : "")),
      ),
    );
    row.append(text);
    if (d.is_this_device) return row;
    const actions = make("div", "row-buttons");
    const button = (name, className, action) => {
      const el = make("button", className, name);
      el.disabled = doing != null || !state.connected;
      el.addEventListener("click", () => askDevice(d, action));
      actions.append(el);
    };
    if (isHere(d)) button("Disconnect", "btn", DISCONNECT);
    else {
      button("Forget", "btn btn-danger", FORGET);
      button("Connect", "btn", CONNECT);
    }
    row.append(actions);
    return row;
  }

  /** Forgets what was asked once it has happened. */
  function settleAsked() {
    asked.forEach((action, code) => {
      const device = state.devices.find((d) => d.mac_hex === code);
      const done =
        action === FORGET ? !device : !!device && device.connected === (action === CONNECT);
      if (done || !state.connected) asked.delete(code);
    });
  }

  function renderConnections() {
    setSwitch("sw-dual", state.dualEnabled);
    settleAsked();
    const signature = JSON.stringify([state.connected, state.devices, [...asked], knownOpen]);
    if (signature === shownDevices) return;
    shownDevices = signature;

    const here = connectedDevices();
    const known = state.devices.filter((d) => !isHere(d));
    const badge = $("nav-conn-badge");
    badge.hidden = !here.length;
    badge.textContent = String(here.length);
    $("nav-dot-badge").classList.toggle("visible", here.length > 0);

    map.parentElement.classList.toggle("is-empty", !here.length);
    $("conn-count").textContent = here.length
      ? `Connected to ${here.length === 1 ? "one device" : `${here.length} devices`}`
      : state.connected
        ? /\b(cmf|nothing)\b/i.test(state.model.name ?? "")
          ? "Earshot can't ask this model which devices it is using."
          : "Asking your buds..."
        : "Connect your buds to see which devices they are using.";
    const drawn = JSON.stringify(here.map((d) => [d.mac_hex, d.name]));
    if (map.dataset.drawn !== drawn || !here.length) {
      map.dataset.drawn = drawn;
      drawMap();
      if (onScreen("connections")) playMap();
    }

    $("connections-list").replaceChildren(...here.map(deviceRow));
    $("btn-known").hidden = !known.length;
    $("btn-known").setAttribute("aria-expanded", String(knownOpen));
    $("known-title").textContent = `Not connected now (${known.length})`;
    $("known-list").hidden = !knownOpen || !known.length;
    $("known-list").replaceChildren(...known.map(deviceRow));
  }
  let mapWasHidden = true;
  new ResizeObserver(() => {
    drawMap();
    if (map.clientWidth && mapWasHidden) playMap(); // the page has just opened
    mapWasHidden = !map.clientWidth;
  }).observe(map);

  $("btn-known").addEventListener("click", () => {
    knownOpen = !knownOpen;
    renderConnections();
  });
  $("sw-dual").addEventListener("click", () => {
    const next = !state.dualEnabled;
    sendSetting("dualEnabled", next, renderConnections, () => api()?.set_dual_connection(next));
  });
  // The buds only tell about some changes by themselves.
  setInterval(() => {
    if (state.connected && onScreen("connections")) api()?.look_at_connections();
  }, LOOK_EVERY);

  // App settings

  const renderThemeSelector = () =>
    setSegment("theme-segmented", "theme-thumb", (d) => d.themeMode === state.themeOverride);

  document.querySelectorAll("#theme-segmented .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.themeOverride = btn.dataset.themeMode;
      renderThemeSelector();
      api()?.set_theme_override(state.themeOverride);
    });
  });

  document.querySelectorAll('[role="tablist"]').forEach(addTabKeys);

  $("sw-startup").addEventListener("click", () => {
    state.startup = !state.startup;
    setSwitch("sw-startup", state.startup);
    api()?.set_startup(state.startup);
  });

  $("sw-connect-card").addEventListener("click", () => {
    state.connectCard = !state.connectCard;
    setSwitch("sw-connect-card", state.connectCard);
    api()?.set_connect_card(state.connectCard);
  });
  $("btn-website").addEventListener("click", () => api()?.open_website());
  $("btn-maker").addEventListener("click", () => api()?.open_maker());
  $("btn-card-preview").addEventListener("click", () => api()?.preview_connect_card());

  function renderWalkLock() {
    setSwitch("sw-walk-lock", state.walkLock);
    $("walk-lock-options").inert = !state.walkLock;
    setSegment(
      "walk-lock-segmented",
      "walk-lock-thumb",
      (d) => Number(d.delay) === state.walkLockDelay,
    );
  }

  $("sw-walk-lock").addEventListener("click", () => {
    state.walkLock = !state.walkLock;
    renderWalkLock();
    api()?.set_walk_lock(state.walkLock);
  });
  document.querySelectorAll("#walk-lock-segmented .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.walkLockDelay = Number(btn.dataset.delay);
      renderWalkLock();
      api()?.set_walk_lock_delay(state.walkLockDelay);
    });
  });

  $("btn-hide-tray").addEventListener("click", () => api()?.hide_to_tray());
  $("btn-exit-app").addEventListener("click", () => api()?.exit_app());
  $("btn-settings-reconnect").addEventListener("click", () => api()?.reconnect());
  $("btn-reconnect").addEventListener("click", (e) => {
    api()?.reconnect();
    if (!prefersReducedMotion())
      e.currentTarget
        .querySelector("svg")
        .animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], {
          duration: 700,
          easing: "cubic-bezier(0.3, 0.7, 0.2, 1)",
        });
  });

  const renameModal = $("rename-modal");
  const renameInput = $("rename-input");
  const submitRename = () => {
    const name = renameInput.value.trim();
    if (name) {
      state.deviceName = name;
      renderConnectionHeader();
      api()?.set_device_name(name);
    }
    renameModal.classList.remove("open");
  };
  $("btn-rename").addEventListener("click", () => {
    renameInput.value = state.deviceName;
    renameModal.classList.add("open");
    renameInput.focus();
    renameInput.select();
  });
  $("rename-cancel").addEventListener("click", () => renameModal.classList.remove("open"));
  $("rename-save").addEventListener("click", submitRename);
  renameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitRename();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") renameModal.classList.remove("open");
  });
  renameModal.addEventListener("click", (e) => {
    if (e.target === renameModal) renameModal.classList.remove("open");
  });

  // Find my buds

  function renderRing() {
    $("row-ring").hidden = !state.abilities.ring;
    $("btn-ring").textContent = state.ringing ? "Stop" : "Play sound";
    $("btn-ring").classList.toggle("btn-solid", state.ringing);
  }
  $("btn-ring").addEventListener("click", async () => {
    if (!state.connected) {
      app.showToast("Connect your earbuds first.");
      return;
    }
    const next = !state.ringing;
    if (next && (await api()?.is_worn())) {
      app.showToast("One is in your ear. Take it out first, this is loud.");
      return;
    }
    sendSetting("ringing", next, renderRing, () => api()?.ring_buds(next));
  });

  // Charge reminder

  function renderReminder() {
    setSwitch("sw-reminder", state.reminder);
    $("reminder-options").inert = !state.reminder;
    setSegment(
      "reminder-segmented",
      "reminder-thumb",
      (d) => Number(d.hour) === state.reminderHour,
    );
  }
  $("sw-reminder").addEventListener("click", () => {
    state.reminder = !state.reminder;
    renderReminder();
    api()?.set_reminder(state.reminder);
  });
  document.querySelectorAll("#reminder-segmented .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.reminderHour = Number(btn.dataset.hour);
      renderReminder();
      api()?.set_reminder_hour(state.reminderHour);
    });
  });

  // Touch lock

  $("sw-touch-lock").addEventListener("click", () => {
    const locked = !!state.touchLock;
    if (!locked && state.connected && !Object.values(state.gestures).some(Boolean)) {
      app.showToast(
        Object.keys(state.gestures).length
          ? "Every gesture is already set to None."
          : "Still reading your gestures. Try again in a moment.",
      );
      return;
    }
    sendSetting("touchLock", locked ? null : { ...state.gestures }, renderDeviceControls, () =>
      api()?.set_touch_lock(!locked),
    );
  });

  // Device details

  app.copyReportText = async () => {
    const text = await api()?.report();
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const box = document.body.appendChild(document.createElement("textarea"));
      box.value = text;
      box.select();
      const copied = document.execCommand("copy");
      box.remove();
      return copied;
    }
  };

  function renderDetails() {
    const { left, right, case: box } = state.firmware;
    const buds = left && right && left !== right ? `Left ${left}, right ${right}` : left || right;
    renderColor();
    app.renderLooks?.();
    Object.entries({ firmware: buds, "case-firmware": box }).forEach(([id, text]) => {
      const el = $(`details-${id}`);
      el.textContent = text || "Not available";
      el.classList.toggle("muted", !text);
    });
  }

  // Shared header and updates

  function renderTitle() {
    swapWords($("topbar-title"), $(`page-${state.page}`).dataset.title || state.deviceName);
  }

  function renderConnectionHeader() {
    renderTitle();
    $("sidebar-device-name").textContent = state.deviceName;
    $("details-name").textContent = state.deviceName;
    const status = state.connected ? "Connected" : "Not connected";
    $("sidebar-status-txt").textContent = status;
    $("details-status").textContent = status;
    $("about-version").textContent = state.version;
    $("about-eq-apo").textContent = state.eqApoText;
    $("sidebar-dot").classList.toggle("connected", state.connected);
    $("sidebar-dot-rail").classList.toggle("visible", state.connected);
  }

  $("device-chip").addEventListener("click", () => app.navigateTo("home"));
  document.addEventListener("buds:page", () => {
    renderTitle();
    if (state.page === "device_controls") api()?.refresh_touch_controls();
    if (state.page === "connections" && state.connected) api()?.refresh_connections();
    if (state.page === "listening") {
      renderListening();
      api()?.refresh_listening();
    }
    if (state.page === "device_details") {
      renderColor();
      api()?.refresh_details();
    }
    if (state.page === "noise_control") {
      renderAncMode();
      noise.play();
    }
  });
  document.addEventListener("visibilitychange", () => {
    document.documentElement.classList.toggle("is-hidden", document.hidden);
    if (!document.hidden) renderAncMode();
  });

  window.__applyTheme = (theme) => {
    applyTheme(theme);
    state.themeOverride = theme.override;
    renderThemeSelector();
    $("settings-theme-val").textContent =
      state.themeOverride === "auto"
        ? `Follows Windows, currently ${theme.mode.toLowerCase()}`
        : `Always ${theme.mode.toLowerCase()}`;
  };

  window.__budsUpdate = (patch) => {
    Object.assign(state, patch);
    renderAll();
  };

  function renderAll() {
    renderListening();
    renderShare();
    renderAutoModes();
    renderHearing();
    renderSync();
    renderWelcome();
    renderShortcuts();
    renderRing();
    renderReminder();
    renderConnectionHeader();
    setSwitch("sw-startup", state.startup);
    setSwitch("sw-connect-card", state.connectCard);
    renderWalkLock();
    renderAncMode();
    renderSoundEffects();
    renderBattery();
    renderEqualizer();
    renderDeviceControls();
    renderModel();
    app.renderExperimental?.();
    app.renderHint?.();
    renderUpdate();
    renderConnections();
    renderDetails();
  }

  document.addEventListener("buds:model", renderAll);

  lightEdges();
  setSegment("listen-segmented", "listen-thumb", (d) => d.days === "7");
  buildEqualizerUI();
  renderThemeSelector();
  renderAll();

  function fetchInitialState() {
    api()
      ?.get_initial_state()
      .then((init) => {
        if (!init) return;
        window.__applyTheme(init.theme);
        window.__budsUpdate(init.state);
      });
  }

  if (api()) fetchInitialState();
  else window.addEventListener("pywebviewready", fetchInitialState);
})();
