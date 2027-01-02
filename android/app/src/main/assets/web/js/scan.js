// Reads the QR code that Earshot on a PC shows, with the camera.
(() => {
  const app = window.BudsApp;
  const { $, api } = app;

  const LOOK_EVERY = 30; // milliseconds between two looks
  // Each look tries another way: how much of the picture's width, how many pixels across, and
  // whether to bring out the greys of a picture that is too bright.
  const WAYS = [
    [0.66, 420, false],
    [1, 480, true],
    [0.66, 480, true],
    [1, 640, false],
    [0.66, 480, false],
    [1, 420, true],
  ];
  const MIDDLE = 0.42; // where the frame is on screen, from the top
  const CURVE = Uint8Array.from({ length: 256 }, (_, n) => 255 * (n / 255) ** 5);
  const BRIGHTEST = 0.55; // of the picture may be plain white before the camera has to go darker
  const modal = $("scan-modal");
  const video = $("scan-video");
  const canvas = document.createElement("canvas");
  const picture = canvas.getContext("2d", { willReadFrequently: true });
  let stream = null;
  let timer = 0;
  let looks = 0;
  let exposure = null; // { track, min, max, step, value } if the camera lets us

  function closeScanner() {
    if (!modal.classList.contains("open")) return false;
    modal.classList.remove("open", "is-live");
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = exposure = video.srcObject = null;
    return true;
  }

  /** Focus and light follow the middle, where the code is. A screen is brighter than its room. */
  async function setUpCamera(track) {
    const can = track.getCapabilities?.() ?? {};
    const wishes = {};
    ["focusMode", "exposureMode", "whiteBalanceMode"].forEach((name) => {
      if (can[name]?.includes("continuous")) wishes[name] = "continuous";
    });
    if (can.pointsOfInterest) wishes.pointsOfInterest = [{ x: 0.5, y: MIDDLE }];
    const range = can.exposureCompensation;
    if (range?.max > range?.min) {
      const value = Math.max(range.min, -0.7);
      exposure = { track, ...range, value };
      wishes.exposureCompensation = value;
    }
    try {
      await track.applyConstraints({ advanced: [wishes] });
    } catch {
      exposure = null; // then the camera decides alone
    }
  }

  /** Steps the exposure when the middle of the picture is burnt out or too dark. */
  function adjustLight(data) {
    if (!exposure || looks % 6) return;
    let white = 0;
    let sum = 0;
    const pixels = data.length / 4;
    for (let i = 1; i < data.length; i += 4) {
      sum += data[i];
      if (data[i] > 248) white += 1;
    }
    const by = white / pixels > BRIGHTEST ? -0.7 : sum / pixels < 45 ? 0.7 : 0;
    const value = Math.min(exposure.max, Math.max(exposure.min, exposure.value + by));
    if (value === exposure.value) return;
    exposure.value = value;
    exposure.track
      .applyConstraints({ advanced: [{ exposureCompensation: value }] })
      .catch(() => (exposure = null));
  }

  /** Looks at a square around the frame. */
  function read() {
    const { videoWidth: w, videoHeight: h } = video;
    const [part, size, isBright] = WAYS[looks % WAYS.length];
    const side = Math.min(w, h) * part;
    const top = Math.max(0, Math.min(h - side, h * MIDDLE - side / 2));
    canvas.width = canvas.height = size;
    picture.drawImage(video, (w - side) / 2, top, side, side, 0, 0, size, size);
    const { data } = picture.getImageData(0, 0, size, size);
    adjustLight(data);
    if (isBright) {
      for (let i = 0; i < data.length; i += 4)
        data[i] = data[i + 1] = data[i + 2] = CURVE[data[i + 1]];
    }
    return window.jsQR(data, size, size, { inversionAttempts: "dontInvert" })?.data;
  }

  function look(onCode) {
    if (!stream) return; // closed meanwhile
    let text = null;
    if (video.videoWidth) {
      text = read();
      looks += 1;
    }
    const code = /^EARSHOT:(\w{16})$/.exec(text ?? "")?.[1];
    if (code) {
      navigator.vibrate?.(30);
      closeScanner();
      onCode(code);
      return;
    }
    timer = setTimeout(() => look(onCode), LOOK_EVERY);
  }

  /** Calls onCode once with the code. */
  async function scanCode(onCode) {
    if (!(await api()?.allow_camera())) {
      app.showToast("Without the camera, type the code instead.");
      return;
    }
    modal.classList.add("open");
    looks = 0;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "environment", width: { ideal: 1280 }, frameRate: { ideal: 30 } },
      });
      if (!modal.classList.contains("open")) {
        camera.getTracks().forEach((track) => track.stop()); // closed while it was starting
        return;
      }
      stream = video.srcObject = camera;
      setUpCamera(camera.getVideoTracks()[0]);
      await video.play();
      look(onCode);
    } catch {
      closeScanner();
      app.showToast("The camera didn't start. Type the code instead.");
    }
  }

  // The picture fades in once there is one.
  video.addEventListener("playing", () => modal.classList.add("is-live"));
  $("scan-cancel").addEventListener("click", closeScanner);
  document.addEventListener("visibilitychange", () => document.hidden && closeScanner());

  Object.assign(app, { scanCode, closeScanner });
})();
