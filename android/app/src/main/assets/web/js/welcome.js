// The introduction. It shows once. With the buds connected, it lets you try them.
(() => {
  const app = window.BudsApp;
  const { $, api, state, GESTURE_LABELS } = app;

  const needs = () => (state.connected ? null : app.MISSING[state.missing]);
  const FIRST = {
    title: () => needs()?.title ?? "Welcome to Earshot",
    text: () =>
      state.connected
        ? `Connected to ${state.deviceName}.`
        : (needs()?.text ?? "Take your buds out of the case. Earshot connects by itself."),
    extra: () => needs()?.button && [needs().button, () => api()?.fix(state.missing)],
  };
  const DUAL_PAGE = "Settings";
  const saveSeen = () => api()?.set_option("welcomed", true);

  const NOISE = {
    cancelling: "Quiets the world around you. For buses, planes and busy rooms.",
    transparency: "Lets the outside in. Hear an announcement or a friend without taking them out.",
    off: "Just your music. This uses the least battery.",
  };
  const noiseGroup = () =>
    state.ancMode === "TRANSPARENCY"
      ? "transparency"
      : state.ancMode.startsWith("ANC_")
        ? "cancelling"
        : "off";

  // Each gesture, the number of taps it takes and its name
  const GESTURES = [
    ["single", 1, "Single tap"],
    ["double", 2, "Double-tap"],
    ["triple", 3, "Triple-tap"],
    ["hold", 0, "Touch and hold"],
    ["long", 0, "Hold longer"],
    ["slide", 1, "Swipe"],
  ];
  const actions = () => state.touchLock ?? state.gestures;
  const usedGestures = () =>
    GESTURES.filter(([key]) =>
      ["left", "right"].some((side) => app.hasTouch(side, key) && actions()[`${side}:${key}`]),
    );

  // What the buds can do: whether these have it, what it is for, and the page it is on. The best come first.
  const SOUND = "Sound control";
  const CONTROLS = "Device controls";
  const LIMIT = 5;
  const FEATURES = [
    [() => app.hasNoise(), "Noise control", "Quiet the world, or let it in", SOUND],
    [() => app.shows("windNoise"), "Wind noise reduction", "Clearer outside on a windy day", SOUND],
    [() => usedGestures().length, "Touch controls", "Choose what each tap does", CONTROLS],
    [() => app.has("headGestures"), "Head gestures", "Nod to answer a call", CONTROLS],
    [() => app.has("spatialAudio"), "Surround sound", "Wider sound for films", SOUND],
    [() => app.has("gameMode"), "Game mode", "Less delay in games and videos", SOUND],
    [() => true, "Equalizer", "More bass, or clearer voices", "Equalizer"],
    [() => app.has("dualEnabled"), "Two devices", "Your phone and laptop at once", DUAL_PAGE],
    [() => app.has("inEar"), "Auto play and pause", "Pauses when you take one out", CONTROLS],
  ];
  const model = () => (state.model.name ?? "buds").replace(/^(realme|OPPO|OnePlus) /, "");

  const YOURS = {
    part: "yours",
    when: () => state.connected || !!state.model.name,
    title: () => "Make them yours",
    text: () => "Give your buds a name and choose their colour. You can change both later.",
  };
  const TRY = {
    part: "try",
    when: () => state.connected && app.hasNoise(),
    title: () => "Try it now",
    text: () => "Put your buds in, then switch between these.",
    render: renderTry,
  };
  const TAPS = {
    part: "taps",
    when: () => state.connected && usedGestures().length > 0,
    title: () => "Your taps",
    text: () => "These work even when Earshot isn't open.",
    extra: () => ["Change them", changeTaps],
    render: renderTaps,
  };
  const CAN = {
    part: "can",
    when: () => state.connected,
    title: () => `What your ${model()} can do`,
    text: () => "",
    render: renderCan,
  };
  const STEPS = [FIRST, YOURS, TRY, TAPS, CAN];
  const PARTS = ["yours", "try", "taps", "can"];

  const modal = $("welcome-modal");
  const nameInput = $("welcome-name");
  let step = FIRST;
  let from = 0; // where it starts; later if the buds connect after the introduction was closed
  let buds = null; // built the first time it is needed
  let offered = false;

  const isOpen = () => modal.classList.contains("open");
  const visible = () => STEPS.slice(from).filter((one) => one === step || !one.when || one.when());

  function make(className, text, tag = "div") {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  function keepName() {
    const name = nameInput.value.trim();
    if (step !== YOURS || !name || name === state.deviceName) return;
    state.deviceName = name;
    app.renderConnectionHeader();
    api()?.set_device_name(name);
  }

  // Try it now

  function renderTry() {
    const now = noiseGroup();
    app.setSegment("try-segmented", "try-thumb", (d) => d.tryGroup === now);
    $("try-about").textContent = NOISE[now];
  }
  document
    .querySelectorAll("[data-try-group]")
    .forEach((btn) => btn.addEventListener("click", () => app.chooseNoise(btn.dataset.tryGroup)));

  // Your taps: the buds act them out one after the other

  const EACH = 2600;
  let shownTaps = "";
  let timer = 0;
  let turn = 0;

  function renderTaps() {
    const rows = usedGestures().map(([key, taps, name]) => {
      const left = actions()[`left:${key}`];
      const right = actions()[`right:${key}`];
      const say = (code) => GESTURE_LABELS[code] ?? "Set in realme Link";
      const does =
        left === right ? [say(left)] : [`Left: ${say(left ?? 0)}`, `Right: ${say(right ?? 0)}`];
      return { taps, name, does, sides: [left && "left", right && "right"].filter(Boolean) };
    });
    const now = JSON.stringify(rows);
    if (now === shownTaps) return;
    shownTaps = now;
    const list = rows.map(({ taps, name, does, sides }) => {
      const row = make("welcome-tap", "", "button");
      const what = make("welcome-tap-does", "");
      what.append(...does.map((line) => make("", line)));
      row.append(make("", name, "span"), what);
      row.act = () => {
        list.forEach((one) => one.classList.toggle("is-on", one === row));
        buds.act(sides[turn % sides.length], taps);
      };
      row.addEventListener("click", () => {
        turn += 1;
        play(list.indexOf(row));
      });
      return row;
    });
    $("welcome-taps").replaceChildren(...list);
    play(0);
  }

  function play(at) {
    clearTimeout(timer);
    const rows = [...$("welcome-taps").children];
    if (!isOpen() || step !== TAPS || !rows.length) return;
    rows[at].act();
    if (app.prefersReducedMotion()) return;
    const next = (at + 1) % rows.length;
    timer = setTimeout(() => {
      if (!next) turn += 1; // the other bud's turn
      play(next);
    }, EACH);
  }

  function stopTaps() {
    clearTimeout(timer);
    shownTaps = "";
    buds?.stopActing();
  }

  function changeTaps() {
    close();
    app.navigateTo("device_controls");
  }

  // What your buds can do

  function renderCan() {
    const rows = FEATURES.filter(([has]) => has()).slice(0, LIMIT);
    $("welcome-features").replaceChildren(
      ...rows.map(([, name, about, page]) => {
        const row = make("welcome-feature", "");
        const text = make("", "");
        text.append(make("row-title", name), make("row-hint", about));
        row.append(text);
        if (page !== name) row.append(make("row-hint", page, "span"));
        return row;
      }),
    );
  }

  // Moving through it

  function show(next) {
    if (step === TAPS) stopTaps();
    step = next;
    if (step === YOURS) nameInput.value = state.deviceName;
    renderWelcome();
  }

  /** Android's own questions, right where the first page explains them. Each is asked once. */
  const asked = new Set();
  function askAndroid() {
    const { missing } = state;
    const isFirst = isOpen() && step === FIRST && !document.hidden;
    if (!isFirst || !["permission", "bluetooth"].includes(missing) || asked.has(missing)) return;
    asked.add(missing);
    setTimeout(() => api()?.fix(missing), 700); // enough to read the title
  }

  function renderWelcome() {
    if (!offered && state.welcomed === false) {
      offered = true;
      open();
    }
    // Closed before the buds were there: carry on with the parts that need them.
    if (!isOpen() && state.connected && state.hintsSeen?.includes("later")) resume();
    if (!isOpen()) return;
    askAndroid();
    const steps = visible();
    const at = steps.indexOf(step);
    const isLast = at === steps.length - 1;
    const extra = step.extra?.();
    $("welcome-title").textContent = step.title();
    $("welcome-text").textContent = step.text();
    $("welcome-text").hidden = !step.text();
    PARTS.forEach((part) => ($(`welcome-${part}`).hidden = step.part !== part));
    showBuds(YOURS.when());
    $("welcome-buds").classList.toggle("is-small", step === YOURS || step === CAN);
    $("welcome-extra").hidden = !extra;
    $("welcome-extra").textContent = extra?.[0] ?? "";
    $("welcome-next").textContent = isLast ? "Done" : "Next";
    $("welcome-skip").hidden = isLast;
    $("welcome-dots").replaceChildren(
      ...(steps.length > 1 ? steps : []).map((one) => {
        const dot = document.createElement("i");
        dot.classList.toggle("is-on", one === step);
        return dot;
      }),
    );
    step.render?.();
  }

  // Two circles stand in for the buds until it's known which ones they are.
  let isShowing = false;
  function showBuds(on) {
    $("welcome-stage").classList.toggle("is-on", on);
    if (on !== isShowing) buds.show(on, { left: on, right: on });
    isShowing = on;
  }

  function open(first = 0) {
    from = first;
    step = STEPS.slice(first).find((one) => !one.when || one.when());
    nameInput.value = state.deviceName;
    modal.classList.add("open");
    buds ??= app.makeBuds($("welcome-buds"), {
      scale: 4.6,
      rest: { x: 12.5, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
      left: { z: -2.5 },
    });
    renderWelcome();
    $("welcome-next").focus();
  }

  let settling = 0;
  function resume() {
    if (settling) return;
    settling = setTimeout(() => {
      settling = 0;
      if (isOpen() || !state.connected || !state.hintsSeen.includes("later")) return;
      app.markSeen("later", false);
      open(STEPS.indexOf(YOURS));
    }, 2000); // the buds are still telling what they have
  }

  function close(isSkipped = false) {
    if (!isOpen()) return false;
    keepName();
    stopTaps();
    modal.classList.remove("open");
    showBuds(false);
    if (state.welcomed === false && !state.connected && !isSkipped) app.markSeen("later");
    state.welcomed = true;
    saveSeen();
    app.markSeen("introduction");
    app.renderHint();
    return true;
  }

  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("welcome-next").click();
  });
  $("welcome-extra").addEventListener("click", () => step.extra()[1]());
  $("welcome-skip").addEventListener("click", () => close(true));
  $("welcome-next").addEventListener("click", () => {
    const next = visible()[visible().indexOf(step) + 1];
    if (!next) return close();
    keepName();
    show(next);
  });
  $("btn-welcome").addEventListener("click", () => open());

  Object.assign(app, {
    renderWelcome,
    isWelcoming: isOpen,
    openWelcome: () => open(),
    closeWelcome: () => close(true),
  });
})();
