(() => {
  const { $, api, state, applyTheme, addTabKeys } = window.BudsApp;
  const TICKS = 26; // one per 4%
  const LOW = 20;

  const lanes = ["left", "right", "case"].map((slot) => {
    const ticks = Array.from({ length: TICKS }, (_, i) => {
      const tick = document.createElement("i");
      tick.style.setProperty("--w", i);
      return tick;
    });
    $(`ticks-${slot}`).append(...ticks);
    return { slot, ticks };
  });
  const modeButtons = [...document.querySelectorAll("#t-nc-seg .seg-btn")];
  const levelButtons = [...document.querySelectorAll("#t-anc-levels .anc-pill")];

  function render() {
    const { connected, battery, ancMode } = state;
    $("tray-device-name").textContent = state.deviceName;
    $("flyout").classList.toggle("is-on", connected);
    $("status-text").textContent = connected ? "Connected" : "Not connected";
    $("controls-stack").classList.toggle("disconnected", !connected);
    $("controls-stack").inert = !connected;

    lanes.forEach(({ slot, ticks }) => {
      const level = battery[slot];
      const known = level != null;
      const charging = !!battery[`charging_${slot}`];
      const lane = $(`lane-${slot}`);
      lane.classList.toggle("is-empty", !known);
      lane.classList.toggle("is-charging", charging);
      lane.classList.toggle(
        "is-low",
        known && level <= LOW && !charging && !battery[`docked_${slot}`],
      );
      const last = level > 0 ? Math.round((level / 100) * (TICKS - 1)) : -1;
      ticks.forEach((tick, i) => {
        tick.classList.toggle("on", i <= last);
        tick.classList.toggle("head", i === last);
      });
      $(`pct-${slot}`).textContent = known ? `${level}%` : "N/A";
      $(`chg-${slot}`).hidden = !charging;
    });

    $("lane-case").hidden = !!state.model.product?.startsWith("05"); // a neckband

    const levels =
      !state.model.has || state.model.has.includes("ancMode") ? state.model.levels : [];
    $("controls-stack").hidden = !levels.length;
    $("t-anc-wrap").hidden = levels.length < 2;
    const cancelling = ancMode.startsWith("ANC_");
    if (cancelling) state.lastAncLevel = ancMode;
    const selected = cancelling ? 0 : ancMode === "TRANSPARENCY" ? 1 : 2;
    $("t-nc-thumb").style.transform = `translate3d(${selected * 100}%, 0, 0)`;
    modeButtons.forEach((button, i) => {
      button.classList.toggle("active", i === selected);
      button.setAttribute("aria-selected", String(i === selected));
    });
    $("t-anc-wrap").classList.toggle("is-idle", !cancelling);
    levelButtons.forEach((button) => {
      const active = button.dataset.lvl === ancMode;
      button.hidden = !levels.includes(button.dataset.lvl);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function selectMode(mode) {
    state.ancMode = mode;
    render();
    api()?.set_anc_mode(mode);
  }

  modeButtons.forEach((button) =>
    button.addEventListener("click", () =>
      selectMode(
        { cancelling: state.lastAncLevel, transparency: "TRANSPARENCY", off: "OFF" }[
          button.dataset.nc
        ],
      ),
    ),
  );
  levelButtons.forEach((button) =>
    button.addEventListener("click", () => selectMode(button.dataset.lvl)),
  );
  addTabKeys($("t-nc-seg"));
  $("btn-open").addEventListener("click", () => api()?.open_app());
  $("btn-reconnect").addEventListener("click", () => api()?.reconnect());
  $("btn-exit").addEventListener("click", () => api()?.exit_app());
  addEventListener("blur", () => api()?.tray_hide(true));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") api()?.tray_hide(false);
  });

  window.__trayUpdate = ({ theme, ...patch }) => {
    if (theme) applyTheme(theme);
    Object.assign(state, patch);
    render();
  };
  render();
})();
