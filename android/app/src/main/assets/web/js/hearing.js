// The hearing test: twelve soft tones, and from how quiet they can be, a curve for each ear.
(() => {
  const app = window.BudsApp;
  const { $, api, state, makeRuler, springTo } = app;

  const PITCHES = [250, 500, 1000, 2000, 4000, 8000];
  const LABELS = ["250", "500", "1k", "2k", "4k", "8k"];
  // How much louder a tone has to be than one of 1 kHz before a healthy ear hears it (ISO 389-2)
  const TYPICAL = [14, 5.5, 0, 3, 5.5, 0];
  const QUIETEST = -90;
  const LOUDEST = -20;
  const STEP = 2;
  const STOPS = (LOUDEST - QUIETEST) / STEP;
  const START = 17;
  const SMALL = 4; // decibels; differences up to this are normal
  const MOST = 6;
  const SIDES = ["left", "right"];
  const TONES = SIDES.length * PITCHES.length;

  // Tones

  let audio = null;
  let playing = null;

  /** A tone that comes and goes, because a steady one is harder to notice. */
  function pulses(hz) {
    const rate = audio.sampleRate;
    const buffer = audio.createBuffer(1, Math.round(rate * 0.6), rate);
    const data = buffer.getChannelData(0);
    const on = rate * 0.36;
    const fade = rate * 0.03;
    for (let i = 0; i < on; i++) {
      const edge = Math.min(1, i / fade, (on - i) / fade);
      data[i] = Math.sin((2 * Math.PI * hz * i) / rate) * Math.sin((edge * Math.PI) / 2) ** 2;
    }
    return buffer;
  }

  function stopTone() {
    if (!playing) return;
    const { source, volume } = playing;
    volume.gain.setTargetAtTime(0, audio.currentTime, 0.015);
    source.stop(audio.currentTime + 0.1);
    playing = null;
  }

  function playTone(side, hz) {
    stopTone();
    const source = audio.createBufferSource();
    const volume = audio.createGain();
    const ears = audio.createChannelMerger(2);
    source.buffer = pulses(hz);
    source.loop = true;
    volume.gain.value = 0;
    source.connect(volume).connect(ears, 0, SIDES.indexOf(side));
    ears.connect(audio.destination);
    source.start();
    playing = { source, volume };
  }

  const setVolume = (stop) =>
    playing?.volume.gain.setTargetAtTime(
      10 ** ((QUIETEST + stop * STEP) / 20),
      audio.currentTime,
      0.03,
    );

  // From the quietest tones to a curve. Only differences count, because nobody knows how loud
  // the volume was set. It gives back half of what is missing, which is what feels natural.
  function curves(stops) {
    const heard = stops.map((stop, i) => stop * STEP - TYPICAL[i % PITCHES.length]);
    const middle = [...heard].sort((a, b) => a - b)[Math.floor(TONES / 2)];
    const gains = heard.map((level) =>
      Math.min(MOST, Math.round(Math.max(0, level - middle - SMALL)) / 2),
    );
    return { left: gains.slice(0, PITCHES.length), right: gains.slice(PITCHES.length) };
  }

  // The test

  const modal = $("hearing-modal");
  const ruler = makeRuler($("hearing-ruler"), {
    count: STOPS + 1,
    major: (i) => i % 7 === 0,
    reach: 0.04,
  });
  let at = -1; // -1 before the first tone, TONES after the last
  let stops = [];
  let dragging = false;
  let started = false; // the sound is plain until the test is over
  let askingVolume = false;

  function setStop(stop) {
    stops[at] = Math.max(0, Math.min(STOPS, stop));
    setVolume(stops[at]);
    $("hearing-ruler").setAttribute("aria-valuenow", String(stops[at]));
    springTo("hearing", stops[at] / STOPS, ruler.draw);
  }

  function chart({ left, right }) {
    const x = (i) => 14 + i * 58;
    const y = (gain) => 88 - (gain / MOST) * 74;
    const line = (gains) => gains.map((gain, i) => `${i ? "L" : "M"}${x(i)} ${y(gain)}`).join("");
    const marks = LABELS.map((label, i) => `<text x="${x(i)}" y="112">${label}</text>`).join("");
    return `
      <svg viewBox="0 0 318 118" role="img" aria-label="Boost for each ear, from low to high tones">
        <path class="hearing-zero" d="M0 88H318" />
        <path class="hearing-left" d="${line(left)}" />
        <path class="hearing-right" d="${line(right)}" />
        ${marks}
      </svg>
      <div class="hearing-key"><span class="is-left">Left ear</span><span class="is-right">Right ear</span></div>`;
  }

  function show() {
    const testing = at >= 0 && at < TONES;
    const done = at === TONES;
    const side = SIDES[Math.floor(at / PITCHES.length)];
    const profile = done ? curves(stops) : null;
    const even = done && [...profile.left, ...profile.right].every((gain) => !gain);
    $("hearing-title").textContent = testing
      ? `${side === "left" ? "Left" : "Right"} ear, tone ${(at % PITCHES.length) + 1} of ${PITCHES.length}`
      : done
        ? "Your hearing profile"
        : askingVolume
          ? "Set the volume to 50%?"
          : "Hearing test";
    $("hearing-text").textContent = testing
      ? "Slide until you can only just hear the tone."
      : done
        ? even
          ? "Both ears hear all tones about equally well, so there is nothing to change."
          : "This is how much each ear gets extra, from low tones to high ones. You can switch it off at any time."
        : askingVolume
          ? "At the volume you have now, some tones may be too quiet or too loud. Your own volume comes back after the test."
          : "Put both buds in and find a quiet place. You'll hear 12 soft tones, one ear at a time. It takes about two minutes, and it isn't a medical test.";
    $("hearing-level").hidden = !testing;
    $("hearing-result").hidden = !done || even;
    if (done) $("hearing-result").innerHTML = chart(profile);
    $("hearing-back").textContent =
      at > 0 && testing ? "Back" : askingVolume ? "Keep mine" : "Cancel";
    $("hearing-back").hidden = done && even;
    $("hearing-next").textContent = testing
      ? "Next"
      : done
        ? even
          ? "Done"
          : "Use it"
        : askingVolume
          ? "Set to 50%"
          : "Start";
  }

  function goTo(next) {
    at = next;
    show();
    if (at < 0 || at >= TONES) {
      stopTone();
      return;
    }
    playTone(SIDES[Math.floor(at / PITCHES.length)], PITCHES[at % PITCHES.length]);
    setStop(stops[at] ?? START);
  }

  async function begin() {
    audio ??= new AudioContext();
    audio.resume();
    if ((await api()?.start_hearing_test()) === false) {
      app.showToast("Play the sound of this device through your buds first.");
      return;
    }
    const fits = await api()?.is_test_volume();
    if (!modal.classList.contains("open")) {
      api()?.stop_hearing_test();
      return;
    }
    started = true;
    askingVolume = fits === false;
    if (askingVolume) show();
    else goTo(0);
  }

  async function answerVolume(change) {
    askingVolume = false;
    if (change && (await api()?.set_test_volume()) === false)
      app.showToast("Couldn't change the volume. Set it to about half yourself.");
    if (started) goTo(0);
  }

  function close() {
    if (!modal.classList.contains("open")) return false;
    modal.classList.remove("open");
    stopTone();
    if (started) api()?.stop_hearing_test();
    started = askingVolume = false;
    return true;
  }

  function save(hearing, hearingOn) {
    Object.assign(state, { hearing, hearingOn });
    renderHearing();
    api()?.set_hearing(hearing, hearingOn);
  }

  $("hearing-next").addEventListener("click", () => {
    if (askingVolume) {
      answerVolume(true);
    } else if (at < 0) {
      begin();
    } else if (at < TONES) {
      goTo(at + 1);
    } else {
      const profile = curves(stops);
      const helps = [...profile.left, ...profile.right].some(Boolean);
      const today = new Date();
      today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
      close();
      save({ ...profile, date: today.toISOString().slice(0, 10) }, helps);
    }
  });
  $("hearing-back").addEventListener("click", () => {
    if (askingVolume) answerVolume(false);
    else if (at > 0 && at < TONES) goTo(at - 1);
    else close();
  });

  const slider = $("hearing-ruler");
  slider.setAttribute("aria-valuemax", String(STOPS));
  const follow = (e) => setStop(Math.round(ruler.at(e) * STOPS));
  slider.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    slider.setPointerCapture(e.pointerId);
    dragging = true;
    follow(e);
  });
  slider.addEventListener("pointermove", (e) => dragging && follow(e));
  ["pointerup", "pointercancel"].forEach((type) =>
    slider.addEventListener(type, () => {
      dragging = false;
    }),
  );
  slider.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setStop(stops[at] + step);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });

  // The row on the Equalizer page

  function renderHearing() {
    const { hearing, hearingOn } = state;
    const blocked = /not detected/i.test(state.eqApoText ?? "") || state.eqStatus === "refused";
    const date = hearing?.date
      ? new Date(`${hearing.date}T12:00`).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "long",
        })
      : "";
    $("hearing-hint").textContent = blocked
      ? app.HEARING_BLOCKED
      : hearing
        ? `Tunes the sound to each of your ears.${date ? ` Tested on ${date}` : ""}`
        : "A two-minute test that tunes the sound to each of your ears";
    $("btn-hearing").textContent = hearing ? "Test again" : "Take the test";
    $("btn-hearing").hidden = blocked;
    $("sw-hearing").hidden = blocked || !hearing;
    app.setSwitch("sw-hearing", hearingOn);
  }
  $("sw-hearing").addEventListener("click", () => save(state.hearing, !state.hearingOn));
  $("btn-hearing").addEventListener("click", () => {
    if (!state.connected) {
      app.showToast("Connect your earbuds first.");
      return;
    }
    stops = [];
    at = -1;
    show();
    modal.classList.add("open");
    $("hearing-next").focus();
  });

  Object.assign(app, { renderHearing, closeHearing: close });
})();
