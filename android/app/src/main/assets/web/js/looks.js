// Which earbuds the app shows. They are the connected ones, unless someone picks others here.
// It only changes the picture: the settings are always those of the real earbuds.
(() => {
  const app = window.BudsApp;
  const { $, api, state, makeBuds } = app;
  const BRANDS = ["realme", "OnePlus", "OPPO", "CMF"];
  const DOTS = 4; // colours that fit in a row

  const list = $("look-list");
  const search = $("look-search");
  const own = makeRow(null, "Your own earbuds", "Whichever ones are connected");
  let groups = []; // a title and its rows, for each brand
  let asked = null;
  let preview = null; // built the first time the page is opened

  function makeRow(name, title, hint, colors = []) {
    const row = document.createElement("button");
    row.className = "row look-row";
    row.innerHTML = `
      <span class="row-text"><span class="row-title"></span><span class="row-hint"></span></span>
      <span class="look-dots" aria-hidden="true"></span>
      <svg class="look-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>`;
    row.querySelector(".row-title").textContent = title;
    row.querySelector(".row-hint").textContent = hint;
    row.querySelector(".look-dots").append(
      ...colors.slice(0, DOTS).map((color) => {
        const dot = document.createElement("i");
        dot.style.background = color;
        return dot;
      }),
    );
    row.dataset.look = name ?? "";
    row.addEventListener("click", () => {
      app.setLook(name && { name, color: null });
      row.closest(".page").scrollTo({ top: 0, behavior: "smooth" });
    });
    return row;
  }

  const countOf = (count) => (count === 1 ? "1 colour" : `${count} colours`);

  function fill(models) {
    const inOrder = new Intl.Collator("en", { numeric: true }).compare;
    models.sort((a, b) => inOrder(a.name, b.name));
    groups = BRANDS.map((brand) => {
      const title = document.createElement("h2");
      title.className = "group-title";
      title.textContent = brand;
      const box = document.createElement("div");
      box.className = "rows";
      box.append(
        ...models
          .filter(({ name }) => name.startsWith(`${brand} `))
          .map(({ name, colors }) =>
            makeRow(name, name.slice(brand.length + 1), countOf(colors.length), colors),
          ),
      );
      return { title, box };
    });
    const first = document.createElement("div");
    first.className = "rows";
    first.append(own);
    list.replaceChildren(first, ...groups.flatMap(({ title, box }) => [title, box]));
    search.placeholder = `Search ${models.length} earbuds`;
    filter();
    renderLooks();
  }

  function filter() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let found = 0;
    groups.forEach(({ title, box }) => {
      [...box.children].forEach((row) => {
        // "air7" finds Air 7 too.
        const name = row.dataset.look.toLowerCase();
        const text = `${name} ${name.replaceAll(" ", "")}`;
        row.hidden = !words.every((word) => text.includes(word));
      });
      const shown = [...box.children].filter((row) => !row.hidden).length;
      title.hidden = box.hidden = !shown;
      found += shown;
    });
    own.parentElement.hidden = words.length > 0;
    $("look-none").hidden = found > 0 || !groups.length;
  }
  search.addEventListener("input", filter);

  function renderLooks() {
    if (state.page !== "looks") return;
    asked ??= Promise.resolve(app.listModels())
      .then(fill)
      .catch(() => (asked = null)); // it asks again next time
    const name = state.budLook?.name;
    $("look-name").textContent = name ?? state.model.name ?? "Your own earbuds";
    list.querySelectorAll(".look-row").forEach((row) => {
      row.setAttribute("aria-pressed", String(row.dataset.look === (name ?? "")));
    });
    if (!preview) {
      preview = makeBuds($("look-buds"), {
        scale: 3.9,
        caseScale: 2.26,
        keepCase: true,
        rest: { x: 13.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
        left: { z: -2.5 },
      });
      preview.follow?.($("look-panel"));
    }
    preview.show(true, { left: true, right: true });
  }

  document.addEventListener("buds:page", renderLooks);
  Object.assign(app, { renderLooks });
})();
