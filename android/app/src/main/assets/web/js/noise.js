// The picture of what noise control does: noise comes in from the right, and the bud stops it,
// softens it or lets it through to the ear on the left. It moves for as long as the page is open.
// Without a connection it settles after a few seconds.
(() => {
  const app = window.BudsApp;
  const { springTo, jumpTo, prefersReducedMotion, onScreen, makeBuds } = app;
  const TICKS = 72;
  const BUD = 0.3; // where the bud sits, from the left
  const PLAY = 6500;

  const ramp = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  function makeNoise(stage) {
    const bed = stage.querySelector(".noise-ticks");
    const ticks = Array.from({ length: TICKS }, () => bed.appendChild(document.createElement("i")));
    const bud = makeBuds(stage.querySelector("canvas"), {
      scale: 4.1,
      rest: { x: 0, z: -0.5, yaw: -58, pitch: 4, lean: 0, size: 1 },
      only: "left",
    });

    // How much of each mode is showing, and the strength from 0 (Mild) to 1 (Max).
    const mix = { cancelling: 0, transparency: 0, off: 1, strength: 1 };
    let phase = 0;
    let speed = 0;
    let playUntil = 0;
    let running = false;
    let last = 0;
    let current = "";
    let live = false; // connected

    function loudness(d) {
      const { cancelling, transparency, off, strength } = mix;
      const left = 0.42 * (1 - strength); // what still gets through
      const wall = 0.14 + 0.5 * strength; // how far away the noise is stopped
      const stopped = d < 0 ? left * 0.7 : left + (1 - left) * ramp(wall - 0.12, wall + 0.24, d);
      return cancelling * stopped + transparency * (d < 0 ? 0.9 : 1) + off * (d < 0 ? 0.42 : 1);
    }

    function draw() {
      const heard = mix.transparency > 0.5;
      ticks.forEach((tick, i) => {
        const x = i / (TICKS - 1);
        const d = x < BUD ? (x - BUD) / BUD : (x - BUD) / (1 - BUD);
        const wave =
          0.52 * Math.abs(Math.sin(x * 19 + phase * 3.1)) +
          0.3 * Math.abs(Math.sin(x * 43 + phase * 5.3 + 1)) +
          0.18 * Math.abs(Math.sin(x * 7 + phase * 1.7 + 2));
        const near = ramp(0.03, 0.12, Math.abs(x - BUD));
        const level = Math.max(0, wave * loudness(d) * near);
        tick.style.transform = `scaleY(${(0.05 + 0.95 * level).toFixed(3)})`;
        tick.style.opacity = (near * (0.35 + 0.65 * Math.min(1, level * 2.4))).toFixed(3);
        const lit = heard && x < BUD;
        if (tick.lit !== lit) tick.classList.toggle("is-heard", (tick.lit = lit));
      });
    }

    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = live || now < playUntil ? 1 : 0;
      speed += (target - speed) * Math.min(1, dt * (target ? 5 : 1.6));
      if (!onScreen("noise_control") || (!target && speed < 0.01)) {
        running = false;
        speed = 0;
        return;
      }
      phase += dt * speed;
      draw();
      requestAnimationFrame(frame);
    }

    function play() {
      if (prefersReducedMotion() || !onScreen("noise_control")) return draw();
      playUntil = performance.now() + PLAY;
      if (running) return;
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    }

    const blend = (key, value) =>
      springTo(
        `noise-${key}`,
        value,
        (v) => {
          mix[key] = v;
          if (!running) draw();
        },
        { k: 60, c: 15 },
      );
    Object.entries(mix).forEach(([key, value]) =>
      jumpTo(`noise-${key}`, value, (v) => (mix[key] = v)),
    );
    draw();
    document.addEventListener("visibilitychange", play); // it stops while the window is hidden

    return {
      play,
      setMode(group, isSmart, connected) {
        const next = `${group}${isSmart}${connected}`;
        if (next === current) return;
        current = next;
        live = connected;
        ["cancelling", "transparency", "off"].forEach((g) => blend(g, g === group ? 1 : 0));
        bud.move("left", { alpha: connected ? 1 : 0.3 }, { k: 60, c: 15 });
        bud.setStatus(connected && group === "cancelling" ? "signal" : "none");
        play();
      },
      setStrength(p) {
        if (Math.abs(p - mix.strength) < 0.0005) return;
        mix.strength = p;
        play();
      },
    };
  }

  app.makeNoise = makeNoise;
})();
