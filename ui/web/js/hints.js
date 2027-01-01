// One line of help the first time a page is opened, and never again.
(() => {
  const app = window.BudsApp;
  const { $, api, state } = app;

  function pair() {
    app.pairPhone();
    hide();
  }
  // For people who saw an earlier introduction. It comes before the other hint of its page.
  const NEWS = {
    name: "introduction",
    page: "home",
    when: () => state.connected,
    text: () => "There's a new introduction. See what your buds can do.",
    button: [
      "Take a look",
      () => {
        hide();
        app.openWelcome();
      },
    ],
  };
  // For each page: what to say, when it is true, and a button if there is something to do.
  const HINTS = {
    home: {
      text: () =>
        "Closing the window doesn't quit Earshot. It stays next to the clock, where a right-click changes the noise mode.",
    },
    noise_control: {
      when: () => state.connected && app.hasNoise(),
      text: () =>
        "You can change this without opening Earshot too. Right-click its icon next to the clock.",
    },
    equalizer: {
      text: () =>
        state.eqOnBuds
          ? "Your sound is saved on the buds, so it's the same on every device they connect to."
          : "Start with a preset, then drag a point to change it.",
    },
    device_controls: {
      when: () => state.connected,
      text: () => "Point at a gesture to see it on your buds, and click it to change what it does.",
    },
    listening: {
      text: () => "Earshot counts while it's running, even with its window closed.",
    },
    app_settings: {
      when: () => !state.sync.name,
      text: () =>
        "Do you have Earshot on your phone too? Pair the two once, and your equalizer, colour and Stats stay the same.",
      button: ["Pair a phone", pair],
    },
  };
  let shown = null;
  let isDone = false; // one for each visit is enough

  function markSeen(name, isSeen = true) {
    const others = (state.hintsSeen ?? []).filter((one) => one !== name);
    state.hintsSeen = isSeen ? [...others, name] : others;
    api()?.set_hint_seen(name, isSeen);
  }

  function hide() {
    const old = shown;
    if (!old) return;
    shown = null;
    old.classList.add("is-gone");
    setTimeout(() => old.remove(), 400);
  }

  function renderHint() {
    const { page, hintsSeen, welcomed } = state;
    if (shown?.dataset.page !== page) hide();
    if (isDone || !hintsSeen || !welcomed || app.isWelcoming()) return;
    const hint = [NEWS, { name: page, page, ...HINTS[page] }].find(
      (one) => one.page === page && !hintsSeen.includes(one.name),
    );
    if (!hint?.text || (hint.when && !hint.when())) return;

    shown = document.createElement("div");
    shown.className = "hint";
    shown.dataset.page = page;
    const line = document.createElement("div");
    const text = document.createElement("p");
    text.textContent = hint.text();
    const buttons = document.createElement("div");
    buttons.className = "hint-buttons";
    const actions = [["Got it", hide]];
    if (hint.button) actions.push(hint.button);
    actions.forEach(([name, act]) => {
      const button = document.createElement("button");
      button.className = act === hide ? "btn btn-quiet" : "btn";
      button.textContent = name;
      button.addEventListener("click", act);
      buttons.append(button);
    });
    line.append(text, buttons);
    shown.append(line);
    $(`page-${page}`).querySelector(".stack").prepend(shown);
    markSeen(hint.name);
    isDone = true;
  }

  document.addEventListener("buds:page", () => {
    isDone = false;
    renderHint();
  });
  Object.assign(app, { renderHint, markSeen });
})();
