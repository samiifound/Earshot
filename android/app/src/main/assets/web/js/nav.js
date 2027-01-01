// The buttons at the bottom, Settings at the top, and moving between pages.
(() => {
  const app = window.BudsApp;
  const { $, prefersReducedMotion, state } = app;

  const items = [...document.querySelectorAll(".nav-item")];
  const glide = $("nav-glide");
  const inPill = items.filter((item) => item.closest(".nav-pill"));
  // Pages without a button of their own, and the page they open from
  const PARENTS = {
    color: "app_settings",
    last_seen: "app_settings",
    connections: "app_settings",
    about: "app_settings",
    experimental: "app_settings",
    looks: "experimental",
  };
  const parentOf = (page) => PARENTS[page];
  const rootOf = (page) => (PARENTS[page] ? rootOf(PARENTS[page]) : page);
  const SWAP = 150;
  let latest = 0;

  function select(page) {
    const at = items.findIndex((item) => item.dataset.page === rootOf(page));
    items.forEach((item, i) => {
      item.classList.toggle("active", i === at);
      if (i === at) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });

    // The highlight slides between the buttons in the pill, and fades when the page isn't there.
    const spot = inPill.indexOf(items[at]);
    if (spot < 0) glide.classList.remove("is-shown");
    else {
      const slides = glide.classList.contains("is-shown");
      if (!slides) glide.style.transition = "none";
      glide.style.transform = `translate3d(${spot * 100}%, 0, 0)`;
      void glide.offsetWidth;
      glide.style.transition = "";
      glide.classList.add("is-shown");
    }
  }

  function navigateTo(page) {
    if (state.page === page) {
      app.closeActiveSelect();
      $(`page-${page}`).scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      return;
    }
    const from = $(`page-${state.page}`);
    const to = $(`page-${page}`);
    state.page = page;
    app.closeActiveSelect(true);
    app.closeEqPopover();
    select(page);
    document.dispatchEvent(new CustomEvent("buds:page"));

    const turn = ++latest;
    document
      .querySelectorAll(".page")
      .forEach((p) => p.classList.remove("is-active", "is-entering", "is-leaving"));
    to.scrollTop = 0;
    if (prefersReducedMotion()) {
      to.classList.add("is-active");
      return;
    }
    from.classList.add("is-leaving");
    setTimeout(() => {
      if (turn === latest) from.classList.remove("is-leaving");
    }, SWAP);
    to.classList.add("is-entering");
    void to.offsetHeight; // so the entrance starts from here
    requestAnimationFrame(() => {
      if (turn !== latest) return;
      to.classList.remove("is-entering");
      to.classList.add("is-active");
    });
  }

  // Holding a button shows its name. Letting go of it then doesn't open the page.
  const HOLD = 450;
  const LINGER = 1500;
  const name = $("nav-name");
  let timer = 0;
  let held = null;

  function showName(item) {
    held = item;
    name.textContent = item.getAttribute("aria-label");
    const button = item.getBoundingClientRect();
    const shell = name.offsetParent.getBoundingClientRect();
    const half = name.offsetWidth / 2;
    const middle = button.left + button.width / 2 - shell.left;
    const x = Math.max(half + 12, Math.min(shell.width - half - 12, middle));
    const above = button.top - shell.top - name.offsetHeight - 10;
    // There is no room above the button at the top of the screen.
    const y = item.closest(".bar") ? above : button.bottom - shell.top + 4;
    name.style.left = `${x}px`;
    name.style.top = `${y}px`;
    name.classList.add("is-shown");
  }
  const hideName = () => name.classList.remove("is-shown");

  items.forEach((item) => {
    item.addEventListener("pointerdown", () => {
      clearTimeout(timer);
      held = null;
      hideName();
      timer = setTimeout(() => showName(item), HOLD);
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach((type) =>
      item.addEventListener(type, () => {
        if (type === "pointerleave" && !held) clearTimeout(timer);
        if (type === "pointerleave") return;
        clearTimeout(timer);
        if (held) timer = setTimeout(hideName, LINGER);
      }),
    );
    item.addEventListener("contextmenu", (e) => e.preventDefault());
    item.addEventListener("click", () => {
      if (held !== item) navigateTo(item.dataset.page);
      held = null;
    });
  });
  document
    .querySelectorAll("[data-goto]")
    .forEach((link) => link.addEventListener("click", () => navigateTo(link.dataset.goto)));
  $("btn-back").addEventListener("click", () => navigateTo(parentOf(state.page)));

  Object.assign(app, { navigateTo, parentOf });
})();
