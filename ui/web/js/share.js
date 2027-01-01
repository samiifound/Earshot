// A setup code carries the buds' name, colour and equalizer from one Earshot app to another.
// It is short enough to type: no lookalike letters, and capitals don't matter.
(() => {
  const app = window.BudsApp;
  const { $, api, state, EQ_PRESETS, COLORS } = app;

  const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const VERSION = 1;
  const NAME_LIMIT = 32;
  const colors = [null, ...Object.keys(COLORS.air7)]; // there is no room for more in a code
  const presets = Object.keys(EQ_PRESETS);

  // Bits go in and come out in the same order, first the highest.
  function write(numbers) {
    const bits = numbers.map(([value, size]) => value.toString(2).padStart(size, "0")).join("");
    const padded = bits.padEnd(Math.ceil(bits.length / 5) * 5, "0");
    return padded.match(/.{5}/g).map((five) => LETTERS[parseInt(five, 2)]);
  }
  function reader(letters) {
    const bits = letters.map((l) => LETTERS.indexOf(l).toString(2).padStart(5, "0")).join("");
    let at = 0;
    return (size) => {
      if (at + size > bits.length) throw new RangeError("The code is too short");
      at += size;
      return parseInt(bits.slice(at - size, at), 2);
    };
  }
  const check = (letters) =>
    LETTERS[letters.reduce((n, l) => (n * 7 + LETTERS.indexOf(l) + 1) % 31, 3)];

  function makeCode({ deviceName, budColor, eqPreset, eqCustomGains }) {
    let name = [...deviceName].slice(0, NAME_LIMIT).join("");
    let bytes = new TextEncoder().encode(name);
    while (bytes.length > 63) {
      name = [...name].slice(0, -1).join("");
      bytes = new TextEncoder().encode(name);
    }
    const letters = write([
      [VERSION, 3],
      [Math.max(0, colors.indexOf(budColor)), 3],
      [Math.max(0, presets.indexOf(eqPreset)), 3],
      [eqCustomGains ? 1 : 0, 1],
      ...(eqCustomGains ?? []).map((gain) => [Math.round((gain + 6) * 2), 5]),
      [bytes.length, 6],
      ...[...bytes].map((byte) => [byte, 8]),
    ]);
    return [...letters, check(letters)].join("").replace(/.{4}(?=.)/g, "$& ");
  }

  /** The setup in a code, or null if it isn't one. */
  function readCode(text) {
    const clean = text.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
    const letters = [...clean.replace(/[\s-]/g, "")];
    const last = letters.pop();
    if (!letters.length || letters.some((l) => !LETTERS.includes(l)) || check(letters) !== last)
      return null;
    try {
      const next = reader(letters);
      if (next(3) !== VERSION) return null;
      const color = next(3);
      const preset = next(3);
      const custom = next(1) ? Array.from({ length: 6 }, () => next(5) / 2 - 6) : null;
      const bytes = Uint8Array.from({ length: next(6) }, () => next(8));
      const deviceName = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
      if (color >= colors.length || preset >= presets.length || !deviceName) return null;
      if (custom?.some((gain) => gain > 6)) return null;
      return {
        deviceName,
        budColor: colors[color],
        eqPreset: presets[preset],
        eqCustomGains: custom,
      };
    } catch {
      return null;
    }
  }

  async function apply(setup) {
    Object.assign(state, setup, { eqCustomGains: setup.eqCustomGains ?? state.eqCustomGains });
    const { eqPreset, eqCustomGains } = state;
    state.eqGains = [
      ...(eqPreset === "Custom" ? (eqCustomGains ?? EQ_PRESETS.Custom) : EQ_PRESETS[eqPreset]),
    ];
    api()?.set_bud_color(state.budColor);
    api()?.set_device_name(state.deviceName);
    window.__budsUpdate({});
    // The Custom curve travels too, even while another preset is in use. One after the other.
    if (setup.eqCustomGains && eqPreset !== "Custom")
      await api()?.set_eq("Custom", [...setup.eqCustomGains]);
    api()?.set_eq(eqPreset, [...state.eqGains]);
  }

  function renderShare() {
    $("share-code").textContent = makeCode(state);
  }

  async function copyText(el) {
    const text = el.textContent;
    let copied;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      getSelection().selectAllChildren(el);
      copied = document.execCommand("copy");
      getSelection().removeAllRanges();
    }
    app.showToast(copied ? "Code copied" : "Couldn't copy. Type the code instead.");
  }
  $("btn-share-copy").addEventListener("click", () => copyText($("share-code")));

  const input = $("share-input");
  const use = () => {
    const setup = readCode(input.value);
    if (!setup) {
      app.showToast("That code isn't complete. Check each letter.");
      return;
    }
    apply(setup);
    input.value = "";
    input.blur();
    app.showToast(`Now set up as ${setup.deviceName}`);
  };
  $("btn-share-use").addEventListener("click", use);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") use();
  });

  Object.assign(app, { renderShare, copyText });
})();
