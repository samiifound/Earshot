// Automatic modes: which settings to use while an app plays sound. The rules run in auto_modes.py.
(() => {
  const app = window.BudsApp;
  const { $, api, state, EQ_PRESETS } = app;

  const KEEP = { value: null, label: "Don't change" };
  const CHOICES = {
    mode: {
      label: "Noise control",
      options: [
        KEEP,
        { value: "ANC_ADAPTIVE", label: "Adaptive" },
        { value: "ANC_SMART", label: "Smart" },
        { value: "ANC_MAX", label: "Max" },
        { value: "ANC_MODERATE", label: "Moderate" },
        { value: "ANC_MILD", label: "Mild" },
        { value: "TRANSPARENCY", label: "Transparency" },
        { value: "OFF", label: "Off" },
      ],
    },
    eq: {
      label: "Equalizer",
      options: [KEEP, ...Object.keys(EQ_PRESETS).map((name) => ({ value: name, label: name }))],
    },
    game: {
      label: "Game mode",
      options: [KEEP, { value: true, label: "On" }, { value: false, label: "Off" }],
    },
  };
  const canUse = (value) => !String(value).startsWith("ANC_") || state.model.levels.includes(value);
  const fileOf = (path) => path.split(/[\\/]/).pop().toLowerCase();
  let drawn = "";

  function make(tag, className, text = "") {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  async function saveRules(rules) {
    const before = state.autoRules;
    state.autoRules = rules;
    renderAutoModes();
    if ((await api()?.set_auto_rules(rules)) === false) {
      state.autoRules = before;
      renderAutoModes();
      app.showToast("Couldn't save. Try again.");
    }
  }

  function makeRule(rule, at) {
    const row = make("div", "auto-rule");
    row.dataset.file = fileOf(rule.path);
    const text = make("div", "row-text");
    text.append(make("div", "row-title", rule.name), make("div", "row-hint", fileOf(rule.path)));
    row.append(text);
    Object.entries(CHOICES).forEach(([key, { label, options }]) => {
      if ((key === "mode" && !app.hasNoise()) || (key === "game" && !app.has("gameMode"))) return;
      const cell = make("div", "auto-cell");
      const mount = make("div", "");
      cell.append(make("span", "tap-name", label), mount);
      app.createSelect({
        mountEl: mount,
        rowEl: cell,
        label: `${rule.name}, ${label}`,
        value: rule[key] ?? null,
        options: options.filter(({ value }) => canUse(value)),
        mutedValue: null,
        onChange: (value) => {
          rule[key] = value;
          drawn = JSON.stringify(state.autoRules); // the row already shows it
          return Promise.resolve(api()?.set_auto_rules(state.autoRules));
        },
      });
      row.append(cell);
    });
    const remove = make("button", "icon-btn auto-remove");
    remove.title = "Remove";
    remove.setAttribute("aria-label", `Remove ${rule.name}`);
    remove.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>`;
    remove.addEventListener("click", () => saveRules(state.autoRules.filter((_, i) => i !== at)));
    row.append(remove);
    return row;
  }

  function renderAutoModes() {
    const { autoModes, autoRules, autoActive } = state;
    app.setSwitch("sw-auto-modes", autoModes);
    const active = autoRules.find((rule) => fileOf(rule.path) === autoActive);
    app.swapWords($("auto-word"), !autoModes ? "Off" : active ? active.name : "On");
    app.swapWords(
      $("auto-sub"),
      !autoModes
        ? "Nothing changes by itself."
        : active
          ? "Its settings are on while it plays."
          : autoRules.length
            ? "Waiting for one of your apps to play sound."
            : "Add an app below to get started.",
    );
    const now = JSON.stringify(autoRules);
    if (now !== drawn) {
      drawn = now;
      app.closeActiveSelect(true);
      $("auto-rules").replaceChildren(...autoRules.map(makeRule));
    }
    document
      .querySelectorAll(".auto-rule")
      .forEach((row) =>
        row.classList.toggle("is-on", autoModes && row.dataset.file === autoActive),
      );
    $("auto-rules").classList.toggle("is-idle", !autoModes);
    $("auto-note").hidden = !autoRules.length;
    $("auto-examples").hidden = !!autoRules.length;
    $("auto-hint").textContent = autoRules.length
      ? "What each one sets while it plays sound"
      : "None yet. Some ideas:";
  }

  $("sw-auto-modes").addEventListener("click", () => {
    state.autoModes = !state.autoModes;
    renderAutoModes();
    api()?.set_auto_modes(state.autoModes);
  });

  // Choosing an app

  const modal = $("apps-modal");
  const list = $("apps-list");
  const close = () => modal.classList.remove("open");

  function add(program) {
    close();
    if (!program) return;
    if (state.autoRules.some((rule) => fileOf(rule.path) === fileOf(program.path))) {
      app.showToast(`${program.name} is already on the list.`);
      return;
    }
    const { path, name } = program;
    saveRules([...state.autoRules, { path, name, mode: null, eq: null, game: null }]);
  }

  $("btn-auto-add").addEventListener("click", async () => {
    list.replaceChildren(make("div", "row-hint", "Looking for open apps..."));
    modal.classList.add("open");
    const apps = (await api()?.list_apps()) ?? [];
    const rows = apps.map((program) => {
      const row = make("button", "row apps-row");
      row.append(make("span", "row-title", program.name));
      if (program.playing) row.append(make("span", "tag ok", "Playing"));
      row.addEventListener("click", () => add(program));
      return row;
    });
    list.replaceChildren(
      ...(rows.length ? rows : [make("div", "row-hint", "No open apps found.")]),
    );
    list.scrollTop = 0;
    rows[0]?.focus();
  });
  $("apps-browse").addEventListener("click", async () => add(await api()?.choose_app()));
  $("apps-cancel").addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });

  Object.assign(app, { renderAutoModes });
})();
