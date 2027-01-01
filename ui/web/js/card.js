// Python moves the card; this fills it.
(() => {
  const { $, api, makeBuds, paintFor, applyTheme } = window.BudsApp;
  const LOW = 20;
  const TICKS = 13;
  const STAY = 7000;
  const SLOTS = [
    ["left", "Left"],
    ["right", "Right"],
    ["case", "Case"],
  ];

  const levels = SLOTS.map(([slot, label], n) => {
    const el = document.createElement("div");
    el.className = "level";
    el.id = `level-${slot}`;
    el.style.setProperty("--i", n);
    el.innerHTML = `<div class="line"><span>${label}<svg viewBox="0 0 24 24" role="img" aria-label="charging"><path d="M13 2 4 14h7l-1 8 10-12h-7z" /></svg></span><b></b></div><div class="ticks" aria-hidden="true">${"<i></i>".repeat(TICKS)}</div>`;
    const ticks = [...el.querySelectorAll("i")];
    ticks.forEach((t, i) => t.style.setProperty("--w", i));
    $("levels").append(el);
    return { slot, el, ticks, value: el.querySelector("b") };
  });

  let buds = null; // built the first time the card is needed
  let battery = {};
  const look = {}; // which model and colour
  let open = false;
  let timer = 0;
  let hovering = false;

  function render() {
    levels.forEach(({ slot, el, ticks, value }) => {
      const pct = battery[slot];
      const known = pct != null;
      const charging = !!battery[`charging_${slot}`];
      el.classList.toggle("is-empty", !known);
      el.classList.toggle("is-charging", charging);
      el.classList.toggle("is-low", known && pct <= LOW && !charging && !battery[`docked_${slot}`]);
      value.textContent = known ? `${pct}%` : "N/A";
      const last = known ? Math.round((pct / 100) * (TICKS - 1)) : -1;
      ticks.forEach((t, i) => {
        t.classList.toggle("on", pct > 0 && i <= last);
        t.classList.toggle("last", pct > 0 && i === last);
      });
    });

    const { left, right, charging_left, charging_right, docked_left, docked_right } = battery;
    const known = [left, right].filter((v) => v != null);
    const tone =
      charging_left || charging_right
        ? "live"
        : known.length && Math.min(...known) <= LOW
          ? "low"
          : "signal";
    $("glow").dataset.tone = tone;
    if (!open) return;
    buds.setStatus(tone);
    buds.setCaseLight(battery.case != null && battery.case <= LOW && !battery.charging_case);
    buds.show(
      true,
      { left: left != null || right == null, right: right != null || left == null },
      { left: !!(charging_left || docked_left), right: !!(charging_right || docked_right) },
    );
  }

  const leaveSoon = () => {
    clearTimeout(timer);
    if (open && !hovering) timer = setTimeout(() => api()?.close_connect_card(), STAY);
  };

  function update(patch) {
    if (patch.theme) applyTheme(patch.theme);
    if (patch.model || "budColor" in patch || "budLook" in patch) paintFor(Object.assign(look, patch));
    if (patch.deviceName) $("name").textContent = patch.deviceName;
    if (patch.note) {
      $("status").textContent = patch.note;
      leaveSoon();
    }
    if (patch.battery) battery = patch.battery;
    render();
  }

  window.__cardUpdate = update;
  document.addEventListener("buds:model", () => paintFor(look));

  window.__cardShow = (patch) => {
    buds ??= makeBuds($("scene"), {
      scale: 5,
      caseScale: 2.4,
      keepCase: true,
      rest: { x: 13.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
      left: { z: -2.5 },
    });
    window.__cardHide();
    open = true;
    update(patch);
    void $("card").offsetWidth;
    $("card").classList.add("is-in");
    leaveSoon();
  };

  window.__cardHide = () => {
    open = false;
    clearTimeout(timer);
    $("card").classList.remove("is-in");
    buds?.show(false, {});
  };

  document.addEventListener("pointerenter", () => {
    hovering = true;
    clearTimeout(timer);
  });
  document.addEventListener("pointerleave", () => {
    hovering = false;
    leaveSoon();
  });
  $("close").addEventListener("click", () => api()?.close_connect_card());
  $("open").addEventListener("click", () => api()?.open_app());
})();
