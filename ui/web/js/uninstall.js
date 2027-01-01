(() => {
  const {
    $,
    api,
    applyTheme,
    springTo,
    jumpTo,
    swapWords,
    makeRuler,
    lightEdges,
    makeBuds,
  } = window.BudsApp;
  const CLOSING = 1700; // the case takes this long to close, even if Windows is done sooner
  const ruler = makeRuler($("progress"), { count: 81, major: (i) => i % 20 === 0, reach: 0.028 });
  let keep = true;

  // The installer backwards: the case stands open, and closes over the buds.
  const buds = makeBuds($("case"), {
    scale: 5,
    caseScale: 2.95,
    keepCase: true,
    rest: { x: 13.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
    left: { z: -2.5 },
  });
  buds.follow($("intro"));
  buds.move("all", { solid: 1 }, { k: 40, c: 13 });
  ["left", "right"].forEach((side) => buds.move(side, { alpha: 1 }));
  const openCase = (open) => {
    buds.move("all", { lid: open ? 1 : 0, led: open ? 1 : 0 }, { k: 30, c: 11 });
    ["left", "right"].forEach((side) =>
      buds.move(side, { rise: open ? 1 : 0 }, { k: open ? 26 : 60, c: open ? 9.5 : 15 }),
    );
  };

  const wait = (time) => new Promise((done) => setTimeout(done, time));

  function setProgress(progress) {
    $("progress").setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    springTo("progress", progress, ruler.draw, { k: 60, c: 16 });
  }

  function show(step, title, about) {
    $("setup").dataset.step = step;
    swapWords($("title"), title);
    swapWords($("about"), about);
  }

  async function uninstall() {
    jumpTo("progress", 0, ruler.draw);
    $("glow").dataset.tone = "none";
    show("progress", "Removing", "Getting ready");
    openCase(false);
    const [result] = await Promise.all([
      api()
        .uninstall(keep)
        .catch(() => ({ ok: false, note: "" })),
      wait(CLOSING),
    ]);
    if (!result.ok) {
      openCase(true);
      show("choose", "Not removed", `Something got in the way. ${result.note}`.trim());
      $("glow").dataset.tone = "low";
      $("next").textContent = "Try again";
      return;
    }
    setProgress(1);
    await wait(350);
    show("done", "Removed", "Earshot is no longer on this PC");
    $("kept").textContent = keep ? "Your settings and Stats are kept" : "Nothing is left behind";
    $("kept-hint").textContent = keep
      ? "Install Earshot again and it's all there"
      : "Your settings and Stats are deleted too";
    $("cancel").hidden = true;
    $("next").textContent = "Close";
    $("next").focus({ focusVisible: false });
  }

  window.__setupProgress = (progress, step) => {
    setProgress(progress);
    swapWords($("about"), step);
  };

  $("keep").addEventListener("click", () => {
    keep = !keep;
    $("keep").classList.toggle("on", keep);
    $("keep").setAttribute("aria-checked", String(keep));
  });
  $("cancel").addEventListener("click", () => api()?.finish());
  $("next").addEventListener("click", () => {
    const step = $("setup").dataset.step;
    if (step === "done") api().finish();
    else if (step === "choose") uninstall();
  });

  async function start() {
    const setup = await api().get_setup();
    applyTheme(setup.theme);
    $("folder").textContent = setup.folder;
    $("folder").title = setup.folder;
    $("equalizer").hidden = !setup.hasEqualizer;
    show("choose", "Uninstall", "Your earbuds keep working without Earshot");
    openCase(true);
  }

  lightEdges();
  if (api()) start();
  else window.addEventListener("pywebviewready", start);
})();
