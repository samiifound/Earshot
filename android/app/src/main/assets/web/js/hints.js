// One line of help the first time a page is opened, and never again.
(() => {
  const app = window.BudsApp;
  const { $, api, state } = app;

  function pair() {
    app.scanPc();
    hide();
  }
  // For people who saw an earlier introduction. It comes before the other hint of its page.
  const NEWS = {
    name: "introduction",
    page: "home",
    when: () => state.connected,
    title: "There's a new introduction",
    text: () => "See what your buds can do",
    button: [
      "Look",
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
        "Hold a button below to see its name. Everything else is in Settings, at the top right.",
    },
    noise_control: {
      when: () => state.connected && app.hasNoise(),
      text: () =>
        "Add the quick settings tile or the widget in Settings to change this without opening Earshot.",
    },
    equalizer: {
      text: () =>
        state.eqOnBuds
          ? "Your sound is saved on the buds, so it's the same on every device they connect to."
          : "Start with a preset, then drag a point to change it.",
    },
    device_controls: {
      when: () => state.connected,
      text: () => "Choose a side, then a gesture. The buds show you what it looks like.",
    },
    listening: {
      text: () => "Earshot counts while it's connected to your buds, even when it isn't open.",
    },
    app_settings: {
      when: () => !state.sync.name,
      title: "Do you use a PC too?",
      text: () => "Pair it once to keep both the same",
      button: ["Pair", pair],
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
    const box = document.createElement("div");
    const text = document.createElement("div");
    text.className = "hint-text";
    if (hint.title) {
      const title = document.createElement("div");
      title.className = "hint-title";
      title.textContent = hint.title;
      text.append(title);
    }
    text.append(hint.text());
    box.append(text);
    if (hint.button) {
      const [name, act] = hint.button;
      const button = document.createElement("button");
      button.className = "btn btn-solid";
      button.textContent = name;
      button.addEventListener("click", act);
      box.append(button);
    }
    const close = document.createElement("button");
    close.className = "hint-close";
    close.setAttribute("aria-label", "Close");
    close.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>';
    close.addEventListener("click", hide);
    box.append(close);
    shown.append(box);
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
