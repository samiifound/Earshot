// Settings that only other earbuds have, and the page to try out the ones that didn't show up.
(() => {
  const app = window.BudsApp;
  const { $, api, state } = app;

  // What the page offers. The ones with a `page` also need a row of their own there.
  const SETTINGS = {
    ancMode: ["Noise control", "Cancelling, transparency and off"],
    windNoise: ["Wind noise reduction", "Softens wind blowing past the microphones"],
    voiceEnhancement: ["Voice enhancement", "Makes voices clearer"],
    volumeEnhancer: ["Volume enhancer", "Raises the maximum volume"],
    spatialAudio: ["Surround sound", "Wider sound, as if it were around you"],
    gameMode: ["Game mode", "Less delay between picture and sound"],
    hiRes: ["High-definition audio", "A higher-quality Bluetooth codec"],
    inEar: ["Auto play and pause", "Pauses when you take an earbud out"],
    autoAnswer: ["Auto answer", "Picks up calls by itself while you're wearing your buds"],
    dualEnabled: ["Connect to two devices", "Switch between them without pairing again"],
    bassBoost: ["Bass boost", "Deeper bass, made by the buds themselves", "noise_control"],
    smartVolume: ["Smart volume", "Follows how loud it is around you", "noise_control"],
    conversation: [
      "Conversation awareness",
      "Turns the sound down when you start to talk",
      "noise_control",
    ],
    headGestures: [
      "Head gestures",
      "Nod to answer a call, shake your head to decline",
      "device_controls",
    ],
    sleepPause: ["Pause when you fall asleep", "Stops the sound by itself", "device_controls"],
    findPhone: ["Find my phone", "Lets your buds ring your phone", "device_controls"],
    lostAlert: ["Left-behind reminder", "Tells you when an earbud stays behind", "device_controls"],
    swiftPair: [
      "Swift Pair",
      "Windows offers to connect when you open the case",
      "device_controls",
    ],
    beepVolume: ["Beep volume", "How loud your buds confirm a change", "device_controls"],
  };
  const BEEPS = { Quiet: 3, Normal: 6, Loud: 10 };
  const pick = (table, test) => Object.entries(table).filter(([, value]) => test(value));
  const EXTRAS = pick(SETTINGS, ([, , page]) => page);

  function makeRow(key, [title, hint], control) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `
      <div class="row-text">
        <div class="row-title">${title}</div>
        <div class="row-hint">${hint}</div>
      </div>${control}`;
    row.dataset.setting = key;
    return row;
  }
  const switchFor = (title) =>
    `<button class="pill-switch" role="switch" aria-checked="false" aria-label="${title}"></button>`;
  const beepButtons = Object.entries(BEEPS)
    .map(([name, level]) => `<button class="segmented-btn" data-beep="${level}">${name}</button>`)
    .join("");

  function setSwitch(button, isOn) {
    button.classList.toggle("on", isOn);
    button.setAttribute("aria-checked", String(isOn));
  }

  // The rows on the usual pages

  const extraRows = EXTRAS.map(([key, setting]) => {
    const isBeep = key === "beepVolume";
    const control = isBeep
      ? `<div class="segmented" id="beep-segmented" role="group" aria-label="Beep volume">
           <div id="beep-thumb" class="segmented-thumb"></div>${beepButtons}
         </div>`
      : switchFor(setting[0]);
    const row = makeRow(key, setting, control);
    if (isBeep) row.classList.add("row-wide", "row-stacked");
    row.addEventListener("click", ({ target }) => {
      const button = target.closest("button");
      if (!button) return;
      const next = isBeep ? Number(button.dataset.beep) : !state[key];
      app.sendSetting(key, next, renderExtras, () => api()?.set_extra(key, next));
    });
    $(`page-${setting[2]}`).querySelector(".rows:last-of-type").append(row);
    return row;
  });

  function renderExtras() {
    extraRows.forEach((row) => {
      const key = row.dataset.setting;
      row.hidden = !app.has(key);
      if (key !== "beepVolume") setSwitch(row.querySelector("button"), !!state[key]);
    });
    const level = state.beepVolume;
    $("beep-thumb").hidden = level == null;
    app.setSegment("beep-segmented", "beep-thumb", ({ beep }) => {
      if (level == null) return false;
      const nearest = Object.values(BEEPS).reduce((a, b) =>
        Math.abs(b - level) < Math.abs(a - level) ? b : a,
      );
      return Number(beep) === nearest;
    });
  }

  // The page itself

  const list = $("experimental-list");
  const rows = Object.entries(SETTINGS).map(([key, setting]) => {
    const row = makeRow(key, setting, switchFor(setting[0]));
    row.querySelector("button").addEventListener("click", () => {
      const { trying } = state.model;
      choose(trying.includes(key) ? trying.filter((one) => one !== key) : [...trying, key]);
    });
    list.append(row);
    return row;
  });

  function choose(trying) {
    state.model = { ...state.model, trying };
    renderExperimental();
    api()?.set_experimental(trying);
  }

  $("sw-experimental").addEventListener("click", () => {
    const { trying, offer } = state.model;
    choose(trying.length < offer.length ? offer : []);
  });

  function renderExperimental() {
    renderExtras();
    const { trying, offer, refused } = state.model;
    setSwitch($("sw-experimental"), offer.length > 0 && trying.length === offer.length);
    $("experimental-count").textContent = trying.length
      ? `${trying.length} of ${offer.length} on`
      : "Off";
    rows.forEach((row) => {
      const key = row.dataset.setting;
      const isRefused = refused.includes(key);
      row.hidden = !offer.includes(key);
      row.querySelector(".row-hint").textContent = isRefused
        ? "Your earbuds answered that they don't have this"
        : SETTINGS[key][1];
      setSwitch(row.querySelector("button"), trying.includes(key));
    });
  }

  Object.assign(app, { EXTRA_KEYS: EXTRAS.map(([key]) => key), renderExperimental });
  renderExperimental();
})();
