(() => {
  const app = window.BudsApp;
  const { $, api, state, prefersReducedMotion, makeRuler, springTo, jumpTo, swapWords } = app;

  const BANDS = [
    {
      freq: "60 Hz",
      hz: 60,
      name: "Sub-bass",
      boost: "Deeper, more powerful bass.",
      cut: "Less rumble, tighter sound.",
      tryWith: ["kick drum", "bass guitar", "film rumble"],
    },
    {
      freq: "230 Hz",
      hz: 230,
      name: "Bass",
      boost: "Fuller, warmer sound.",
      cut: "Less boomy or muddy.",
      tryWith: ["bass guitar", "male vocals", "toms"],
    },
    {
      freq: "910 Hz",
      hz: 910,
      name: "Low mids",
      boost: "Thicker, fuller vocals.",
      cut: "Cleaner, but can sound hollow.",
      tryWith: ["vocals", "guitars", "snare"],
    },
    {
      freq: "3.6 kHz",
      hz: 3600,
      name: "Presence",
      boost: "Voices step forward, more detail.",
      cut: "Softer, more relaxed.",
      tryWith: ["vocals", "podcasts", "guitar attack"],
    },
    {
      freq: "7.5 kHz",
      hz: 7500,
      name: "Brilliance",
      boost: "Sharper, more crisp.",
      cut: "Smoother, less harsh.",
      tryWith: ["hi-hats", "cymbals", "sibilance"],
    },
    {
      freq: "14 kHz",
      hz: 14000,
      name: "Air",
      boost: "More airy and open.",
      cut: "Darker, more muted.",
      tryWith: ["cymbal shimmer", "strings", "room ambience"],
    },
  ];

  const eqPresetsEl = $("eq-presets");
  const presetThumb = document.createElement("span");
  presetThumb.className = "pills-thumb";
  const eqBandsEl = $("eq-bands");
  let eqPopover = null;
  let eqPopTrigger = null;
  let eqPopPinned = false;
  let eqPopHoverTimer = 0;
  let eqJustEscaped = null;

  function ensureEqPopover() {
    if (eqPopover) return eqPopover;
    eqPopover = document.createElement("div");
    eqPopover.id = "eq-popover";
    eqPopover.className = "eq-popover";
    eqPopover.setAttribute("role", "tooltip");
    document.body.appendChild(eqPopover);

    eqPopover.addEventListener("mouseenter", () => {
      clearTimeout(eqPopHoverTimer);
    });
    eqPopover.addEventListener("mouseleave", () => {
      if (!eqPopPinned) closeEqPopover();
    });
    document.addEventListener("pointerdown", (e) => {
      if (
        eqPopover.classList.contains("open") &&
        !eqPopover.contains(e.target) &&
        !eqPopTrigger?.contains(e.target)
      ) {
        closeEqPopover();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && eqPopover.classList.contains("open")) {
        const trigger = eqPopTrigger;
        eqJustEscaped = trigger;
        closeEqPopover();
        trigger?.focus();
      }
    });
    window.addEventListener("resize", closeEqPopover);
    return eqPopover;
  }

  function closeEqPopover() {
    if (!eqPopover?.classList.contains("open")) return false;
    eqPopover.classList.remove("open");
    if (eqPopTrigger) {
      eqPopTrigger.setAttribute("aria-expanded", "false");
      eqPopTrigger.removeAttribute("aria-describedby");
    }
    eqPopTrigger = null;
    eqPopPinned = false;
    return true;
  }

  function openEqPopover(trigger, idx, pin = false) {
    clearTimeout(eqPopHoverTimer);
    const pop = ensureEqPopover();
    const meta = BANDS[idx];
    const logPct =
      ((Math.log10(meta.hz) - Math.log10(20)) / (Math.log10(20000) - Math.log10(20))) * 100;

    if (eqPopTrigger && eqPopTrigger !== trigger) {
      eqPopTrigger.setAttribute("aria-expanded", "false");
      eqPopTrigger.removeAttribute("aria-describedby");
    }
    eqPopTrigger = trigger;
    eqPopPinned = pin;
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-describedby", "eq-popover");

    pop.innerHTML = `
      <div class="eq-pop-title">${meta.name}, ${meta.freq}</div>
      <div class="eq-pop-strip-wrap">
        <div class="eq-pop-strip"><div class="eq-pop-dot" style="left:${logPct.toFixed(1)}%"></div></div>
        <div class="eq-pop-ends"><span>Low</span><span>High</span></div>
      </div>
      <div class="eq-pop-row">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
        <span><strong>Boost:</strong> ${meta.boost}</span>
      </div>
      <div class="eq-pop-row">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M19 12l-7 7-7-7"/></svg>
        <span><strong>Cut:</strong> ${meta.cut}</span>
      </div>
      <div class="eq-pop-try-label">Try it with</div>
      <div class="eq-pop-chips">${meta.tryWith.map((t) => `<span class="eq-try-chip">${t}</span>`).join("")}</div>
    `;

    pop.classList.add("open");
    const r = trigger.getBoundingClientRect();
    const pw = 240;
    const ph = pop.offsetHeight || 200;
    const left = Math.max(12, Math.min(window.innerWidth - pw - 12, r.left - 8));
    let top = r.bottom + 8;
    if (top + ph > window.innerHeight - 12) top = Math.max(12, r.top - ph - 8);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  // The buds only know whole decibels. The same rounding as whole() in BudsEqualizer.java.
  const wholeGain = (g) => Math.sign(g) * Math.round(Math.abs(g)) || 0;
  const heard = () => (state.eqOnBuds ? state.eqGains.map(wholeGain) : state.eqGains);
  const stepSize = () => (state.eqOnBuds ? 1 : 0.5);
  const snap = (g) => Math.max(-6, Math.min(6, Math.round(g / stepSize()) * stepSize()));

  function updateEqLiveSummary() {
    const g = heard();
    const groups = [
      { label: "bass", val: (g[0] + g[1]) / 2 },
      { label: "mids", val: (g[2] + g[3]) / 2 },
      { label: "highs", val: (g[4] + g[5]) / 2 },
    ];
    const parts = [];
    groups.forEach(({ label, val }) => {
      if (val >= 1.5) parts.push(`boosting ${label}`);
      else if (val >= 0.4) parts.push(`slightly lifting ${label}`);
      else if (val <= -1.5) parts.push(`cutting ${label}`);
      else if (val <= -0.4) parts.push(`slightly dipping ${label}`);
    });
    const text = parts.join(", ") || "flat: no changes";
    swapWords($("eq-live-summary"), text[0].toUpperCase() + text.slice(1));
  }

  function pushEqToBackend() {
    api()?.set_eq(state.eqPreset, state.eqGains);
  }

  const STATUS = {
    on: "On for everything this phone plays through your buds.",
    refused:
      "This phone doesn't let apps change the sound of other apps, so changes here can't be heard.",
  };
  function renderStatus() {
    if (state.eqOnBuds) {
      $("eq-status").textContent = state.eqWaiting
        ? "Your buds get this curve the next time they connect."
        : "On your buds. This phone leaves the sound alone.";
      return;
    }
    $("eq-status").textContent =
      STATUS[state.eqStatus] ??
      (state.connected
        ? "Changes apply to everything this phone plays."
        : "Applies once your buds are connected.");
  }

  // The curve that joins the six playheads
  const curve = $("eq-curve");
  const [zeroPath, areaPath, linePath] = curve.querySelectorAll("path");
  const rulers = [];
  const heights = Array(BANDS.length).fill(0.5);
  let geo = null;
  let curveQueued = false;

  function measureCurve() {
    const board = curve.getBoundingClientRect();
    if (!board.width || !rulers.length) return;
    const beds = rulers.map((r) => r.ticks[0].parentElement.getBoundingClientRect());
    geo = {
      w: board.width,
      top: beds[0].top - board.top,
      h: beds[0].height,
      xs: beds.map((b) => b.left + b.width / 2 - board.left),
    };
    drawCurve();
  }

  function drawCurve() {
    curveQueued = false;
    if (!geo) return;
    const { w, top, h, xs } = geo;
    const pts = xs.map((x, i) => [x, top + (1 - heights[i]) * h]);
    const all = [[0, pts[0][1]], ...pts, [w, pts[pts.length - 1][1]]];
    let d = `M${all[0]}`;
    for (let i = 1; i < all.length; i++) {
      const [x0, y0] = all[i - 1];
      const [x1, y1] = all[i];
      const mid = (x0 + x1) / 2;
      d += `C${mid} ${y0} ${mid} ${y1} ${x1} ${y1}`;
    }
    const zero = top + h / 2;
    linePath.setAttribute("d", d);
    areaPath.setAttribute("d", `${d}L${w} ${top + h}L0 ${top + h}Z`);
    zeroPath.setAttribute("d", `M0 ${zero}H${w}`);
  }

  function setHeight(idx, p) {
    heights[idx] = p;
    rulers[idx].draw(p);
    if (!curveQueued) {
      curveQueued = true;
      requestAnimationFrame(drawCurve);
    }
  }

  function renderPlace() {
    $("row-eq-buds").hidden = !state.abilities.eq && !state.eqOnBuds;
    app.setSwitch("sw-eq-buds", state.eqOnBuds);
  }
  $("sw-eq-buds").addEventListener("click", () => {
    const next = !state.eqOnBuds;
    app.sendSetting("eqOnBuds", next, renderEqualizer, () => api()?.set_eq_on_buds(next));
  });

  function movePresetThumb() {
    const chosen = eqPresetsEl.querySelector(".active");
    if (!chosen?.offsetWidth) return; // the page isn't open
    presetThumb.style.width = `${chosen.offsetWidth}px`;
    presetThumb.style.height = `${chosen.offsetHeight}px`;
    presetThumb.style.transform = `translate3d(${chosen.offsetLeft}px, ${chosen.offsetTop}px, 0)`;
  }
  // When the page opens or its size changes, the highlight is simply there.
  const presetSizes = new ResizeObserver(() => {
    presetThumb.classList.add("is-placed");
    movePresetThumb();
    void presetThumb.offsetWidth;
    presetThumb.classList.remove("is-placed");
  });

  let shownPreset = "";
  /** The phone has the presets in a line that scrolls. */
  function showPreset(name) {
    const chosen = eqPresetsEl.querySelector(".active");
    if (name === shownPreset || !chosen?.offsetWidth) return;
    shownPreset = name;
    const left = chosen.offsetLeft - (eqPresetsEl.clientWidth - chosen.offsetWidth) / 2;
    eqPresetsEl.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  let drawnPresets = "";
  function drawPresets() {
    const names = app.presetNames();
    if (names.join("\n") === drawnPresets) return;
    drawnPresets = names.join("\n");
    shownPreset = "";
    presetSizes.disconnect();
    eqPresetsEl.replaceChildren(presetThumb);
    presetSizes.observe(eqPresetsEl);
    names.forEach((name) => {
      const b = document.createElement("button");
      b.className = "pill";
      b.textContent = name;
      b.dataset.preset = name;
      b.addEventListener("click", () => {
        if (!app.choosePreset(name)) return;
        renderEqualizer();
        pushEqToBackend();
      });
      eqPresetsEl.appendChild(b);
      presetSizes.observe(b);
    });
  }

  function renderEqualizer() {
    renderStatus();
    renderPlace();
    const name = app.presetName();
    swapWords($("eq-name"), name);
    $("home-eq-val").textContent = name;
    drawPresets();
    document.querySelectorAll("#eq-presets button").forEach((b) => {
      const sel = b.dataset.preset === name;
      b.classList.toggle("active", sel);
      b.setAttribute("aria-pressed", String(sel));
    });
    movePresetThumb();
    showPreset(name);
    app.renderOwnPreset();
    heard().forEach((g, idx) => {
      const text = `${g > 0 ? "+" : g < 0 ? "\u2212" : ""}${Math.abs(g).toFixed(1)}`;
      $(`eq-chip-${idx}`).textContent = text;
      const meter = $(`eq-meter-${idx}`);
      meter.setAttribute("aria-valuenow", String(g));
      meter.setAttribute("aria-valuetext", `${g.toFixed(1)} dB`);
      if (!meter.dataset.drag) springTo(`eq${idx}`, (g + 6) / 12, (p) => setHeight(idx, p));
    });
    updateEqLiveSummary();
  }

  function buildEqualizerUI() {
    eqBandsEl.innerHTML = "";
    BANDS.forEach((meta, idx) => {
      const box = document.createElement("div");
      box.className = "eq-band";
      box.innerHTML = `
        <span class="eq-val" id="eq-chip-${idx}">0.0</span>
        <div class="ruler ruler-y" id="eq-meter-${idx}" tabindex="0" role="slider" aria-orientation="vertical" aria-label="${meta.name} (${meta.freq}) equalizer gain" aria-valuemin="-6" aria-valuemax="6" aria-valuenow="0"></div>
        <button type="button" class="eq-info-btn" aria-label="About ${meta.name} (${meta.freq})" aria-expanded="false">${meta.name}</button>
        <span class="eq-freq">${meta.freq}</span>
      `;

      const infoBtn = box.querySelector(".eq-info-btn");
      infoBtn.addEventListener("mouseenter", () => {
        if (!eqPopPinned) openEqPopover(infoBtn, idx, false);
      });
      infoBtn.addEventListener("mouseleave", () => {
        if (!eqPopPinned) {
          eqPopHoverTimer = setTimeout(() => {
            if (!eqPopPinned) closeEqPopover();
          }, 120);
        }
      });
      infoBtn.addEventListener("focus", () => {
        if (eqJustEscaped === infoBtn) {
          eqJustEscaped = null;
          return;
        }
        if (!eqPopPinned) openEqPopover(infoBtn, idx, false);
      });
      infoBtn.addEventListener("blur", () => {
        if (eqJustEscaped === infoBtn) eqJustEscaped = null;
        if (!eqPopPinned) closeEqPopover();
      });
      infoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (eqPopTrigger === infoBtn && eqPopPinned && eqPopover?.classList.contains("open")) {
          closeEqPopover();
        } else {
          openEqPopover(infoBtn, idx, true);
        }
      });

      const meter = box.querySelector(`#eq-meter-${idx}`);
      // One tick per half decibel, a long one every 2 dB.
      rulers[idx] = makeRuler(meter, {
        count: 25,
        vertical: true,
        major: (i) => i % 4 === 0,
        reach: 0.06,
        litFrom: 0.5,
      });

      const drag = (e) => {
        const p = rulers[idx].at(e);
        state.eqGains[idx] = snap(-6 + p * 12);
        state.eqPreset = "Custom";
        state.eqCustomGains = [...state.eqGains];
        jumpTo(`eq${idx}`, p, (v) => setHeight(idx, v));
        renderEqualizer();
      };

      meter.addEventListener("pointerdown", (e) => {
        if (e.button) return;
        meter.setPointerCapture(e.pointerId);
        meter.dataset.drag = "1";
        drag(e);
      });
      meter.addEventListener("pointermove", (e) => {
        if (meter.dataset.drag) drag(e);
      });
      const endDrag = () => {
        if (meter.dataset.drag === "1") {
          delete meter.dataset.drag;
          renderEqualizer();
          pushEqToBackend();
        }
      };
      meter.addEventListener("pointerup", endDrag);
      meter.addEventListener("pointercancel", endDrag);
      meter.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          state.eqGains[idx] = snap(heard()[idx] + stepSize());
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          state.eqGains[idx] = snap(heard()[idx] - stepSize());
        } else {
          return;
        }
        state.eqPreset = "Custom";
        state.eqCustomGains = [...state.eqGains];
        renderEqualizer();
        pushEqToBackend();
      });

      eqBandsEl.appendChild(box);
    });
    new ResizeObserver(measureCurve).observe(curve);
    document.fonts.ready.then(measureCurve);
  }

  $("btn-eq-reset").addEventListener("click", () => {
    state.eqPreset = "Balanced";
    state.eqGains = [0, 0, 0, 0, 0, 0];
    renderEqualizer();
    pushEqToBackend();
  });

  Object.assign(app, { wholeGain, closeEqPopover, buildEqualizerUI, renderEqualizer });
})();
