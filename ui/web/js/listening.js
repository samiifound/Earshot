// The Stats page: time in your ears per day, how it was spent, and how long a charge lasts.
(() => {
  const app = window.BudsApp;
  const { $, api, state } = app;

  const KINDS = [
    [0, "Noise cancelling"],
    [1, "Transparency"],
    [2, "Noise control off"],
  ];
  const DAY = 86400000;
  let range = 7;
  let device = "all"; // or "own" or "others"
  let picked = 0; // the bar that is showing, counted from the left
  let days = [];

  function duration(minutes) {
    const all = Math.round(minutes);
    if (all < 60) return `${all}m`;
    return `${Math.floor(all / 60)}h${all % 60 ? `\u2009${all % 60}m` : ""}`;
  }
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const dateOf = (key) => {
    const [y, m, d] = key.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const words = (time, options) =>
    new Date(time).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });

  /** Minutes of each kind and in an ear, for each day on the chosen device. */
  function daysOf(which) {
    const { days: all, devices } = state.listening;
    if (which === "all" || devices.length < 2) return all;
    if (which === "own") return devices[0].days;
    const total = {};
    devices.slice(1).forEach((other) =>
      Object.entries(other.days).forEach(([date, row]) => {
        const [a, b, c, worn] = total[date] ?? [0, 0, 0, 0];
        total[date] = [a + row[0], b + row[1], c + row[2], Math.max(worn, row[3])];
      }),
    );
    return total;
  }

  function readDays() {
    const { today } = state.listening;
    const saved = daysOf(device);
    const last = dateOf(today);
    return Array.from({ length: range }, (_, i) => {
      const time = last - (range - 1 - i) * DAY;
      const row = saved[new Date(time).toISOString().slice(0, 10)] ?? [0, 0, 0, 0];
      const kinds = row.slice(0, 3);
      const sound = sum(kinds);
      return { time, kinds, sound, total: Math.max(sound, row[3] ?? 0) };
    });
  }

  // The top of the chart is a round number of hours, or half an hour on quiet weeks.
  const ceiling = (most) => (most <= 30 ? 30 : Math.ceil(most / 60) * 60);

  function dayName(day, i) {
    if (i === range - 1) return "today";
    if (i === range - 2) return "yesterday";
    return words(day.time, { weekday: "long", day: "numeric", month: "long" });
  }
  const whenOf = (day, i) => (i < range - 2 ? `on ${dayName(day, i)}` : dayName(day, i));

  function pick(i) {
    picked = Math.max(0, Math.min(range - 1, i));
    const day = days[picked];
    $("listen-time").textContent = duration(day.total);
    $("listen-day").textContent = `In your ears ${whenOf(day, picked)}`;
    $("listen-sound").textContent = duration(day.sound);
    $("listen-quiet").textContent = duration(Math.round(day.total) - Math.round(day.sound));
    [...$("listen-bars").children].forEach((bar, n) =>
      bar.classList.toggle("is-picked", n === picked),
    );
    const chart = $("listen-chart");
    chart.setAttribute("aria-valuenow", String(picked + 1));
    const sound = `${duration(day.sound)} with sound`;
    chart.setAttribute(
      "aria-valuetext",
      `${dayName(day, picked)}: ${duration(day.total)}, ${sound}`,
    );
  }

  function drawBars() {
    const top = ceiling(Math.max(...days.map((day) => day.total)));
    $("listen-top").textContent = duration(top);
    $("listen-half").textContent = duration(top / 2);
    const bars = $("listen-bars");
    if (bars.children.length !== range)
      bars.replaceChildren(
        ...days.map(() => {
          const bar = document.createElement("div");
          bar.className = "listen-bar";
          const fill = document.createElement("i");
          fill.append(document.createElement("b"));
          bar.append(fill, document.createElement("span"));
          return bar;
        }),
      );
    days.forEach((day, i) => {
      const [fill, label] = bars.children[i].children;
      // Even a minute leaves a mark, so a quiet day differs from a silent one.
      const height = day.total ? Math.max(2, (day.total / top) * 100) : 0;
      fill.style.height = `${height}%`;
      fill.firstChild.style.height = `${day.total ? (day.sound / day.total) * 100 : 0}%`;
      const every = range === 7 || (range - 1 - i) % 7 === 0;
      label.textContent = !every
        ? ""
        : words(day.time, range === 7 ? { weekday: "short" } : { day: "numeric", month: "short" });
    });
    $("listen-chart").setAttribute("aria-valuemax", String(range));
  }

  function meter(name, value, share) {
    const row = document.createElement("div");
    row.className = "listen-row";
    const title = Object.assign(document.createElement("span"), { textContent: name });
    const read = Object.assign(document.createElement("span"), { textContent: value });
    read.className = "num";
    const track = document.createElement("div");
    const fill = document.createElement("i");
    track.className = "listen-track";
    fill.style.width = `${share * 100}%`;
    track.append(fill);
    row.append(title, read, track);
    return row;
  }

  function renderListening() {
    if (state.page !== "listening") return;
    const several = state.listening.devices.length > 1;
    if (!several) device = "all";
    $("device-segmented").hidden = !several;
    if (several) app.setSegment("device-segmented", "device-thumb", (d) => d.device === device);
    $("listen-note").textContent =
      device === "all"
        ? "Time on both devices at once counts only once here."
        : "Time without sound counts on every device your buds are connected to.";
    $("listen-note").hidden = !several;
    const wasLast = !days.length || picked === days.length - 1;
    days = readDays();
    drawBars();
    pick(wasLast ? range - 1 : picked);

    const total = sum(days.map((day) => day.total));
    const heard = sum(days.map((day) => day.sound));
    const best = days.reduce((a, b) => (b.total > a.total ? b : a));
    $("listen-average").textContent = duration(total / range);
    $("listen-total").textContent = duration(total);
    $("listen-best").textContent = total ? duration(best.total) : "None yet";

    $("listen-kinds").replaceChildren(
      ...KINDS.map(([at, name]) => {
        const minutes = sum(days.map((day) => day.kinds[at]));
        return meter(name, duration(minutes), heard ? minutes / heard : 0);
      }),
    );

    const months = Object.entries(state.listening.battery).sort().reverse().slice(0, 6);
    const longest = 13 * 60; // realme's figure with noise control off
    $("listen-battery").replaceChildren(
      ...months.flatMap(([month, { noise, off }]) => {
        const name = words(dateOf(`${month}-01`), { month: "long", year: "numeric" });
        return [
          noise &&
            meter(`${name}, noise control on`, duration(noise), Math.min(1, noise / longest)),
          off && meter(`${name}, noise control off`, duration(off), Math.min(1, off / longest)),
        ].filter(Boolean);
      }),
    );
    $("listen-battery-note").textContent = months.length
      ? `How long a full charge lasts, measured while you listen.${state.model.known ? " New buds last about 7h\u200930m with noise cancelling and 13h without." : ""}`
      : "Appears once you've used about 15% of a charge while listening.";
  }

  document.querySelectorAll("#listen-segmented .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      range = Number(btn.dataset.days);
      days = [];
      document
        .querySelectorAll("#listen-segmented .segmented-btn")
        .forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
      app.setSegment("listen-segmented", "listen-thumb", (d) => Number(d.days) === range);
      renderListening();
    });
  });

  document.querySelectorAll("#device-segmented .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      device = btn.dataset.device;
      renderListening();
    });
  });
  setInterval(() => {
    if (app.onScreen("listening")) api()?.refresh_listening();
  }, 20000);

  // Point at a day, drag across them, or use the arrow keys.
  const chart = $("listen-chart");
  const pointed = (e) => {
    const r = $("listen-bars").getBoundingClientRect();
    pick(Math.floor(((e.clientX - r.left) / r.width) * range));
  };
  chart.addEventListener("pointermove", pointed);
  chart.addEventListener("pointerdown", pointed);
  chart.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse") pick(range - 1);
  });
  chart.addEventListener("keydown", (e) => {
    const next = { ArrowLeft: picked - 1, ArrowRight: picked + 1, Home: 0, End: range - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    pick(next);
  });

  Object.assign(app, { renderListening });
})();
