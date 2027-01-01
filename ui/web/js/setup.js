(() => {
  const {
    $,
    api,
    state,
    applyTheme,
    springTo,
    jumpTo,
    swapWords,
    makeRuler,
    lightEdges,
    makeBuds,
  } = window.BudsApp;
  const switches = [...document.querySelectorAll("[data-choice]")];
  const ruler = makeRuler($("progress"), { count: 81, major: (i) => i % 20 === 0, reach: 0.028 });
  let choices = {};
  let updating = false;

  // The case is closed at first. Its lid opens with the progress, and the buds rise at the end.
  const buds = makeBuds($("case"), {
    scale: 5,
    caseScale: 2.95,
    keepCase: true,
    rest: { x: 13.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
    left: { z: -2.5 },
  });
  buds.follow($("intro"));
  buds.move("all", { solid: 1 }, { k: 40, c: 13 });
  const openLid = (by) => buds.move("all", { lid: by, led: by ? 1 : 0 }, { k: 30, c: 11 });
  const showBuds = (shown) =>
    ["left", "right"].forEach((side) => buds.move(side, { alpha: shown ? 1 : 0 }));

  function setProgress(progress) {
    $("progress").setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    springTo("progress", progress, ruler.draw, { k: 60, c: 16 });
    openLid(progress * 0.8);
  }

  function setSwitch(button, on) {
    button.classList.toggle("on", on);
    button.setAttribute("aria-checked", String(on));
  }

  function show(step, title, about) {
    $("setup").dataset.step = step;
    swapWords($("title"), title);
    swapWords($("about"), about);
  }

  function showChoices() {
    $("glow").dataset.tone = "none";
    show(
      "choose",
      updating ? "Update" : "Earshot",
      updating ? `Earshot ${state.version} is ready to install` : "",
    );
    $("next").textContent = updating ? "Update" : "Install";
  }

  async function install() {
    jumpTo("progress", 0, ruler.draw);
    showBuds(true);
    show("progress", updating ? "Updating" : "Installing", "Getting ready");
    const result = await api()
      .install(choices)
      .catch(() => ({ ok: false, note: "" }));
    if (!result.ok) {
      openLid(0);
      showChoices();
      show("choose", "Not installed", `Something got in the way. ${result.note}`.trim());
      $("glow").dataset.tone = "low";
      $("next").textContent = "Try again";
      return;
    }
    setProgress(1);
    openLid(1);
    buds.move("right", { rise: 1 }, { k: 26, c: 9.5 });
    setTimeout(() => buds.move("left", { rise: 1 }, { k: 26, c: 9.5 }), 130);
    buds.setStatus("signal");
    $("glow").dataset.tone = "signal";
    show("done", "Ready", result.note || `Earshot ${state.version} is installed`);
    $("cancel").hidden = true;
    $("next").textContent = "Finish";
    $("next").focus({ focusVisible: false });
  }

  window.__setupProgress = (progress, step) => {
    setProgress(progress);
    swapWords($("about"), step);
  };

  switches.forEach((button) =>
    button.addEventListener("click", () => {
      choices[button.dataset.choice] = !choices[button.dataset.choice];
      setSwitch(button, choices[button.dataset.choice]);
    }),
  );
  $("open").addEventListener("click", () => setSwitch($("open"), !$("open").matches(".on")));
  $("cancel").addEventListener("click", () => api()?.finish(false));
  $("next").addEventListener("click", () => {
    const step = $("setup").dataset.step;
    if (step === "done") api().finish($("open").matches(".on"));
    else if (step === "choose") install();
  });

  async function start() {
    const setup = await api().get_setup();
    applyTheme(setup.theme);
    state.version = setup.version;
    updating = !!setup.installed;
    choices = setup.choices;
    switches.forEach((button) => setSwitch(button, choices[button.dataset.choice]));
    $("folder").textContent = setup.folder;
    $("folder").title = setup.folder;
    $("equalizer").hidden = setup.hasEqualizer;
    $("equalizer-there").hidden = !setup.hasEqualizer;
    showChoices();
  }

  lightEdges();
  if (api()) start();
  else window.addEventListener("pywebviewready", start);
})();
