// The colours the earbuds come in, and the picker for them.
(() => {
  const app = window.BudsApp;
  const { $, api, state, makeBuds, paintBuds } = app;

  // For each model that was drawn in 3D. The keys are its finishes, the usual one first. See findShape.
  const COLORS = {
    air7: {
      grey: "Slate Grey",
      gold: "Ivory Gold",
      purple: "Lavender Purple",
      green: "Moss Green",
    },
  };
  // The buds only report a number for their colour. The others are not known yet.
  const CODES = { air7: { 6: "grey" } };

  // Which drawing fits these buds, or null for the ones that have none.
  function shapeOf(model) {
    if (!model?.name && !state.connected) {
      if (!plain) findPlain(); // nobody knows yet which earbuds these are
      return null;
    }
    if (!model || model.known) return "air7";
    findShape(model);
    return shapes[keyOf(model)] ?? null;
  }

  // The earbuds to show: the real ones, or those that someone picked instead. See looks.js.
  const OWN_DRAWING = "realme Buds Air 7";
  const shown = ({ model, budLook }) =>
    budLook ? { name: budLook.name, known: budLook.name === OWN_DRAWING } : model;
  const shapeFor = (buds) => shapeOf(shown(buds));

  // The number is for earbuds that someone has renamed.
  const keyOf = ({ name, product }) => `${name}, ${product ?? ""}`;
  const ASK_AGAIN = 60_000;
  const PATIENCE = 400; // a new model may have to be downloaded, so plain earbuds show meanwhile
  const shapes = {}; // null while there is no drawing
  const chips = {}; // the lid, seam and base of each colour
  async function findShape(model) {
    const key = keyOf(model);
    if (!model.name || key in shapes) return;
    shapes[key] = null;
    const late = setTimeout(() => findPlain(), PATIENCE);
    const id = await addShape(model.name, model.product);
    clearTimeout(late);
    if (id) {
      shapes[key] = id;
      document.dispatchEvent(new Event("buds:model"));
    } else {
      findPlain();
      setTimeout(() => delete shapes[key], ASK_AGAIN);
    }
  }

  let plain = null; // the finish of the plain earbuds, once they are there
  let asking = false;
  async function findPlain() {
    if (plain || asking) return;
    asking = true;
    const id = await addShape("plain");
    asking = false;
    if (!id) return; // the next render asks again. Rendering from here would never end
    plain = Object.keys(COLORS[id])[0];
    document.dispatchEvent(new Event("buds:model"));
  }

  async function addShape(name, product) {
    const found = await Promise.resolve(app.findModel(name, product)).catch(() => null);
    if (!found) return null;
    const { id, colors, ...model } = found;
    if (COLORS[id]) return id;
    app.addModel({ id, ...model });
    COLORS[id] = {};
    Object.entries(colors).forEach(([color, { name: called, chip }]) => {
      COLORS[id][color] = called;
      chips[color] = chip;
    });
    return id;
  }
  const colorsOf = (buds) => COLORS[shapeFor(buds)] ?? {};

  // The colour the buds report, and the one someone picked or else that one.
  const reportedBy = (buds) => (buds.budLook ? null : CODES[shapeFor(buds)]?.[buds.colorId]);
  const pickedFor = ({ budLook, budColor }) => (budLook ? budLook.color : budColor);
  function colorOf(buds) {
    const picked = pickedFor(buds);
    const colors = colorsOf(buds);
    if (colors[picked]) return picked;
    return buds.budLook ? Object.keys(colors)[0] : reportedBy(buds);
  }

  const colorName = (buds) => colorsOf(buds)[colorOf(buds)];

  function paintFor(buds) {
    const shape = shapeFor(buds);
    const color = shape ? (colorOf(buds) ?? Object.keys(COLORS[shape])[0]) : plain;
    if (color) paintBuds(color);
  }

  // Fills a list of colours to choose from; again whenever the model is another one.
  function fillColors(list, group) {
    const colors = Object.entries(colorsOf(state));
    const key = colors.map(([color]) => color).join();
    if (list.dataset.colors !== key) {
      list.dataset.colors = key;
      list.replaceChildren(
        ...colors.map(([color, name]) => {
          const option = document.createElement("label");
          option.className = "color-option";
          option.innerHTML = '<input type="radio" /><span class="color-chip"></span><span></span>';
          const [input, chip, label] = option.children;
          Object.assign(input, { name: group, value: color });
          chip.classList.add(`is-${color}`);
          ["--lid", "--seam", "--base"].forEach((part, i) => {
            if (chips[color]) chip.style.setProperty(part, chips[color][i]);
          });
          label.textContent = name;
          return option;
        }),
      );
    }
    list.querySelectorAll("input").forEach((input) => {
      input.checked = input.value === colorOf(state);
    });
  }

  let preview = null; // built the first time the picker is opened

  function renderColor() {
    const { budColor, colorId, page } = state;
    const color = colorOf(state);
    const names = colorsOf(state);
    const reported = reportedBy(state);
    paintFor(state);

    $("color-name").textContent = colorName(state) ?? "Which one is yours?";
    $("color-hint").textContent = state.budLook
      ? `Showing the ${state.budLook.name}. Change it in Experimental features`
      : reported && color === reported
        ? "Read from your earbuds"
        : reported
          ? `Your earbuds say they are ${names[reported]}`
          : colorId != null && !budColor
            ? `This app doesn't know your earbuds' colour code (${colorId}) yet`
            : "Shown everywhere in the app";
    fillColors($("color-options"), "bud-color");
    fillColors($("welcome-colors"), "welcome-color");
    fillColors($("look-colors"), "look-color");

    if (page !== $("color-buds").closest(".page").id.slice(5)) return;
    if (!preview) {
      preview = makeBuds($("color-buds"), {
        scale: 5,
        caseScale: 2.9,
        keepCase: true,
        rest: { x: 13.2, z: 1.5, yaw: -20, pitch: 2, lean: 0, size: 1 },
        left: { z: -2.5 },
      });
      preview.follow?.($("color-panel"));
    }
    preview.show(true, { left: true, right: true });
  }

  /** Shows other earbuds, such as { name, color }, or the real ones again. */
  function setLook(look) {
    state.budLook = look;
    app.renderDetails();
    api()?.set_bud_look(look);
  }

  function pickColor(picked) {
    if (state.budLook) return setLook({ ...state.budLook, color: picked });
    // Picking what the buds report anyway goes back to following them.
    state.budColor = picked === reportedBy(state) ? null : picked;
    app.renderDetails();
    api()?.set_bud_color(state.budColor);
  }
  ["color-options", "welcome-colors", "look-colors"].forEach((id) =>
    $(id)?.addEventListener("change", (e) => pickColor(e.target.value)),
  );

  Object.assign(app, { COLORS, shapeOf, shapeFor, setLook, colorName, renderColor });
})();
