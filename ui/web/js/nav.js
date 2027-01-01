(() => {
  const app = window.BudsApp;
  const { $, prefersReducedMotion, state } = app;

  const sidebar = $("sidebar");
  const sidebarBackdrop = $("sidebar-backdrop");
  const navScroll = $("nav-scroll");
  const navHighlight = $("nav-highlight");
  const navGlint = navHighlight.firstElementChild;
  const navItems = Array.from(document.querySelectorAll(".nav-item"));
  const compactBreakpoint = 900;
  let desktopCollapsed = false;
  let wasCompact = window.innerWidth <= compactBreakpoint;

  function isCompactMode() {
    return window.innerWidth <= compactBreakpoint;
  }

  function closeSidebarOverlay() {
    if (!isCompactMode()) return;
    sidebar.classList.add("collapsed");
    sidebarBackdrop.classList.remove("open");
    hideRailTooltip();
    requestAnimationFrame(highlightActive);
  }

  function syncSidebarResponsive(forceInit = false) {
    const compact = isCompactMode();
    if (compact) {
      if (forceInit || !wasCompact) {
        sidebar.classList.add("collapsed");
        sidebarBackdrop.classList.remove("open");
      }
    } else {
      sidebarBackdrop.classList.remove("open");
      sidebar.classList.toggle("collapsed", desktopCollapsed);
    }
    wasCompact = compact;
    requestAnimationFrame(highlightActive);
  }

  function moveNavHighlight(targetBtn, immediate = false) {
    const itemRect = targetBtn.getBoundingClientRect();
    const navRect = navScroll.getBoundingClientRect();
    const top = itemRect.top - navRect.top + navScroll.scrollTop;
    if (immediate || prefersReducedMotion()) {
      navHighlight.style.transition = "none";
      navHighlight.style.transform = `translate3d(0, ${top}px, 0)`;
      void navHighlight.offsetHeight;
      navHighlight.style.transition = "";
    } else {
      const last = new DOMMatrix(getComputedStyle(navHighlight).transform).m42;
      navHighlight.style.transform = `translate3d(0, ${top}px, 0)`;
      // The bright corner sweeps along the outline while it glides.
      if (Math.abs(top - last) > 1) {
        const from = top > last ? -100 : 100;
        navGlint.animate(
          [
            { transform: `translate3d(${from}%, 0, 0)`, opacity: 1 },
            { transform: `translate3d(${-from}%, 0, 0)`, opacity: 0 },
          ],
          { duration: 520, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
        );
      }
    }
  }

  const highlightActive = () => moveNavHighlight(document.querySelector(".nav-item.active"), true);
  document.fonts.ready.then(highlightActive);

  $("btn-hamburger").addEventListener("click", () => {
    const before = sidebar.offsetWidth;
    sidebar.classList.toggle("collapsed");
    // The width changes at once and the content slides into place, so nothing re-lays out per frame.
    if (!prefersReducedMotion() && !isCompactMode()) {
      document
        .querySelector(".main-area")
        .animate(
          [
            { transform: `translate3d(${before - sidebar.offsetWidth}px, 0, 0)` },
            { transform: "none" },
          ],
          { duration: 320, easing: "cubic-bezier(0.2, 0.9, 0.2, 1)" },
        );
    }
    if (isCompactMode()) {
      sidebarBackdrop.classList.toggle("open", !sidebar.classList.contains("collapsed"));
    } else {
      desktopCollapsed = sidebar.classList.contains("collapsed");
      sidebarBackdrop.classList.remove("open");
    }
    hideRailTooltip();
    requestAnimationFrame(highlightActive);
  });

  sidebarBackdrop.addEventListener("click", closeSidebarOverlay);
  window.addEventListener("resize", () => syncSidebarResponsive(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isCompactMode() && !sidebar.classList.contains("collapsed")) {
      closeSidebarOverlay();
    }
  });
  syncSidebarResponsive(true);

  new ResizeObserver(highlightActive).observe(navScroll);

  const railTooltip = $("rail-tooltip");
  let tipTimer = 0;

  function hideRailTooltip() {
    clearTimeout(tipTimer);
    railTooltip.classList.remove("show");
  }

  navItems.forEach((btn) => {
    btn.addEventListener("mouseenter", () => {
      if (!sidebar.classList.contains("collapsed")) return;
      hideRailTooltip();
      tipTimer = setTimeout(() => {
        const rect = btn.getBoundingClientRect();
        railTooltip.textContent = btn.dataset.tip || "";
        railTooltip.style.left = `${rect.right + 10}px`;
        railTooltip.style.top = `${rect.top + rect.height / 2 - 14}px`;
        railTooltip.classList.add("show");
      }, 400);
    });
    btn.addEventListener("mouseleave", hideRailTooltip);
    btn.addEventListener("mousedown", hideRailTooltip);
  });

  let navToken = 0;
  const PARENTS = { experimental: "app_settings", looks: "experimental" }; // pages without a button
  const rootOf = (page) => (PARENTS[page] ? rootOf(PARENTS[page]) : page);

  function navigateTo(pageKey) {
    const nextPage = $(`page-${pageKey}`);
    if (!nextPage || state.page === pageKey) return;

    const prevPage = $(`page-${state.page}`);
    state.page = pageKey;
    app.closeActiveSelect?.(true);
    app.closeEqPopover?.();
    closeSidebarOverlay();

    const button = rootOf(pageKey);
    navItems.forEach((btn) => {
      const active = btn.dataset.page === button;
      btn.classList.toggle("active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    moveNavHighlight(navItems.find((b) => b.dataset.page === button));

    document.dispatchEvent(new CustomEvent("buds:page"));

    const token = ++navToken;
    document.querySelectorAll(".page").forEach((p) => {
      if (p !== prevPage && p !== nextPage)
        p.classList.remove("is-active", "is-entering", "is-leaving");
    });

    if (prefersReducedMotion()) {
      prevPage.classList.remove("is-active", "is-entering", "is-leaving");
      nextPage.classList.remove("is-leaving", "is-entering");
      nextPage.classList.add("is-active");
      nextPage.scrollTop = 0;
      return;
    }

    prevPage.classList.remove("is-active", "is-entering");
    prevPage.classList.add("is-leaving");
    setTimeout(() => {
      if (token === navToken) prevPage.classList.remove("is-leaving");
    }, 150);

    nextPage.scrollTop = 0;
    nextPage.classList.remove("is-leaving", "is-active");
    nextPage.classList.add("is-entering");
    void nextPage.offsetHeight;
    requestAnimationFrame(() => {
      if (token !== navToken) return;
      nextPage.classList.remove("is-entering");
      nextPage.classList.add("is-active");
    });
  }

  navItems.forEach((btn) => btn.addEventListener("click", () => navigateTo(btn.dataset.page)));
  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.goto));
  });

  Object.assign(app, { navigateTo });
})();
