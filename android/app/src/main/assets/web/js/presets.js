// Equalizer presets of your own. To the rest of the app they are the Custom curve; the name
// comes from finding that curve in the list.
(() => {
  const app = window.BudsApp;
  const { $, api, state, EQ_PRESETS } = app;

  const MOST = 12; // as in own_presets.py and OwnPresets.java
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  let draft = null; // a curve without a name, while a saved one is in use
  let editing = null; // the preset in the window, or null for a new one

  function find(gains) {
    return (
      state.eqOwn.find((own) => own.gains.join() === gains.join()) ??
      // The buds only keep whole decibels, so the curve may have come back rounded.
      (state.eqOnBuds
        ? state.eqOwn.find(
            (own) => own.gains.map(app.wholeGain).join() === gains.map(app.wholeGain).join(),
          )
        : undefined)
    );
  }
  const inUse = () => (state.eqPreset === "Custom" ? find(state.eqGains) : undefined);

  /** Every name to choose from. Custom comes last, for the curve that has no name yet. */
  const presetNames = () => [
    ...Object.keys(EQ_PRESETS).filter((name) => name !== "Custom"),
    ...state.eqOwn.map((own) => own.name),
    "Custom",
  ];
  const presetName = () => inUse()?.name ?? state.eqPreset;

  /** Puts a preset in the state. False if there is nothing to change. */
  function choosePreset(name) {
    const own = state.eqOwn.find((one) => one.name === name);
    const custom = state.eqCustomGains;
    const unnamed = custom && !find(custom) ? custom : draft;
    if (name !== "Custom" && !own) {
      state.eqPreset = name;
      state.eqGains = [...EQ_PRESETS[name]];
      return true;
    }
    if (own) {
      draft = unnamed;
    } else if (!unnamed && inUse()) {
      app.showToast("Move a slider to start a new curve.");
      return false;
    }
    state.eqGains = [...(own?.gains ?? unnamed ?? state.eqGains)];
    state.eqPreset = "Custom";
    state.eqCustomGains = [...state.eqGains];
    return true;
  }

  function renderOwnPreset() {
    const own = inUse();
    $("eq-own").hidden = state.eqPreset !== "Custom";
    $("btn-eq-own").textContent = own ? "Rename or delete" : "Save as preset";
  }

  const modal = $("preset-modal");
  const input = $("preset-input");
  const typed = () => input.value.trim();
  const taken = () => state.eqOwn.find((own) => own !== editing && same(own.name, typed()));

  function check() {
    const builtIn = Object.keys(EQ_PRESETS).some((name) => same(name, typed()));
    const full = !editing && !taken() && state.eqOwn.length >= MOST;
    const note = builtIn
      ? "Earshot has a preset with this name. Choose another one."
      : full
        ? `You can keep ${MOST} presets. Delete one first.`
        : taken()
          ? `This replaces your ${taken().name} preset.`
          : "";
    $("preset-note").textContent = note;
    $("preset-note").hidden = !note;
    $("preset-save").disabled = !typed() || builtIn || full;
  }

  function open() {
    editing = inUse() ?? null;
    $("preset-title").textContent = editing ? "Edit preset" : "Save as preset";
    $("preset-delete").hidden = !editing;
    input.value = editing?.name ?? "";
    check();
    modal.classList.add("open");
    input.focus();
    input.select();
  }

  function close() {
    if (!modal.classList.contains("open")) return false;
    modal.classList.remove("open");
    return true;
  }

  function keep(list) {
    state.eqOwn = list;
    close();
    app.renderEqualizer();
    api()?.set_own_presets(list);
  }

  function save() {
    if ($("preset-save").disabled) return;
    const preset = { name: typed(), gains: [...(editing?.gains ?? state.eqGains)] };
    const place = state.eqOwn.indexOf(editing ?? taken());
    const list = state.eqOwn.filter((own, i) => i === place || own !== taken());
    const at = place < 0 ? -1 : list.indexOf(state.eqOwn[place]);
    if (at < 0) list.push(preset);
    else list[at] = preset;
    if (!editing) draft = null;
    keep(list);
  }

  $("btn-eq-own").addEventListener("click", open);
  $("preset-save").addEventListener("click", save);
  $("preset-cancel").addEventListener("click", close);
  $("preset-delete").addEventListener("click", () =>
    keep(state.eqOwn.filter((own) => own !== editing)),
  );
  input.addEventListener("input", check);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  Object.assign(app, {
    presetNames,
    presetName,
    choosePreset,
    renderOwnPreset,
    closePreset: close,
  });
})();
