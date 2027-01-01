// Keyboard shortcuts: select one, then press the new keys.
(() => {
  const app = window.BudsApp;
  const { $, api, state } = app;

  const HELD = [
    [8, "Win", "metaKey"],
    [2, "Ctrl", "ctrlKey"],
    [1, "Alt", "altKey"],
    [4, "Shift", "shiftKey"],
  ];
  const NAMES = {
    0x08: "Backspace",
    0x09: "Tab",
    0x0d: "Enter",
    0x20: "Space",
    0x21: "Page up",
    0x22: "Page down",
    0x23: "End",
    0x24: "Home",
    0x25: "Left",
    0x26: "Up",
    0x27: "Right",
    0x28: "Down",
    0x2d: "Insert",
    0x2e: "Delete",
    0xba: ";",
    0xbb: "=",
    0xbc: ",",
    0xbd: "-",
    0xbe: ".",
    0xbf: "/",
    0xc0: "`",
    0xdb: "[",
    0xdc: "\\",
    0xdd: "]",
    0xde: "'",
  };
  const MODIFIERS = [0x10, 0x11, 0x12, 0x5b, 0x5c];
  const SHIFT = 4;
  let choosing = null;

  function keyName(key) {
    if (key >= 0x70 && key <= 0x87) return `F${key - 0x6f}`;
    if (key >= 0x60 && key <= 0x69) return `Num ${key - 0x60}`;
    return NAMES[key] ?? String.fromCharCode(key);
  }
  const words = ([held, key]) =>
    [...HELD.filter(([bit]) => held & bit).map(([, name]) => name), keyName(key)].join(" + ");

  function renderShortcuts() {
    app.setSwitch("sw-shortcuts", state.shortcuts);
    $("shortcut-options").inert = !state.shortcuts;
    $("keys-noise").closest(".row").hidden = !app.hasNoise();
    document.querySelectorAll("[data-shortcut]").forEach((btn) => {
      const name = btn.dataset.shortcut;
      const keys = state.shortcutKeys[name];
      btn.textContent = choosing === name ? "Press the keys" : keys ? words(keys) : "";
      btn.classList.toggle("is-choosing", choosing === name);
      $(`keys-${name}-hint`).textContent = state.shortcutsTaken.includes(name)
        ? "Another app uses these keys. Choose different ones"
        : "";
    });
  }

  function choose(name) {
    if (choosing === name) return;
    if (!choosing || !name) api()?.pause_shortcuts(!!name);
    choosing = name;
    renderShortcuts();
  }

  document.querySelectorAll("[data-shortcut]").forEach((btn) => {
    btn.addEventListener("click", () => choose(btn.dataset.shortcut));
    btn.addEventListener("blur", () => choosing === btn.dataset.shortcut && choose(null));
    btn.addEventListener("keydown", async (e) => {
      const name = btn.dataset.shortcut;
      if (choosing !== name) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        choose(null);
        return;
      }
      if (MODIFIERS.includes(e.keyCode)) return;
      const held = HELD.reduce((all, [bit, , flag]) => all + (e[flag] ? bit : 0), 0);
      const isFunctionKey = e.keyCode >= 0x70 && e.keyCode <= 0x87;
      if (!(held & ~SHIFT) && !isFunctionKey) {
        app.showToast("Hold Ctrl, Alt or Win as well.");
        return;
      }
      const keys = [held, e.keyCode];
      if ((await api()?.set_shortcut_keys(name, ...keys)) === false)
        app.showToast("Those keys are already in use here.");
      else state.shortcutKeys = { ...state.shortcutKeys, [name]: keys };
      choose(null);
    });
  });
  $("sw-shortcuts").addEventListener("click", () => {
    state.shortcuts = !state.shortcuts;
    renderShortcuts();
    api()?.set_shortcuts(state.shortcuts);
  });

  Object.assign(app, { renderShortcuts });
})();
