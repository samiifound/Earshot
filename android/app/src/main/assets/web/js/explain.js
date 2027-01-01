// A small question mark next to the settings whose name doesn't say enough. It opens a short answer.
(() => {
  const { $ } = window.BudsApp;

  // By the control of each setting
  const ANSWERS = {
    "sw-wind":
      "Wind on the microphones makes a rumbling sound while noise control is on. This softens it. Turn it off indoors.",
    "sw-vol-enhancer":
      "Lets your buds play louder than usual. Loud sound for a long time can harm your hearing, so use it only when you need it.",
    "sw-spatial":
      "Makes the sound feel as if it comes from the room and not from inside your head. Good for films. Some music sounds better without it.",
    "sw-game-mode":
      "Sound over Bluetooth always arrives a moment late. This makes the delay shorter, so it fits what you see. If the sound cuts out, turn it off.",
    "sw-hi-res":
      "Sends your music with more detail. The phone or PC has to support it too, and it uses more battery.",
    "sw-smart":
      "Mild, Moderate and Max keep one strength. Smart picks it for you, from how loud it is around you.",
    "sw-hearing":
      "A short test finds the quietest sounds each of your ears can hear. Earshot then raises what you miss. It isn't a medical test.",
    "sw-touch-lock":
      "While this is on, a touch does nothing. Handy when you lie down, or when your hair or hat keeps pausing the music.",
    "sw-dual":
      "Your buds stay connected to two devices, such as a phone and a laptop. When a call comes in on one, you don't have to connect again.",
  };

  Object.entries(ANSWERS).forEach(([id, answer]) => {
    const title = $(id).closest(".row, .strength-head").querySelector(".row-title");
    const button = document.createElement("button");
    button.className = "explain";
    button.setAttribute("aria-label", `What does ${title.textContent} mean?`);
    button.setAttribute("aria-expanded", "false");

    const box = document.createElement("div");
    box.className = "explained";
    box.append(document.createElement("p"));
    box.firstChild.textContent = answer;
    button.addEventListener("click", () => {
      const isOpen = box.classList.toggle("is-open");
      button.setAttribute("aria-expanded", String(isOpen));
    });
    title.append(button);
    const text = title.closest(".row-text");
    if (text) text.append(box);
    else title.closest(".strength-head").after(box);
  });
})();
