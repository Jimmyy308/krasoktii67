import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  initializeFirestore,
  doc,
  getDoc,
  collection,
  onSnapshot,
  runTransaction,
  updateDoc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { PARTICIPANTS, FORBIDDEN_PAIRS } from "./participants.js";

const firebaseApp = initializeApp(firebaseConfig);
const db = initializeFirestore(firebaseApp, {
  experimentalForceLongPolling: true
});

const GAME_DOC_ID = "main";
const CLAIM_STORAGE_KEY = "santa_single_claim_v3";
const DEFAULT_ADMIN_SECRET = "krasotki";

const DEFAULT_TITLE = "Тайный Санта";
const DEFAULT_GREETING =
  "Любимые красотки, уже скоро Новый Год и волшебство так же рядом.\nПора выбрать, кто кому будет дарить подарки!\n\nОбнял, приподнял — ИИ Антона А.А.";

const FORTUNES_2027 = [
  "✨ Пусть 2027 год принесёт больше лёгкости, классных моментов и поводов искренне улыбаться!",
  "✨ Желаю в новом году только приятных сюрпризов, крепкого здоровья и исполнения самых главных желаний!",
  "✨ Пусть рядом всегда будут близкие люди, с которыми тепло, спокойно и весело в любой день!",
  "✨ Пусть 2027-й будет щедрым на путешествия, яркие встречи и удачу во всех делах!",
  "✨ Желаю, чтобы в новом году на всё хватало времени, сил и хорошего настроения!",
  "✨ Пусть каждый месяц 2027 года дарит события, которые захочется запомнить надолго!",
  "✨ Пусть тревоги останутся в старом году, а в новом будет больше уюта, достатка и любви!",
  "✨ Желаю в 2027-м крутых достижений, вдохновения и тёплых вечеров в любимой компании!",
  "✨ Пусть всё, что ты задумаешь на этот год, сложится даже лучше, чем ты себе представляешь!",
  "✨ Желаю, чтобы в новом году сбывались и большие мечты, и маленькие ежедневные радости!",
  "✨ Пусть 2027 год пройдёт с хорошими новостями, верными друзьями и без лишнего стресса!",
  "✨ Желаю яркого Нового года, настоящего уюта и такого настроя, с которым всё по плечу!"
];

const appEl = document.getElementById("app");
const brandTitleEl = document.getElementById("brand-title");
const musicToggleBtn = document.getElementById("music-toggle-btn");
const openAdminBtn = document.getElementById("open-admin-btn");
const snowLayerEl = document.getElementById("snow-layer");
const confettiLayerEl = document.getElementById("confetti-layer");
const toastContainerEl = document.getElementById("toast-container");
const topGarlandEl = document.getElementById("top-garland");
const frogEasterBtn = document.getElementById("frog-easter-btn");
const easterOverlayEl = document.getElementById("easter-overlay");
const easterHeartsLayerEl = document.getElementById("easter-hearts-layer");
const easterCloseXBtn = document.getElementById("easter-close-x");
const easterCloseBtn = document.getElementById("easter-close-btn");
const boomOverlayEl = document.getElementById("boom-overlay");
const boomContentEl = document.getElementById("boom-content");

const state = {
  screen: "welcome", // "welcome" | "pick" | "confirm" | "spinning" | "result" | "admin"
  room: null,
  claimedMap: new Map(),
  pendingPick: null,
  revealedTarget: null,
  hideTarget: false,
  currentFortune: "",
  allCaughtCelebrated: false,
  adminAuthorized: false,
  musicPlaying: false,
  personMusicActive: false,
  currentPersonTrack: "",
  unsubscribes: []
};

/* ---------------- Utilities & SHA-256 ---------------- */

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message, isError = false) {
  const toast = document.createElement("div");
  toast.className = `toast${isError ? " error" : ""}`;
  toast.textContent = message;
  toastContainerEl.appendChild(toast);
  setTimeout(() => toast.remove(), 3400);
}

function formatError(err) {
  const code = err?.code || "";
  if (code === "permission-denied") {
    return "Нет доступа к базе Firestore. Проверь, что в Firebase Console → Rules нажата кнопка Publish.";
  }
  if (code === "unavailable" || code === "failed-precondition") {
    return "Нет связи с базой Firestore. Проверь интернет.";
  }
  return err?.message || "Произошла ошибка. Попробуй ещё раз.";
}

function randomToken(length = 14) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function sha256Fallback(asciiStr) {
  const utf8 = unescape(encodeURIComponent(asciiStr));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = "";
  const words = [];
  const asciiBitLength = utf8.length * 8;
  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};

  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  let padded = utf8 + "\x80";
  while ((padded.length % 64) - 56) padded += "\x00";
  for (let i = 0; i < padded.length; i++) {
    const j = padded.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3)) +
                w[i - 7] +
                (((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash.unshift((temp1 + temp2) | 0);
      hash[4] = (hash[4] + temp1) | 0;
      hash.pop();
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

async function sha256Hex(text) {
  if (window.crypto?.subtle?.digest) {
    const data = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return sha256Fallback(text);
}

function getInitials(name) {
  const words = (name || "?").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (name || "?").trim().slice(0, 2).toUpperCase();
}

function renderPhotoFrameHtml(person, sizeClass, extraClass = "") {
  const name = person?.name || "";
  const photo = person?.photo || "";
  const pos = person?.photoPos || "center 25%";
  if (photo) {
    return `<div class="photo-frame ${sizeClass} ${extraClass}"><img src="${escapeHtml(
      photo
    )}" alt="${escapeHtml(name)}" style="object-position:${escapeHtml(pos)}" /></div>`;
  }
  return `<div class="photo-frame ${sizeClass} ${extraClass}">${escapeHtml(
    getInitials(name)
  )}</div>`;
}

/* ---------------- Local Storage ---------------- */

function getSavedClaim() {
  try {
    return JSON.parse(localStorage.getItem(CLAIM_STORAGE_KEY) || "null");
  } catch {
    return null;
  }
}

function setSavedClaim(data) {
  try {
    if (!data) localStorage.removeItem(CLAIM_STORAGE_KEY);
    else localStorage.setItem(CLAIM_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

/* ---------------- Holiday Music, Per-Person Audio & Sound FX ---------------- */

const HOLIDAY_TRACK = "./music/holiday.wav";
const SILENT_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

if (navigator.audioSession) {
  try {
    navigator.audioSession.type = "playback";
  } catch {
    // ignore
  }
}

const mainAudio = new Audio();
mainAudio.loop = true;
mainAudio.preload = "auto";
mainAudio.setAttribute("playsinline", "");

function unlockPersonAudio() {
  if (!mainAudio.paused) return;
  const prevSrc = mainAudio.getAttribute("src");
  if (!prevSrc) {
    mainAudio.src = SILENT_WAV;
  }
  mainAudio.muted = true;
  const p = mainAudio.play();
  if (p && typeof p.then === "function") {
    p.then(() => {
      if (!state.musicPlaying && !state.personMusicActive) {
        mainAudio.pause();
        mainAudio.muted = false;
        if (!prevSrc) mainAudio.removeAttribute("src");
      } else {
        mainAudio.muted = false;
      }
    }).catch(() => {
      mainAudio.muted = false;
    });
  } else {
    mainAudio.muted = false;
  }
}

function stopPersonMusic() {
  mainAudio.pause();
  mainAudio.removeAttribute("src");
  state.personMusicActive = false;
  state.currentPersonTrack = "";
  state.musicPlaying = false;
  updateMusicButton();
}

async function playPersonMusic(person) {
  const trackUrl = person?.music || "";
  if (!trackUrl) return false;

  state.currentPersonTrack = trackUrl;
  state.personMusicActive = true;
  state.musicPlaying = true;
  updateMusicButton();

  if (mainAudio.getAttribute("src") !== trackUrl) {
    mainAudio.src = trackUrl;
  }
  mainAudio.muted = false;
  mainAudio.volume = 0.85;
  mainAudio.currentTime = 0;

  try {
    await mainAudio.play();
    return true;
  } catch {
    state.musicPlaying = false;
    updateMusicButton();
    return false;
  }
}

const AudioEngine = (() => {
  let ctx = null;

  const N = {
    C5: 523.25, E5: 659.25, G5: 783.99
  };

  function ensureContext() {
    if (navigator.audioSession) {
      try {
        navigator.audioSession.type = "playback";
      } catch {
        // ignore
      }
    }
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playBellNote(freq, durationSec, volume = 0.085) {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;

    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    const gain = c.createGain();
    const osc2Gain = c.createGain();

    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, now);

    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 2, now);
    osc2Gain.gain.setValueAtTime(0.18, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.35, durationSec * 1.15));

    osc1.connect(gain);
    osc2.connect(osc2Gain);
    osc2Gain.connect(gain);
    gain.connect(c.destination);

    osc1.start(now);
    osc2.start(now);
    const stopAt = now + Math.max(0.4, durationSec * 1.25);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
  }

  function startMusic() {
    ensureContext();
    state.personMusicActive = false;
    state.currentPersonTrack = "";
    if (mainAudio.getAttribute("src") !== HOLIDAY_TRACK) {
      mainAudio.src = HOLIDAY_TRACK;
    }
    mainAudio.muted = false;
    mainAudio.volume = 0.65;
    mainAudio.loop = true;

    state.musicPlaying = true;
    updateMusicButton();

    const p = mainAudio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        state.musicPlaying = false;
        updateMusicButton();
      });
    }
  }

  function stopMusic() {
    if (!state.personMusicActive) {
      mainAudio.pause();
    }
    state.musicPlaying = false;
    updateMusicButton();
  }

  function toggleMusic() {
    if (state.personMusicActive && state.currentPersonTrack) {
      if (!mainAudio.paused) {
        mainAudio.pause();
        state.musicPlaying = false;
      } else {
        mainAudio.play().then(() => {
          state.musicPlaying = true;
          updateMusicButton();
        }).catch(() => {});
        state.musicPlaying = true;
      }
      updateMusicButton();
      return;
    }

    if (state.musicPlaying && !mainAudio.paused) {
      stopMusic();
    } else {
      startMusic();
    }
  }

  function playTick() {
    const c = ensureContext();
    if (!c) return;
    playBellNote(880 + Math.random() * 140, 0.08, 0.05);
  }

  function playSplash() {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  function playRevealFanfare() {
    const c = ensureContext();
    if (!c) return;
    [N.C5, N.E5, N.G5, N.C5 * 2].forEach((freq, idx) => {
      setTimeout(() => playBellNote(freq, 0.75, 0.11), idx * 95);
    });
  }

  function playFrogRibbit() {
    const c = ensureContext();
    if (!c) return;
    [0, 0.19].forEach((offset, idx) => {
      const start = c.currentTime + offset;
      const osc = c.createOscillator();
      const filter = c.createBiquadFilter();
      const gain = c.createGain();

      osc.type = "sawtooth";
      const base = idx === 0 ? 150 : 180;
      osc.frequency.setValueAtTime(base, start);
      osc.frequency.exponentialRampToValueAtTime(base * 1.65, start + 0.06);
      osc.frequency.exponentialRampToValueAtTime(base * 0.78, start + 0.14);

      filter.type = "bandpass";
      filter.frequency.setValueAtTime(520, start);
      filter.Q.setValueAtTime(3.2, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.15);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(c.destination);

      osc.start(start);
      osc.stop(start + 0.16);
    });
  }

  function playLineTension() {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(620 + Math.random() * 220, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.055);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  function playRoyalBoom() {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;

    const sub = c.createOscillator();
    const subGain = c.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.55);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.32, now + 0.02);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    sub.connect(subGain);
    subGain.connect(c.destination);
    sub.start(now);
    sub.stop(now + 0.68);

    [N.C5, N.E5, N.G5, N.C5 * 2].forEach((freq, idx) => {
      setTimeout(() => playBellNote(freq, 0.9, 0.13), idx * 55);
    });
  }

  return {
    startMusic,
    stopMusic,
    toggleMusic,
    playTick,
    playSplash,
    playRevealFanfare,
    playFrogRibbit,
    playLineTension,
    playRoyalBoom
  };
})();

function updateMusicButton() {
  musicToggleBtn.textContent = state.musicPlaying ? "🔊 Музыка: вкл" : "🔇 Музыка: выкл";
}

musicToggleBtn.addEventListener("click", () => {
  AudioEngine.toggleMusic();
});

/* ---------------- Snow & Confetti ---------------- */

function initSnow() {
  for (let i = 0; i < 28; i++) {
    const flake = document.createElement("span");
    flake.className = "snowflake";
    flake.textContent = i % 3 === 0 ? "❄" : "•";
    flake.style.left = `${(i * 3.7 + Math.random() * 2.5) % 100}%`;
    flake.style.fontSize = `${10 + Math.random() * 13}px`;
    flake.style.animationDuration = `${7 + Math.random() * 9}s`;
    flake.style.animationDelay = `${-Math.random() * 12}s`;
    snowLayerEl.appendChild(flake);
  }
}

function initTopGarland() {
  if (!topGarlandEl) return;
  const count = 26;
  topGarlandEl.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const bulb = document.createElement("span");
    bulb.className = "fairy-bulb";
    topGarlandEl.appendChild(bulb);
  }
}

let easterHeartTimer = null;

function openFrogEasterEgg() {
  AudioEngine.playFrogRibbit();
  if (!easterOverlayEl || !easterHeartsLayerEl) return;

  easterOverlayEl.hidden = false;
  easterHeartsLayerEl.innerHTML = "";

  const hearts = ["❤️", "💖", "💕", "💗", "💛", "💚"];

  function spawnHeart() {
    if (easterOverlayEl.hidden) return;
    const h = document.createElement("span");
    h.className = "floating-heart";
    h.textContent = hearts[Math.floor(Math.random() * hearts.length)];
    h.style.left = `${4 + Math.random() * 92}%`;
    h.style.fontSize = `${18 + Math.random() * 22}px`;
    h.style.setProperty("--h-drift", `${(Math.random() - 0.5) * 90}px`);
    const dur = 2.6 + Math.random() * 1.6;
    h.style.animationDuration = `${dur}s`;
    easterHeartsLayerEl.appendChild(h);
    setTimeout(() => {
      if (h.parentNode) h.remove();
    }, dur * 1000 + 100);
  }

  for (let i = 0; i < 14; i++) {
    setTimeout(spawnHeart, i * 80);
  }

  if (easterHeartTimer) clearInterval(easterHeartTimer);
  easterHeartTimer = setInterval(spawnHeart, 240);
}

function closeFrogEasterEgg() {
  if (easterHeartTimer) {
    clearInterval(easterHeartTimer);
    easterHeartTimer = null;
  }
  if (easterOverlayEl) {
    easterOverlayEl.hidden = true;
  }
  if (easterHeartsLayerEl) {
    easterHeartsLayerEl.innerHTML = "";
  }
}

function initFrogEasterEgg() {
  if (frogEasterBtn) {
    frogEasterBtn.addEventListener("click", () => {
      openFrogEasterEgg();
    });
  }
  if (easterCloseXBtn) {
    easterCloseXBtn.addEventListener("click", closeFrogEasterEgg);
  }
  if (easterCloseBtn) {
    easterCloseBtn.addEventListener("click", closeFrogEasterEgg);
  }
  if (easterOverlayEl) {
    easterOverlayEl.addEventListener("click", (e) => {
      if (e.target === easterOverlayEl || e.target === easterHeartsLayerEl) {
        closeFrogEasterEgg();
      }
    });
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && easterOverlayEl && !easterOverlayEl.hidden) {
      closeFrogEasterEgg();
    }
  });
}

const BOOM_THEMES = {
  king: {
    icon: "👑",
    headline: "БУМ! КОРОЛЬ ЭТОГО БОЛОТА!",
    badgeClass: "is-royal"
  },
  queen: {
    icon: "👑",
    headline: "БУМ! КОРОЛЕВА БОЛОТА!",
    badgeClass: "is-royal"
  },
  coach: {
    icon: "🏋️‍♂️",
    headline: "БУМ! ТРЕНИРОВКА НАЧАЛАСЬ!",
    badgeClass: "is-coach"
  },
  hot: {
    icon: "🔥",
    headline: "БУМ! ОСТОРОЖНО, ГОРЯЧО!",
    badgeClass: "is-hot"
  },
  vibe: {
    icon: "✨",
    headline: "БУМ! ВАЙБ НА МАКСИМУМЕ!",
    badgeClass: "is-vibe"
  },
  gold: {
    icon: "🪙",
    headline: "БУМ! ЗОЛОТОЙ ДЖЕКПОТ!",
    badgeClass: "is-gold"
  },
  bbq: {
    icon: "🍖",
    headline: "БУМ! ЗАПАХЛО ШАШЛЫКОМ!",
    badgeClass: "is-bbq"
  },
  medic: {
    icon: "🩺",
    headline: "БУМ! АЙБОЛИТ В ДЕЛЕ!",
    badgeClass: "is-medic"
  }
};

let boomTimer = null;

function triggerRoyalBoom(person) {
  const theme = BOOM_THEMES[person?.boom];
  if (!theme || !boomOverlayEl || !boomContentEl) return;
  if (boomTimer) {
    clearTimeout(boomTimer);
    boomTimer = null;
  }

  boomOverlayEl.className = `boom-overlay is-${person.boom}`;
  boomContentEl.innerHTML = `
    <div class="boom-crown">${theme.icon}</div>
    <div class="boom-headline">${escapeHtml(theme.headline)}</div>
    <div class="boom-sub">${escapeHtml(person.title || person.name)}</div>
  `;

  boomOverlayEl.hidden = false;
  AudioEngine.playRoyalBoom();

  boomTimer = setTimeout(() => {
    boomOverlayEl.hidden = true;
    boomOverlayEl.className = "boom-overlay";
    boomContentEl.innerHTML = "";
  }, 1750);
}

function launchConfetti() {
  confettiLayerEl.innerHTML = "";
  const colors = ["#c63637", "#d99b26", "#26996f", "#ffffff", "#ffe39b"];
  for (let i = 0; i < 55; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.setProperty("--drift", `${(Math.random() - 0.5) * 180}px`);
    piece.style.animationDuration = `${2.1 + Math.random() * 1.6}s`;
    piece.style.animationDelay = `${Math.random() * 0.3}s`;
    confettiLayerEl.appendChild(piece);
  }
  setTimeout(() => {
    confettiLayerEl.innerHTML = "";
  }, 4200);
}

/* ---------------- Fair Live Bijection Solver ---------------- */

function randomInt(maxExclusive) {
  const rand = new Uint32Array(1);
  crypto.getRandomValues(rand);
  return rand[0] % maxExclusive;
}

function buildForbiddenSets(participants, forbiddenPairs = FORBIDDEN_PAIRS) {
  const n = participants.length;
  const indexById = new Map(participants.map((p, idx) => [p.id, idx]));
  const forbidden = Array.from({ length: n }, (_, i) => new Set([i]));

  for (const [idA, idB] of forbiddenPairs) {
    const idxA = indexById.get(idA);
    const idxB = indexById.get(idB);
    if (idxA !== undefined && idxB !== undefined && idxA !== idxB) {
      forbidden[idxA].add(idxB);
      forbidden[idxB].add(idxA);
    }
  }
  return { indexById, forbidden };
}

function canCompletePairs(participants, forbiddenPairs, fixedByGiverId) {
  const n = participants.length;
  const { indexById, forbidden } = buildForbiddenSets(participants, forbiddenPairs);
  const enforceNoMutual = n >= 3;

  const fixedAss = new Map();
  const used = new Set();

  for (const [gId, rId] of Object.entries(fixedByGiverId || {})) {
    const gIdx = indexById.get(gId);
    const rIdx = indexById.get(rId);
    if (gIdx === undefined || rIdx === undefined) continue;
    if (forbidden[gIdx].has(rIdx) || used.has(rIdx)) return false;
    if (enforceNoMutual && fixedAss.get(rIdx) === gIdx) return false;
    fixedAss.set(gIdx, rIdx);
    used.add(rIdx);
  }

  const remaining = [];
  for (let i = 0; i < n; i++) {
    if (!fixedAss.has(i)) remaining.push(i);
  }
  if (remaining.length === 0) return true;

  const allowed = new Map();
  for (const g of remaining) {
    const list = [];
    for (let r = 0; r < n; r++) {
      if (!forbidden[g].has(r) && !used.has(r)) list.push(r);
    }
    allowed.set(g, list);
  }
  remaining.sort((a, b) => allowed.get(a).length - allowed.get(b).length);

  function backtrack(step) {
    if (step === remaining.length) return true;
    const g = remaining[step];
    for (const r of allowed.get(g)) {
      if (used.has(r)) continue;
      if (enforceNoMutual && fixedAss.get(r) === g) continue;
      fixedAss.set(g, r);
      used.add(r);
      if (backtrack(step + 1)) return true;
      used.delete(r);
      fixedAss.delete(g);
    }
    return false;
  }

  return backtrack(0);
}

function pickRandomValidTargetFor(giverId, fixedByGiverId, participants = PARTICIPANTS, forbiddenPairs = FORBIDDEN_PAIRS) {
  const n = participants.length;
  const { indexById, forbidden } = buildForbiddenSets(participants, forbiddenPairs);
  const giverIdx = indexById.get(giverId);
  if (giverIdx === undefined) {
    throw new Error("Участник не найден в списке.");
  }

  const enforceNoMutual = n >= 3;
  const usedIds = new Set(Object.values(fixedByGiverId || {}));
  const validCandidates = [];

  for (let r = 0; r < n; r++) {
    const cand = participants[r];
    if (forbidden[giverIdx].has(r)) continue;
    if (usedIds.has(cand.id)) continue;
    if (enforceNoMutual && fixedByGiverId[cand.id] === giverId) continue;

    const testFixed = { ...fixedByGiverId, [giverId]: cand.id };
    if (canCompletePairs(participants, forbiddenPairs, testFixed)) {
      validCandidates.push(cand);
    }
  }

  if (validCandidates.length === 0) {
    throw new Error("Не осталось подходящих вариантов без нарушения правил. Попроси админа перемешать заново.");
  }

  return validCandidates[randomInt(validCandidates.length)];
}

/* ---------------- Auto-Sync Roster & Init ---------------- */

function getRosterList() {
  return PARTICIPANTS.map((p, order) => ({
    id: p.id,
    name: p.name,
    title: p.title || "",
    boom: p.boom || "",
    specialStyle: p.specialStyle || "",
    photo: p.photo || "",
    photoPos: p.photoPos || "center 25%",
    music: p.music || "",
    order,
    claimed: Boolean(state.claimedMap.get(p.id))
  }));
}

async function computeRosterSignature() {
  const peoplePart = PARTICIPANTS.map((p) => `${p.id}:${p.name}`).join("|");
  const pairsPart = FORBIDDEN_PAIRS.map(([a, b]) => [a, b].sort().join("-"))
    .sort()
    .join(",");
  return sha256Hex(`v4-live##${peoplePart}##${pairsPart}`);
}

function withTimeout(promise, ms = 12000, message = "Превышено время ожидания ответа от Firebase (проверь интернет или VPN).") {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))
  ]);
}

async function ensureGameInitialized(forceReshuffle = false) {
  if (PARTICIPANTS.length < 2) return;

  const rosterSignature = await computeRosterSignature();
  const roomRef = doc(db, "rooms", GAME_DOC_ID);

  if (!forceReshuffle) {
    const quickSnap = await withTimeout(getDoc(roomRef), 12000);
    const quickData = quickSnap.exists() ? quickSnap.data() : null;
    if (quickData && quickData.rosterSignature === rosterSignature) {
      state.room = { id: quickSnap.id, ...quickData };
      return;
    }
  }

  const adminHash = await sha256Hex(`admin:${DEFAULT_ADMIN_SECRET}`);
  let createdRoomData = null;

  await withTimeout(
    runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      const data = snap.exists() ? snap.data() : null;
      if (!forceReshuffle && data && data.rosterSignature === rosterSignature) {
        createdRoomData = { id: snap.id, ...data };
        return;
      }

      const gameVersion = randomToken(10);
      const roomPayload = {
        title: DEFAULT_TITLE,
        greeting: DEFAULT_GREETING,
        gameVersion,
        rosterSignature,
        adminHash,
        updatedAt: serverTimestamp()
      };

      tx.set(roomRef, roomPayload);
      createdRoomData = { id: GAME_DOC_ID, ...roomPayload };

      for (let i = 0; i < PARTICIPANTS.length; i++) {
        const giver = PARTICIPANTS[i];
        tx.set(doc(db, "rooms", GAME_DOC_ID, "participants", giver.id), {
          name: giver.name,
          order: i,
          claimed: false,
          claimedAt: null
        });
        tx.set(doc(db, "rooms", GAME_DOC_ID, "assignments", giver.id), {
          targetId: null,
          targetName: null,
          gameVersion
        });
      }
    }),
    12000
  );

  if (createdRoomData) {
    state.room = createdRoomData;
  }
}

function cleanupListeners() {
  while (state.unsubscribes.length) {
    const unsub = state.unsubscribes.pop();
    try {
      unsub();
    } catch {
      // ignore
    }
  }
}

let initPromise = null;
let initDone = false;

async function initApp() {
  cleanupListeners();

  document.getElementById("brand-santa-icon").addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    launchConfetti();
    AudioEngine.playRevealFanfare();
    showToast("🎅 Хо-хо-хо! С наступающим Новым годом!");
  });

  document.getElementById("brand-home").addEventListener("click", (e) => {
    e.preventDefault();
    stopPersonMusic();
    state.adminAuthorized = false;
    state.revealedTarget = null;
    state.currentFortune = "";
    state.screen = "welcome";
    renderCurrentScreen();
  });

  const params = new URLSearchParams(window.location.search);
  const urlAdmin = params.get("admin");
  if (urlAdmin) {
    const h = await sha256Hex(`admin:${urlAdmin}`);
    const expected = await sha256Hex(`admin:${DEFAULT_ADMIN_SECRET}`);
    if (h === expected) {
      state.adminAuthorized = true;
      state.screen = "admin";
    }
  }

  // Render immediately without waiting for network
  renderCurrentScreen();

  initPromise = ensureGameInitialized(false)
    .then(() => {
      initDone = true;
    })
    .catch((err) => {
      console.error("Init sync error:", err);
      initDone = false;
      throw err;
    });

  initPromise.catch(() => {});

  const unsubRoom = onSnapshot(
    doc(db, "rooms", GAME_DOC_ID),
    async (snap) => {
      state.room = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      brandTitleEl.textContent = state.room?.title || DEFAULT_TITLE;

      if (state.screen === "admin" || state.screen === "result") {
        renderCurrentScreen();
      }
    },
    (err) => {
      console.error(err);
      showToast(formatError(err), true);
    }
  );
  state.unsubscribes.push(unsubRoom);

  const unsubParticipants = onSnapshot(
    collection(db, "rooms", GAME_DOC_ID, "participants"),
    (snap) => {
      const nextMap = new Map();
      snap.docs.forEach((d) => {
        nextMap.set(d.id, Boolean(d.data().claimed));
      });
      state.claimedMap = nextMap;

      if (state.screen === "pick" || state.screen === "admin" || state.screen === "result") {
        renderCurrentScreen();
      }
    },
    (err) => {
      console.error(err);
    }
  );
  state.unsubscribes.push(unsubParticipants);
}

/* ---------------- Screen Router ---------------- */

function renderCurrentScreen() {
  if (state.screen === "spinning") return;

  if (state.screen === "admin") {
    renderAdminScreen();
    return;
  }

  if (PARTICIPANTS.length < 2) {
    renderEmptyRosterScreen();
    return;
  }

  if (state.screen === "welcome") {
    renderWelcomeScreen();
    return;
  }

  if (state.screen === "pick") {
    renderPickScreen();
    return;
  }

  if (state.screen === "confirm" && state.pendingPick) {
    renderConfirmScreen();
    return;
  }

  if (state.screen === "result") {
    renderResultScreen();
    return;
  }

  renderWelcomeScreen();
}

/* ---------------- Empty Roster Screen ---------------- */

function renderEmptyRosterScreen() {
  appEl.innerHTML = `
    <div class="welcome-card">
      <div class="garland" aria-hidden="true">
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
      </div>
      <div class="welcome-emoji">🎄</div>
      <h1>${escapeHtml(DEFAULT_TITLE)}</h1>
      <p class="welcome-subtitle">Список участников пока пуст — добавь имена и фото в проект, и праздник сразу начнётся!</p>
    </div>
  `;
}

/* ---------------- Welcome Screen + Countdown ---------------- */

let countdownTimer = null;

function stopCountdownTimer() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function formatNewYearCountdown() {
  const now = new Date();
  const nextYear = now.getFullYear() + 1;
  const target = new Date(nextYear, 0, 1, 0, 0, 0);
  const diff = Math.max(0, target.getTime() - now.getTime());

  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  return `⏳ До Нового ${nextYear} года: ${days} дн • ${String(hours).padStart(2, "0")}:${String(
    mins
  ).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function renderWelcomeScreen() {
  stopCountdownTimer();

  appEl.innerHTML = `
    <div class="welcome-card">
      <div class="garland" aria-hidden="true">
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
        <span class="bulb"></span>
      </div>
      <div class="welcome-emoji">🎅🎁</div>
      <h1>${escapeHtml(DEFAULT_TITLE)}</h1>
      <p class="welcome-subtitle">${escapeHtml(DEFAULT_GREETING)}</p>

      <div class="welcome-info-row">
        <span class="ny-countdown-pill" id="ny-countdown">${escapeHtml(formatNewYearCountdown())}</span>
        <span class="budget-pill">💰 Бюджет подарка: от 500 до 1 000 ₽</span>
      </div>

      <div class="welcome-cta-wrap">
        <button type="button" class="btn btn-festive btn-lg" id="enter-with-music-btn">
          ✨ Войти и включить музыку
        </button>
        <button type="button" class="link-btn" id="enter-silent-btn" style="font-size:0.92rem;color:rgba(255,255,255,0.88);text-shadow:0 1px 6px rgba(0,0,0,0.8)">
          Войти без звука
        </button>
      </div>
    </div>
  `;

  countdownTimer = setInterval(() => {
    const el = document.getElementById("ny-countdown");
    if (!el) {
      stopCountdownTimer();
      return;
    }
    el.textContent = formatNewYearCountdown();
  }, 1000);

  document.getElementById("enter-with-music-btn").addEventListener("click", () => {
    stopCountdownTimer();
    AudioEngine.startMusic();
    proceedFromWelcome(true);
  });

  document.getElementById("enter-silent-btn").addEventListener("click", () => {
    stopCountdownTimer();
    unlockPersonAudio();
    proceedFromWelcome(false);
  });
}

async function proceedFromWelcome(allowMusic = true) {
  if (!initDone) {
    appEl.innerHTML = `
      <div class="loading-state">
        <div class="spinner" aria-hidden="true"></div>
        <p>Подключаемся к игре...</p>
      </div>
    `;
    try {
      await (initPromise || ensureGameInitialized(false));
      initDone = true;
    } catch {
      try {
        await ensureGameInitialized(false);
        initDone = true;
      } catch (err) {
        console.error(err);
        appEl.innerHTML = `
          <div class="card">
            <h2>Не удалось подключиться к базе</h2>
            <p>${escapeHtml(formatError(err))}</p>
            <button type="button" class="btn btn-primary" id="retry-connect-btn">Попробовать снова</button>
          </div>
        `;
        document.getElementById("retry-connect-btn").addEventListener("click", () => {
          initPromise = null;
          proceedFromWelcome(allowMusic);
        });
        return;
      }
    }
  }

  const saved = getSavedClaim();
  const roster = getRosterList();

  if (saved && saved.gameVersion === state.room?.gameVersion) {
    const me = roster.find((p) => p.id === saved.participantId);
    if (me) {
      try {
        const meSnap = await withTimeout(
          getDoc(doc(db, "rooms", GAME_DOC_ID, "participants", me.id)),
          10000
        );
        if (meSnap.exists() && meSnap.data().claimed) {
          const assignSnap = await withTimeout(
            getDoc(doc(db, "rooms", GAME_DOC_ID, "assignments", me.id)),
            10000
          );
          if (assignSnap.exists()) {
            const data = assignSnap.data();
            const targetPerson = roster.find((p) => p.id === data.targetId);
            state.revealedTarget = {
              myName: me.name,
              targetId: data.targetId,
              targetName: data.targetName
            };
            state.hideTarget = false;
            state.currentFortune = "";
            state.screen = "result";
            renderCurrentScreen();
            if (allowMusic && targetPerson?.music) {
              playPersonMusic(targetPerson);
            }
            return;
          }
        } else {
          setSavedClaim(null);
        }
      } catch (err) {
        console.error(err);
      }
    } else {
      setSavedClaim(null);
    }
  } else if (saved && state.room?.gameVersion && saved.gameVersion !== state.room.gameVersion) {
    setSavedClaim(null);
  }

  state.screen = "pick";
  renderCurrentScreen();
}

/* ---------------- Pick Name + Photo Screen ---------------- */

function renderPickScreen() {
  stopCountdownTimer();
  const roster = getRosterList();
  const claimedCount = roster.filter((p) => p.claimed).length;
  const remainingCount = roster.length - claimedCount;

  const allCaughtBanner =
    remainingCount === 0
      ? `<div class="all-caught-banner">🎉 Все в сборе! В болоте никого не осталось — все ${roster.length} человек уже получили свои пары, пора готовить подарки!</div>`
      : "";

  if (remainingCount === 0 && !state.allCaughtCelebrated) {
    state.allCaughtCelebrated = true;
    launchConfetti();
  } else if (remainingCount > 0) {
    state.allCaughtCelebrated = false;
  }

  appEl.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Кто ты? Нажми на себя</h2>
          <p class="card-subtitle">Выбери свою карточку, чтобы сходить на рыбалку (уже сходили: ${claimedCount} из ${roster.length}).</p>
        </div>
        <span class="pill pill-green">${
          remainingCount === 0
            ? "🎉 Все пойманы: 8 из 8"
            : `🐸 В болоте осталось: ${remainingCount} из ${roster.length}`
        }</span>
      </div>

      ${allCaughtBanner}

      <div class="names-grid">
        ${roster
          .map(
            (p) => `
            <button type="button" class="name-tile" data-pick-id="${escapeHtml(p.id)}" ${
              p.claimed ? "disabled" : ""
            }>
              ${renderPhotoFrameHtml(p, "photo-card")}
              <div>
                <div class="name-tile-title">${escapeHtml(p.name)}</div>
                <div class="name-tile-sub">${p.claimed ? "✓ Уже вытянул(а)" : "Нажми, чтобы закинуть удочку"}</div>
              </div>
            </button>
          `
          )
          .join("")}
      </div>
    </div>
  `;

  appEl.querySelectorAll("[data-pick-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-pick-id");
      const person = roster.find((p) => p.id === id);
      if (!person || person.claimed) return;
      state.pendingPick = person;
      state.screen = "confirm";
      renderCurrentScreen();
    });
  });
}

/* ---------------- Confirm & Roulette Spin Screen ---------------- */

function renderConfirmScreen() {
  const person = state.pendingPick;
  if (!person) {
    state.screen = "pick";
    renderCurrentScreen();
    return;
  }

  appEl.innerHTML = `
    <div class="card roulette-card">
      <div style="display:flex;justify-content:center;margin-bottom:14px">
        ${renderPhotoFrameHtml(person, "photo-hero")}
      </div>
      <h2>Это ты — ${escapeHtml(person.name)}?</h2>
      <p class="card-subtitle" style="max-width:420px;margin:0 auto 22px">
        Сейчас закинем удочку в волшебное болото и посмотрим, кого ты вытянешь!
      </p>
      <div class="btn-row">
        <button type="button" class="btn btn-festive btn-lg" id="spin-btn">
          🎣 Да, это я — закинуть удочку!
        </button>
        <button type="button" class="btn btn-secondary" id="back-to-pick-btn">
          ← Назад
        </button>
      </div>
    </div>
  `;

  document.getElementById("back-to-pick-btn").addEventListener("click", () => {
    state.pendingPick = null;
    state.screen = "pick";
    renderCurrentScreen();
  });

  document.getElementById("spin-btn").addEventListener("click", () => {
    startSpinForPerson(person);
  });
}

async function startSpinForPerson(person) {
  unlockPersonAudio();
  const spinBtn = document.getElementById("spin-btn");
  if (spinBtn) {
    spinBtn.disabled = true;
    spinBtn.textContent = "Проверяем...";
  }

  try {
    let chosenTarget = null;
    let currentGameVersion = state.room?.gameVersion || "";

    await withTimeout(
      runTransaction(db, async (tx) => {
        const roomRef = doc(db, "rooms", GAME_DOC_ID);
        const roomSnap = await tx.get(roomRef);
        const partRefs = PARTICIPANTS.map((p) =>
          doc(db, "rooms", GAME_DOC_ID, "participants", p.id)
        );
        const assignRefs = PARTICIPANTS.map((p) =>
          doc(db, "rooms", GAME_DOC_ID, "assignments", p.id)
        );

        const partSnaps = await Promise.all(partRefs.map((ref) => tx.get(ref)));
        const assignSnaps = await Promise.all(assignRefs.map((ref) => tx.get(ref)));

        if (roomSnap.exists() && roomSnap.data().gameVersion) {
          currentGameVersion = roomSnap.data().gameVersion;
        }

        const myIdx = PARTICIPANTS.findIndex((p) => p.id === person.id);
        if (myIdx === -1) throw new Error("Участник не найден.");
        const mySnap = partSnaps[myIdx];
        if (!mySnap.exists()) throw new Error("Участник не найден в базе.");
        if (mySnap.data().claimed) {
          throw new Error("Это имя только что уже открыли! Выбери своё.");
        }

        const fixedMap = {};
        for (let i = 0; i < PARTICIPANTS.length; i++) {
          const pData = partSnaps[i].exists() ? partSnaps[i].data() : null;
          const aData = assignSnaps[i].exists() ? assignSnaps[i].data() : null;
          if (pData?.claimed && aData?.targetId) {
            fixedMap[PARTICIPANTS[i].id] = aData.targetId;
          }
        }

        chosenTarget = pickRandomValidTargetFor(person.id, fixedMap);

        tx.update(partRefs[myIdx], {
          claimed: true,
          claimedAt: serverTimestamp()
        });
        tx.set(assignRefs[myIdx], {
          targetId: chosenTarget.id,
          targetName: chosenTarget.name,
          gameVersion: currentGameVersion
        });
      }),
      12000
    );

    const roster = getRosterList();
    const targetPerson =
      roster.find((p) => p.id === chosenTarget.id) || {
        id: chosenTarget.id,
        name: chosenTarget.name,
        title: chosenTarget.title || "",
        boom: chosenTarget.boom || "",
        specialStyle: chosenTarget.specialStyle || "",
        photo: chosenTarget.photo || "",
        photoPos: chosenTarget.photoPos || "center 25%",
        music: chosenTarget.music || ""
      };

    setSavedClaim({
      participantId: person.id,
      participantName: person.name,
      gameVersion: currentGameVersion
    });

    state.screen = "spinning";
    await runSwampFishingAnimation(person.name, targetPerson, () => {
      if (targetPerson.boom) {
        triggerRoyalBoom(targetPerson);
      } else if (!targetPerson.music) {
        AudioEngine.playRevealFanfare();
      }
      if (targetPerson.music) {
        playPersonMusic(targetPerson);
      }
      launchConfetti();
    });

    state.revealedTarget = {
      myName: person.name,
      targetId: targetPerson.id,
      targetName: targetPerson.name
    };
    state.hideTarget = false;
    state.currentFortune = "";
    state.pendingPick = null;
    state.screen = "result";
    renderResultScreen(true);
  } catch (err) {
    console.error(err);
    showToast(formatError(err), true);
    state.pendingPick = null;
    state.screen = "pick";
    renderCurrentScreen();
  }
}

function runSwampFishingAnimation(myName, finalTarget, onCatchReveal) {
  const roster = getRosterList();
  const pool = roster.filter((p) => p.name !== myName);
  const candidates = pool.length ? pool : [finalTarget];

  const reedsSvg = `
    <svg viewBox="0 0 80 120" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M18 120 C16 80, 12 48, 8 18" stroke="#1e5c40" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="8" cy="22" rx="4.5" ry="12" fill="#4f3524"/>
      <path d="M36 120 C38 82, 42 52, 48 10" stroke="#26734e" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="48" cy="18" rx="4.5" ry="13" fill="#5b3d29"/>
      <path d="M58 120 C56 88, 62 66, 68 38" stroke="#1b5339" stroke-width="3" stroke-linecap="round"/>
    </svg>
  `;

  const rodSvg = `
    <svg viewBox="0 0 320 220" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M312 186 Q 220 96, 160 44" stroke="#6b4423" stroke-width="7" stroke-linecap="round"/>
      <path d="M312 186 Q 270 144, 248 122" stroke="#2c1d12" stroke-width="11" stroke-linecap="round"/>
      <circle cx="242" cy="116" r="6" fill="#d9a13b"/>
    </svg>
  `;

  appEl.innerHTML = `
    <div class="card swamp-card">
      <h2 style="margin-bottom:4px">🎣 Рыбалка на болоте</h2>
      <p class="card-subtitle">${escapeHtml(myName)}, тянем твоего счастливчика!</p>

      <div class="swamp-stage is-casting" id="swamp-stage">
        <div class="swamp-moon"></div>
        <span class="swamp-firefly" style="top:42px;left:28%;animation-delay:0s"></span>
        <span class="swamp-firefly" style="top:72px;left:64%;animation-delay:0.9s"></span>
        <span class="swamp-firefly" style="top:34px;left:76%;animation-delay:1.6s"></span>
        <span class="swamp-firefly" style="top:96px;left:18%;animation-delay:2.1s"></span>

        <div class="swamp-reeds-left">${reedsSvg}</div>
        <div class="swamp-reeds-right">${reedsSvg}</div>

        <div class="swamp-rod-wrap">${rodSvg}</div>
        <div class="swamp-line"></div>
        <div class="swamp-bobber"></div>

        <div class="swamp-mist"></div>

        <div class="swamp-water">
          <div class="swamp-ripple"></div>
          <span class="swamp-bubble" style="left:45%;animation-delay:0s"></span>
          <span class="swamp-bubble" style="left:52%;animation-delay:0.3s"></span>
          <span class="swamp-bubble" style="left:48%;animation-delay:0.6s"></span>
          <div class="swamp-lily left"></div>
          <div class="swamp-lily right"></div>
          <div class="swamp-lily-frog" aria-hidden="true">🐸</div>
        </div>

        <div class="swamp-splash-droplets" aria-hidden="true">
          <span class="splash-drop"></span>
          <span class="splash-drop"></span>
          <span class="splash-drop"></span>
          <span class="splash-drop"></span>
          <span class="splash-drop"></span>
        </div>

        <div class="swamp-water-glimpse" id="swamp-glimpse">
          <div id="swamp-glimpse-photo">${renderPhotoFrameHtml(candidates[0], "photo-sm")}</div>
          <div class="swamp-glimpse-name" id="swamp-glimpse-name">Кто же там?..</div>
        </div>

        <div class="swamp-catch-card" id="swamp-catch-card">
          ${renderPhotoFrameHtml(finalTarget, "photo-hero")}
          <div class="swamp-catch-name">${escapeHtml(finalTarget.name)}</div>
          ${
            finalTarget.title
              ? `<div class="swamp-catch-title">${escapeHtml(finalTarget.title)}</div>`
              : ""
          }
        </div>
      </div>

      <div class="swamp-status-text" id="swamp-status-text">Закидываем удочку в болото...</div>
    </div>
  `;

  const stageEl = document.getElementById("swamp-stage");
  const statusEl = document.getElementById("swamp-status-text");
  const glimpsePhotoEl = document.getElementById("swamp-glimpse-photo");
  const glimpseNameEl = document.getElementById("swamp-glimpse-name");

  return new Promise((resolve) => {
    AudioEngine.playSplash();
    setTimeout(() => AudioEngine.playFrogRibbit(), 180);

    // Start biting phase
    setTimeout(() => {
      stageEl.classList.remove("is-casting");
      stageEl.classList.add("is-biting");
      statusEl.textContent = "Буль-буль... что-то тяжёлое!";

      const biteDelays = [85, 90, 100, 110, 125, 145, 170, 195, 225, 260];
      let step = 0;

      function cycleGlimpse() {
        if (step < biteDelays.length) {
          if (step === 3) {
            statusEl.textContent = "Кажется, это точно не карась... 👀";
          } else if (step === 7) {
            statusEl.textContent = "ДЕРЖИМ! НЕ УПУСТИМ! ТАЩИИИИМ!! 💪";
            stageEl.classList.add("is-heavy-bite");
          }

          const picked = candidates[Math.floor(Math.random() * candidates.length)];
          glimpsePhotoEl.innerHTML = renderPhotoFrameHtml(picked, "photo-sm");
          glimpseNameEl.textContent = picked.name;
          if (step % 2 === 0) AudioEngine.playLineTension();
          else AudioEngine.playTick();
          setTimeout(cycleGlimpse, biteDelays[step++]);
        } else {
          // Pull up the caught person!
          stageEl.classList.remove("is-biting", "is-heavy-bite");
          stageEl.classList.add("is-pulling", "is-caught");
          statusEl.textContent = `🎉 ВЫТАЩИЛИ! ${finalTarget.name}!`;
          AudioEngine.playSplash();
          if (typeof onCatchReveal === "function") onCatchReveal();
          setTimeout(resolve, finalTarget.boom ? 1950 : 1450);
        }
      }

      cycleGlimpse();
    }, 680);
  });
}

/* ---------------- PNG Card Generator & Final Result Screen ---------------- */

function parsePhotoFocusY(photoPos) {
  const str = String(photoPos || "center 25%");
  const match = str.match(/(\d+(?:\.\d+)?)%/);
  if (match) return Math.max(0, Math.min(1, parseFloat(match[1]) / 100));
  if (str.includes("center center")) return 0.5;
  return 0.25;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function downloadResultCardPng(giverName, targetPerson, fortuneText = "") {
  const W = 900;
  const H = 1140;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, "#0b241d");
  grad.addColorStop(0.55, "#154638");
  grad.addColorStop(1, "#081a14");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Outer gold frame
  ctx.strokeStyle = "#e0a32e";
  ctx.lineWidth = 6;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.strokeStyle = "rgba(255, 230, 158, 0.28)";
  ctx.lineWidth = 2;
  ctx.strokeRect(42, 42, W - 84, H - 84);

  // Subtle decorative snow dots
  ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
  for (let i = 0; i < 40; i++) {
    const x = 60 + ((i * 197) % (W - 120));
    const y = 60 + ((i * 263) % (H - 120));
    ctx.beginPath();
    ctx.arc(x, y, 2 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }

  // Header
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffe69e";
  ctx.font = "700 32px Inter, Arial, sans-serif";
  ctx.fillText("🎅 ТАЙНЫЙ САНТА • КРАСОТКИ", W / 2, 118);

  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.font = "600 24px Inter, Arial, sans-serif";
  ctx.fillText(`Для: ${giverName}  •  Ты даришь подарок:`, W / 2, 174);

  // Portrait circle
  const cx = W / 2;
  const cy = 375;
  const r = 152;

  await new Promise((resolve) => {
    if (!targetPerson.photo) {
      resolve();
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const side = Math.min(iw, ih);
      const sx = (iw - side) / 2;
      const focusY = parsePhotoFocusY(targetPerson.photoPos);
      const sy = ih > iw ? Math.max(0, Math.min(ih - side, (ih - side) * focusY)) : (ih - side) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(img, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();
      resolve();
    };
    img.onerror = () => resolve();
    img.src = targetPerson.photo;
  });

  // Gold ring around portrait
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
  ctx.strokeStyle = "#e0a32e";
  ctx.lineWidth = 8;
  ctx.stroke();

  // Target Name (auto-fit inside frame)
  ctx.fillStyle = "#ffe39b";
  let nameFontSize = 46;
  ctx.font = `800 ${nameFontSize}px Unbounded, Inter, Arial, sans-serif`;
  while (nameFontSize > 26 && ctx.measureText(targetPerson.name).width > W - 130) {
    nameFontSize -= 2;
    ctx.font = `800 ${nameFontSize}px Unbounded, Inter, Arial, sans-serif`;
  }
  ctx.fillText(targetPerson.name, W / 2, 610);

  // Swamp Title
  if (targetPerson.title) {
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 28px Inter, Arial, sans-serif";
    ctx.fillText(targetPerson.title, W / 2, 672);
  }

  // Budget
  ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
  ctx.font = "600 24px Inter, Arial, sans-serif";
  ctx.fillText("💰 Бюджет подарка: от 500 до 1 000 ₽", W / 2, 742);

  // Optional fortune on card
  if (fortuneText) {
    ctx.fillStyle = "rgba(255, 230, 158, 0.92)";
    ctx.font = "500 23px Inter, Arial, sans-serif";
    const lines = wrapCanvasText(ctx, fortuneText, W - 160);
    lines.slice(0, 4).forEach((ln, idx) => {
      ctx.fillText(ln, W / 2, 835 + idx * 34);
    });
  }

  // Footer
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.font = "500 20px Inter, Arial, sans-serif";
  ctx.fillText("Секретная памятка • Никому не показывай!", W / 2, H - 78);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Не удалось сформировать картинку"));
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tayny-santa-${targetPerson.id || "card"}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      resolve();
    }, "image/png");
  });
}

function renderResultScreen(justRevealed = false) {
  const data = state.revealedTarget;
  if (!data) {
    state.screen = "pick";
    renderCurrentScreen();
    return;
  }

  const roster = getRosterList();
  const targetPerson =
    roster.find((p) => p.id === data.targetId) || {
      id: data.targetId,
      name: data.targetName,
      title: "",
      boom: "",
      specialStyle: "",
      photo: "",
      music: ""
    };

  const theme = BOOM_THEMES[targetPerson.boom];
  const badgeClass = theme
    ? `result-title-badge ${theme.badgeClass}`
    : targetPerson.specialStyle === "medic"
    ? "result-title-badge is-medic"
    : "result-title-badge";
  const windowThemeClass = targetPerson.boom ? `is-theme-${targetPerson.boom}` : "";

  appEl.innerHTML = `
    <div class="card roulette-card">
      <div class="pill pill-red" style="margin-bottom:10px">${
        data.isPreview
          ? "👁️ Предпросмотр карточки (без сохранения в игру)"
          : `🎅 Для: ${escapeHtml(data.myName)}`
      }</div>
      <h2>${data.isPreview ? "Выпала карточка:" : "Ты даришь подарок:"}</h2>

      <div class="roulette-window ${windowThemeClass}">
        ${
          state.hideTarget
            ? `<div class="roulette-name hidden-mask">🙈 Фото и имя скрыты</div>`
            : `
              ${renderPhotoFrameHtml(targetPerson, "photo-hero", justRevealed ? "pop" : "")}
              <div class="roulette-name ${justRevealed ? "pop" : ""}">${escapeHtml(
                targetPerson.name
              )}</div>
              ${
                targetPerson.title
                  ? `<div class="${badgeClass}">${escapeHtml(targetPerson.title)}</div>`
                  : ""
              }
              <div class="result-budget-note">💰 Бюджет подарка: от 500 до 1 000 ₽</div>
              ${
                targetPerson.music
                  ? `<div class="pill pill-music">🎵 Играет персональный трек</div>`
                  : ""
              }
            `
        }
      </div>

      <div class="fortune-box" id="fortune-box">
        ${
          state.currentFortune
            ? `<div>${escapeHtml(state.currentFortune)}</div>`
            : `<button type="button" class="link-btn" id="reveal-fortune-btn">✨ Открыть новогоднее пожелание на 2027 год</button>`
        }
      </div>

      <p class="card-subtitle" style="max-width:420px;margin:0 auto 20px">
        ${
          data.isPreview
            ? "Это тестовый показ только для тебя — ничьи пары и отметки в игре не изменились."
            : "Никому не говори! Результат уже сохранён в твоём браузере."
        }
      </p>

      <div class="btn-row">
        ${
          data.isPreview
            ? `<button type="button" class="btn btn-primary" id="preview-back-admin-btn">← Назад в админку</button>`
            : ""
        }
        ${
          !state.hideTarget
            ? `<button type="button" class="btn btn-primary" id="download-card-btn">📥 Сохранить открытку</button>`
            : ""
        }
        <button type="button" class="btn btn-secondary" id="toggle-hide-target-btn">
          ${state.hideTarget ? "👁️ Показать" : "🙈 Скрыть с экрана"}
        </button>
        ${
          targetPerson.music
            ? `<button type="button" class="btn btn-soft" id="replay-track-btn">🎵 Включить трек заново</button>`
            : ""
        }
      </div>
    </div>
  `;

  const fortuneBtn = document.getElementById("reveal-fortune-btn");
  if (fortuneBtn) {
    fortuneBtn.addEventListener("click", () => {
      const pick = FORTUNES_2027[Math.floor(Math.random() * FORTUNES_2027.length)];
      state.currentFortune = pick;
      AudioEngine.playTick();
      const box = document.getElementById("fortune-box");
      if (box) box.innerHTML = `<div>${escapeHtml(pick)}</div>`;
    });
  }

  const downloadBtn = document.getElementById("download-card-btn");
  if (downloadBtn) {
    downloadBtn.addEventListener("click", async () => {
      downloadBtn.disabled = true;
      downloadBtn.textContent = "Готовим открытку...";
      try {
        await downloadResultCardPng(data.myName, targetPerson, state.currentFortune);
        showToast("Открытка сохранена! Проверь загрузки 📸");
      } catch (err) {
        console.error(err);
        showToast("Не удалось сохранить картинку", true);
      } finally {
        downloadBtn.disabled = false;
        downloadBtn.textContent = "📥 Сохранить открытку";
      }
    });
  }

  const backAdminBtn = document.getElementById("preview-back-admin-btn");
  if (backAdminBtn) {
    backAdminBtn.addEventListener("click", () => {
      stopPersonMusic();
      AudioEngine.stopMusic();
      state.musicPlaying = false;
      updateMusicButton();
      state.revealedTarget = null;
      state.screen = "admin";
      renderCurrentScreen();
    });
  }

  document.getElementById("toggle-hide-target-btn").addEventListener("click", () => {
    state.hideTarget = !state.hideTarget;
    renderResultScreen(false);
  });

  const replayBtn = document.getElementById("replay-track-btn");
  if (replayBtn) {
    replayBtn.addEventListener("click", () => {
      playPersonMusic(targetPerson);
    });
  }
}

/* ---------------- Lightweight Admin Screen (Only Status & Reset) ---------------- */

openAdminBtn.addEventListener("click", () => {
  if (state.screen === "admin") {
    state.adminAuthorized = false;
    state.screen = "welcome";
  } else {
    state.adminAuthorized = false;
    state.screen = "admin";
  }
  renderCurrentScreen();
});

function renderAdminScreen() {
  if (!state.adminAuthorized) {
    appEl.innerHTML = `
      <div class="card" style="max-width:420px;margin:0 auto">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔐 Вход админа</h2>
            <p class="card-subtitle">Введи секретное слово организатора.</p>
          </div>
        </div>
        <form id="admin-login-form">
          <div class="form-group">
            <input type="password" id="admin-pass-input" required placeholder="Секретное слово..." />
          </div>
          <div class="btn-row" style="justify-content:flex-start">
            <button type="submit" class="btn btn-primary">Войти</button>
            <button type="button" class="btn btn-secondary" id="admin-back-btn">Назад</button>
          </div>
        </form>
      </div>
    `;

    document.getElementById("admin-back-btn").addEventListener("click", () => {
      state.adminAuthorized = false;
      state.screen = "welcome";
      renderCurrentScreen();
    });

    document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const secret = document.getElementById("admin-pass-input").value.trim();
      if (!secret) return;
      const hash = await sha256Hex(`admin:${secret}`);
      const expected = state.room?.adminHash || (await sha256Hex(`admin:${DEFAULT_ADMIN_SECRET}`));
      if (hash === expected) {
        state.adminAuthorized = true;
        renderAdminScreen();
      } else {
        showToast("Неверное секретное слово", true);
      }
    });
    return;
  }

  const roster = getRosterList();

  appEl.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">⚙️ Админка (${roster.filter((p) => p.claimed).length}/${roster.length})</h2>
          <p class="card-subtitle">Сбрось отдельное нажатие или перемешай всех заново.</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="admin-to-game-btn">← К игре</button>
      </div>

      <div class="stack" style="gap:10px;margin-bottom:18px">
        ${roster
          .map(
            (p) => `
          <div class="admin-person-row">
            <div class="admin-person-left">
              ${renderPhotoFrameHtml(p, "photo-sm")}
              <div>
                <strong>${escapeHtml(p.name)}</strong>
                <div class="name-tile-sub">${p.claimed ? "✓ Уже открыл(а)" : "⏳ Ждёт"}</div>
              </div>
            </div>
            <div class="btn-row" style="gap:8px">
              <button type="button" class="btn btn-soft btn-sm" data-preview-id="${escapeHtml(
                p.id
              )}">🎬 Проверить</button>
              ${
                p.claimed
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-unclaim-id="${escapeHtml(
                      p.id
                    )}">↺ Сбросить</button>`
                  : ""
              }
            </div>
          </div>
        `
          )
          .join("")}
      </div>

      <button type="button" class="btn btn-festive btn-block" id="adm-reshuffle-btn" ${
        roster.length < 2 ? "disabled" : ""
      }>
        🎲 Перемешать всех заново
      </button>
    </div>
  `;

  document.getElementById("admin-to-game-btn").addEventListener("click", () => {
    state.adminAuthorized = false;
    state.screen = "welcome";
    renderCurrentScreen();
  });

  appEl.querySelectorAll("[data-preview-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-preview-id");
      const person = roster.find((x) => x.id === id);
      if (!person) return;

      stopPersonMusic();
      AudioEngine.stopMusic();
      unlockPersonAudio();

      state.screen = "spinning";
      await runSwampFishingAnimation("Админ-просмотр", person, () => {
        if (person.boom) {
          triggerRoyalBoom(person);
        } else if (!person.music) {
          AudioEngine.playRevealFanfare();
        }
        if (person.music) {
          playPersonMusic(person);
        }
        launchConfetti();
      });

      state.revealedTarget = {
        myName: "Админ-просмотр",
        targetId: person.id,
        targetName: person.name,
        isPreview: true
      };
      state.hideTarget = false;
      state.currentFortune = "";
      state.screen = "result";
      renderResultScreen(true);
    });
  });

  appEl.querySelectorAll("[data-unclaim-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-unclaim-id");
      const p = roster.find((x) => x.id === id);
      if (!p) return;

      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.textContent = "Точно сбросить?";
        setTimeout(() => {
          if (btn.isConnected) {
            btn.dataset.armed = "0";
            btn.textContent = "↺ Сбросить";
          }
        }, 3500);
        return;
      }

      btn.disabled = true;
      btn.textContent = "Сбрасываем...";
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, "rooms", GAME_DOC_ID, "participants", id), {
          claimed: false,
          claimedAt: null
        });
        batch.set(doc(db, "rooms", GAME_DOC_ID, "assignments", id), {
          targetId: null,
          targetName: null,
          gameVersion: state.room?.gameVersion || ""
        });
        await withTimeout(batch.commit(), 12000);
        if (getSavedClaim()?.participantId === id) {
          setSavedClaim(null);
        }
        showToast(`Отметка для ${p.name} сброшена — при новом броске выпадет случайный человек.`);
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
        btn.disabled = false;
        btn.textContent = "↺ Сбросить";
      }
    });
  });

  document.getElementById("adm-reshuffle-btn").addEventListener("click", async () => {
    const btn = document.getElementById("adm-reshuffle-btn");
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "⚠️ Нажми ещё раз, чтобы сбросить все пары!";
      setTimeout(() => {
        if (btn.isConnected && !btn.disabled) {
          btn.dataset.armed = "0";
          btn.textContent = "🎲 Перемешать всех заново";
        }
      }, 4000);
      return;
    }

    btn.disabled = true;
    btn.textContent = "Сбрасываем и перемешиваем...";
    try {
      await ensureGameInitialized(true);
      setSavedClaim(null);
      showToast("Все 8 участников сброшены и готовы к случайному розыгрышу!");
    } catch (err) {
      console.error(err);
      showToast(formatError(err), true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.dataset.armed = "0";
        btn.textContent = "🎲 Перемешать всех заново";
      }
    }
  });
}

/* ---------------- Boot ---------------- */

initSnow();
initTopGarland();
initFrogEasterEgg();
updateMusicButton();
initApp();
