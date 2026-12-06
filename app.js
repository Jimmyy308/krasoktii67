import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  orderBy,
  onSnapshot,
  runTransaction,
  updateDoc,
  serverTimestamp,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

const GAME_DOC_ID = "main";
const CLAIM_STORAGE_KEY = "santa_single_claim_v2";
const ADMIN_STORAGE_KEY = "santa_single_admin_v2";
const SNOW_STORAGE_KEY = "santa_snow_v2";

const appEl = document.getElementById("app");
const brandTitleEl = document.getElementById("brand-title");
const musicToggleBtn = document.getElementById("music-toggle-btn");
const snowToggleBtn = document.getElementById("snow-toggle-btn");
const openAdminBtn = document.getElementById("open-admin-btn");
const snowLayerEl = document.getElementById("snow-layer");
const confettiLayerEl = document.getElementById("confetti-layer");
const toastContainerEl = document.getElementById("toast-container");

const state = {
  screen: "welcome", // "welcome" | "pick" | "confirm" | "spinning" | "result" | "admin"
  room: null,
  participants: [],
  pendingPick: null,
  revealedTarget: null,
  hideTarget: false,
  adminAuthorized: false,
  musicPlaying: false,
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
  setTimeout(() => toast.remove(), 3500);
}

function formatError(err) {
  const code = err?.code || "";
  if (code === "permission-denied") {
    return "Нет доступа к базе Firestore. Проверь, что в Firebase Console → Firestore → Rules нажата кнопка Publish.";
  }
  if (code === "unavailable" || code === "failed-precondition") {
    return "Нет связи с базой Firestore. Проверь интернет и настройки базы.";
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

function baseUrl() {
  const u = new URL(window.location.href);
  u.search = "";
  u.hash = "";
  return u.toString();
}

async function copyText(text, msg = "Ссылка скопирована!") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(msg);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.style.position = "fixed";
    tmp.style.opacity = "0";
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
    showToast(msg);
  }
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

function getSavedAdminSecret() {
  try {
    return localStorage.getItem(ADMIN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setSavedAdminSecret(secret) {
  try {
    if (!secret) localStorage.removeItem(ADMIN_STORAGE_KEY);
    else localStorage.setItem(ADMIN_STORAGE_KEY, secret);
  } catch {
    // ignore
  }
}

/* ---------------- Holiday Music & Sound FX (Web Audio API) ---------------- */

const AudioEngine = (() => {
  let ctx = null;
  let loopTimer = null;
  let noteIndex = 0;

  // Notes in Hz
  const N = {
    C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
    C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0
  };

  // Gentle festive music-box melody: Jingle Bells + We Wish You a Merry Christmas
  const MELODY = [
    // Jingle Bells chorus
    [N.E5, 1], [N.E5, 1], [N.E5, 2],
    [N.E5, 1], [N.E5, 1], [N.E5, 2],
    [N.E5, 1], [N.G5, 1], [N.C5, 1.5], [N.D5, 0.5], [N.E5, 4],
    [N.F5, 1], [N.F5, 1], [N.F5, 1.5], [N.F5, 0.5],
    [N.F5, 1], [N.E5, 1], [N.E5, 1], [N.E5, 0.5], [N.E5, 0.5],
    [N.E5, 1], [N.D5, 1], [N.D5, 1], [N.E5, 1], [N.D5, 2], [N.G5, 2],

    [N.E5, 1], [N.E5, 1], [N.E5, 2],
    [N.E5, 1], [N.E5, 1], [N.E5, 2],
    [N.E5, 1], [N.G5, 1], [N.C5, 1.5], [N.D5, 0.5], [N.E5, 4],
    [N.F5, 1], [N.F5, 1], [N.F5, 1.5], [N.F5, 0.5],
    [N.F5, 1], [N.E5, 1], [N.E5, 1], [N.E5, 0.5], [N.E5, 0.5],
    [N.G5, 1], [N.G5, 1], [N.F5, 1], [N.D5, 1], [N.C5, 4],

    // We Wish You a Merry Christmas
    [N.G4, 1], [N.C5, 1], [N.C5, 0.5], [N.D5, 0.5], [N.C5, 0.5], [N.B4, 0.5],
    [N.A4, 1], [N.A4, 1], [N.A4, 1],
    [N.D5, 1], [N.D5, 0.5], [N.E5, 0.5], [N.D5, 0.5], [N.C5, 0.5],
    [N.B4, 1], [N.G4, 1], [N.G4, 1],
    [N.E5, 1], [N.E5, 0.5], [N.F5, 0.5], [N.E5, 0.5], [N.D5, 0.5],
    [N.C5, 1], [N.A4, 1], [N.G4, 0.5], [N.G4, 0.5],
    [N.A4, 1], [N.D5, 1], [N.B4, 1], [N.C5, 3]
  ];

  const BEAT_MS = 320;

  function ensureContext() {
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

  function playBellNote(freq, durationSec, volume = 0.09) {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime;

    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    const gain = c.createGain();

    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, now);

    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 2, now);

    const osc2Gain = c.createGain();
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

  function scheduleNext() {
    if (!state.musicPlaying) return;
    const [freq, beats] = MELODY[noteIndex % MELODY.length];
    noteIndex = (noteIndex + 1) % MELODY.length;

    playBellNote(freq, (beats * BEAT_MS) / 1000, 0.085);
    // Soft bass sparkle on downbeats
    if (noteIndex % 4 === 1) {
      playBellNote(freq / 2, 0.9, 0.035);
    }

    loopTimer = setTimeout(scheduleNext, beats * BEAT_MS);
  }

  function startMusic() {
    ensureContext();
    if (state.musicPlaying) return;
    state.musicPlaying = true;
    updateMusicButton();
    scheduleNext();
  }

  function stopMusic() {
    state.musicPlaying = false;
    if (loopTimer) {
      clearTimeout(loopTimer);
      loopTimer = null;
    }
    updateMusicButton();
  }

  function toggleMusic() {
    if (state.musicPlaying) stopMusic();
    else startMusic();
  }

  function playTick() {
    const c = ensureContext();
    if (!c) return;
    playBellNote(880 + Math.random() * 140, 0.08, 0.05);
  }

  function playRevealFanfare() {
    const c = ensureContext();
    if (!c) return;
    [N.C5, N.E5, N.G5, N.C5 * 2].forEach((freq, idx) => {
      setTimeout(() => playBellNote(freq, 0.75, 0.11), idx * 95);
    });
  }

  return { startMusic, stopMusic, toggleMusic, playTick, playRevealFanfare };
})();

function updateMusicButton() {
  musicToggleBtn.textContent = state.musicPlaying ? "🔊 Музыка: вкл" : "🔇 Музыка: выкл";
}

musicToggleBtn.addEventListener("click", () => {
  AudioEngine.toggleMusic();
});

/* ---------------- Snow & Confetti ---------------- */

function initSnow() {
  const enabled = localStorage.getItem(SNOW_STORAGE_KEY) !== "off";
  applySnow(enabled);

  snowToggleBtn.addEventListener("click", () => {
    const next = snowLayerEl.classList.contains("hidden");
    localStorage.setItem(SNOW_STORAGE_KEY, next ? "on" : "off");
    applySnow(next);
  });
}

function applySnow(enabled) {
  snowLayerEl.classList.toggle("hidden", !enabled);
  snowToggleBtn.textContent = enabled ? "❄️ Снег: вкл" : "❄️ Снег: выкл";
  if (enabled && snowLayerEl.childElementCount === 0) {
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

/* ---------------- Secret Santa Draw Solver ---------------- */

function shuffleArray(arr) {
  const copy = arr.slice();
  const rand = new Uint32Array(copy.length);
  crypto.getRandomValues(rand);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rand[i] % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function computeBijectionPairs(participants, exclusions = [], noMutual = true) {
  const n = participants.length;
  if (n < 2) {
    throw new Error("Нужно минимум 2 участника (а для тайны лучше от 3).");
  }

  const indexByName = new Map(
    participants.map((p, idx) => [p.name.trim().toLowerCase(), idx])
  );
  const forbidden = Array.from({ length: n }, (_, i) => new Set([i]));

  for (const ex of exclusions) {
    const iA = indexByName.get((ex.aName || "").trim().toLowerCase());
    const iB = indexByName.get((ex.bName || "").trim().toLowerCase());
    if (iA !== undefined && iB !== undefined && iA !== iB) {
      forbidden[iA].add(iB);
      forbidden[iB].add(iA);
    }
  }

  const allowed = Array.from({ length: n }, (_, i) => {
    const list = [];
    for (let j = 0; j < n; j++) {
      if (!forbidden[i].has(j)) list.push(j);
    }
    return list;
  });

  const enforceNoMutual = Boolean(noMutual && n >= 3);
  const order = shuffleArray(Array.from({ length: n }, (_, i) => i)).sort(
    (a, b) => allowed[a].length - allowed[b].length
  );

  const used = new Array(n).fill(false);
  const assignment = new Array(n).fill(-1);

  function backtrack(step) {
    if (step === n) return true;
    const giverIdx = order[step];
    const candidates = shuffleArray(allowed[giverIdx].filter((r) => !used[r]));

    for (const recipientIdx of candidates) {
      if (enforceNoMutual && assignment[recipientIdx] === giverIdx) {
        continue;
      }
      assignment[giverIdx] = recipientIdx;
      used[recipientIdx] = true;
      if (backtrack(step + 1)) return true;
      used[recipientIdx] = false;
      assignment[giverIdx] = -1;
    }
    return false;
  }

  if (!backtrack(0)) {
    throw new Error(
      enforceNoMutual
        ? "С такими исключениями и запретом взаимных пар не получилось всех распределить. Убери одно исключение или сними галочку «Запретить взаимные пары»."
        : "С такими исключениями невозможно распределить участников. Убери одно из ограничений."
    );
  }

  return assignment.map((recipientIdx, giverIdx) => ({
    giver: participants[giverIdx],
    recipient: participants[recipientIdx]
  }));
}

/* ---------------- Data Subscriptions ---------------- */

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

function isEditingAdminForm() {
  const active = document.activeElement;
  return Boolean(active && active.closest && active.closest("#admin-setup-form"));
}

async function initApp() {
  cleanupListeners();

  document.getElementById("brand-home").addEventListener("click", (e) => {
    e.preventDefault();
    state.screen = "welcome";
    renderCurrentScreen();
  });

  const params = new URLSearchParams(window.location.search);
  const urlAdmin = params.get("admin");
  if (urlAdmin) {
    setSavedAdminSecret(urlAdmin);
  }

  const unsubRoom = onSnapshot(
    doc(db, "rooms", GAME_DOC_ID),
    async (snap) => {
      state.room = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      brandTitleEl.textContent = state.room?.title || "Тайный Санта";

      if (state.room?.adminHash) {
        const savedSecret = getSavedAdminSecret();
        if (savedSecret) {
          const h = await sha256Hex(`admin:${savedSecret}`);
          state.adminAuthorized = h === state.room.adminHash;
        }
      }

      if (urlAdmin && state.screen === "welcome") {
        state.screen = "admin";
      }

      if (state.screen === "admin" && isEditingAdminForm()) {
        return;
      }

      renderCurrentScreen();
    },
    (err) => {
      console.error(err);
      appEl.innerHTML = `
        <div class="card">
          <h2>Не удалось загрузить игру</h2>
          <p>${escapeHtml(formatError(err))}</p>
          <button type="button" class="btn btn-primary" onclick="location.reload()">Попробовать снова</button>
        </div>
      `;
    }
  );
  state.unsubscribes.push(unsubRoom);

  const pQuery = query(
    collection(db, "rooms", GAME_DOC_ID, "participants"),
    orderBy("order", "asc")
  );
  const unsubParticipants = onSnapshot(
    pQuery,
    (snap) => {
      state.participants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.screen === "pick" || (state.screen === "admin" && !isEditingAdminForm())) {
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
  if (state.screen === "spinning") return; // do not interrupt roulette animation

  if (state.screen === "admin") {
    renderAdminScreen();
    return;
  }

  if (!state.room || state.participants.length === 0) {
    renderNotConfiguredScreen();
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

/* ---------------- Not Configured Screen ---------------- */

function renderNotConfiguredScreen() {
  appEl.innerHTML = `
    <div class="welcome-card">
      <div class="garland" aria-hidden="true">
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
      </div>
      <div class="welcome-emoji">🎄</div>
      <h1>Тайный Санта</h1>
      <p class="welcome-subtitle">Игра ещё не запущена. Если ты организатор — добавь имена участников и запусти рандомайзер за 1 минуту!</p>
      <div class="welcome-cta-wrap">
        <button type="button" class="btn btn-festive btn-lg" id="setup-now-btn">
          ⚙️ Настроить список участников
        </button>
      </div>
    </div>
  `;

  document.getElementById("setup-now-btn").addEventListener("click", () => {
    state.screen = "admin";
    renderCurrentScreen();
  });
}

/* ---------------- Welcome Screen ---------------- */

function renderWelcomeScreen() {
  const title = state.room?.title || "Тайный Санта";
  const greeting =
    state.room?.greeting ||
    "Волшебство уже рядом! Заходи, нажми на своё имя и узнай, кому будешь дарить подарок.";

  appEl.innerHTML = `
    <div class="welcome-card">
      <div class="garland" aria-hidden="true">
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
        <span class="bulb"></span><span class="bulb"></span><span class="bulb"></span>
        <span class="bulb"></span>
      </div>
      <div class="welcome-emoji">🎅🎁</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="welcome-subtitle">${escapeHtml(greeting)}</p>

      <div class="welcome-cta-wrap">
        <button type="button" class="btn btn-festive btn-lg" id="enter-with-music-btn">
          ✨ Войти и включить музыку
        </button>
        <button type="button" class="link-btn" id="enter-silent-btn" style="font-size:0.9rem;color:var(--text-muted)">
          Войти без звука
        </button>
      </div>
    </div>
  `;

  document.getElementById("enter-with-music-btn").addEventListener("click", () => {
    AudioEngine.startMusic();
    proceedFromWelcome();
  });

  document.getElementById("enter-silent-btn").addEventListener("click", () => {
    proceedFromWelcome();
  });
}

async function proceedFromWelcome() {
  const saved = getSavedClaim();
  if (saved && saved.gameVersion === state.room?.gameVersion) {
    const me = state.participants.find((p) => p.id === saved.participantId);
    if (me && me.claimed) {
      try {
        const assignSnap = await getDoc(
          doc(db, "rooms", GAME_DOC_ID, "assignments", me.id)
        );
        if (assignSnap.exists()) {
          state.revealedTarget = {
            myName: me.name,
            targetName: assignSnap.data().targetName
          };
          state.hideTarget = false;
          state.screen = "result";
          renderCurrentScreen();
          return;
        }
      } catch (err) {
        console.error(err);
      }
    } else if (me && !me.claimed) {
      // Admin reset this person's claim -> clear localStorage so they can pick again
      setSavedClaim(null);
    }
  } else if (saved && state.room?.gameVersion && saved.gameVersion !== state.room.gameVersion) {
    setSavedClaim(null);
  }

  state.screen = "pick";
  renderCurrentScreen();
}

/* ---------------- Pick Name Screen ---------------- */

function renderPickScreen() {
  const claimedCount = state.participants.filter((p) => p.claimed).length;
  const totalCount = state.participants.length;

  appEl.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Кто ты? Выбери своё имя</h2>
          <p class="card-subtitle">Нажми именно на своё имя — после этого оно закроется от других, и повторно крутить будет нельзя.</p>
        </div>
        <span class="pill pill-green">Открыли: ${claimedCount} из ${totalCount}</span>
      </div>

      <div class="names-grid">
        ${state.participants
          .map(
            (p) => `
            <button type="button" class="name-tile" data-pick-id="${escapeHtml(p.id)}" ${
              p.claimed ? "disabled" : ""
            }>
              <div class="avatar">${escapeHtml(getInitials(p.name))}</div>
              <div>
                <div class="name-tile-title">${escapeHtml(p.name)}</div>
                <div class="name-tile-sub">${p.claimed ? "✓ Уже открыл(а)" : "Нажми, чтобы крутить"}</div>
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
      const person = state.participants.find((p) => p.id === id);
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
      <div style="font-size:2.6rem;margin-bottom:8px">🎁</div>
      <h2>Ты — ${escapeHtml(person.name)}?</h2>
      <p class="card-subtitle" style="max-width:440px;margin:0 auto 22px">
        Убедись, что выбрал(а) своё имя. Сейчас запустится рандомайзер, и система закрепит за тобой одного уникального получателя.
      </p>
      <div class="btn-row">
        <button type="button" class="btn btn-festive btn-lg" id="spin-btn">
          🎲 Да, это я — крутить!
        </button>
        <button type="button" class="btn btn-secondary" id="back-to-pick-btn">
          ← Выбрать другое имя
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
  const spinBtn = document.getElementById("spin-btn");
  if (spinBtn) {
    spinBtn.disabled = true;
    spinBtn.textContent = "Проверяем...";
  }

  try {
    // Atomic claim in Firestore so two people can never claim the same name
    await runTransaction(db, async (tx) => {
      const pRef = doc(db, "rooms", GAME_DOC_ID, "participants", person.id);
      const snap = await tx.get(pRef);
      if (!snap.exists()) throw new Error("Участник не найден.");
      if (snap.data().claimed) {
        throw new Error("Это имя только что уже открыли! Вернись и выбери своё.");
      }
      tx.update(pRef, {
        claimed: true,
        claimedAt: serverTimestamp()
      });
    });

    const assignSnap = await getDoc(
      doc(db, "rooms", GAME_DOC_ID, "assignments", person.id)
    );
    if (!assignSnap.exists()) {
      throw new Error("Пара не найдена. Попроси организатора перемешать участников заново.");
    }

    const targetName = assignSnap.data().targetName;

    setSavedClaim({
      participantId: person.id,
      participantName: person.name,
      gameVersion: state.room.gameVersion
    });

    state.screen = "spinning";
    await runRouletteAnimation(person.name, targetName);

    state.revealedTarget = {
      myName: person.name,
      targetName
    };
    state.hideTarget = false;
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

function runRouletteAnimation(myName, finalTargetName) {
  const pool = state.participants
    .map((p) => p.name)
    .filter((n) => n !== myName);
  const candidates = pool.length ? pool : [finalTargetName];

  appEl.innerHTML = `
    <div class="card roulette-card">
      <h2 style="margin-bottom:6px">🎅 Ищем, кому ты даришь подарок...</h2>
      <p class="card-subtitle">${escapeHtml(myName)}, немного магии!</p>
      <div class="roulette-window">
        <div class="roulette-label">Рандомайзер</div>
        <div class="roulette-name" id="roulette-name-slot">✨</div>
      </div>
    </div>
  `;

  const slotEl = document.getElementById("roulette-name-slot");

  return new Promise((resolve) => {
    const delays = [
      60, 65, 70, 75, 85, 95, 110, 125, 145, 170, 200, 240, 290, 350, 430
    ];
    let step = 0;

    function tick() {
      if (step < delays.length) {
        const randomName = candidates[Math.floor(Math.random() * candidates.length)];
        slotEl.textContent = randomName;
        AudioEngine.playTick();
        const wait = delays[step++];
        setTimeout(tick, wait);
      } else {
        slotEl.textContent = finalTargetName;
        slotEl.classList.add("pop");
        AudioEngine.playRevealFanfare();
        launchConfetti();
        setTimeout(resolve, 900);
      }
    }

    tick();
  });
}

/* ---------------- Final Result Screen ---------------- */

function renderResultScreen(justRevealed = false) {
  const data = state.revealedTarget;
  if (!data) {
    state.screen = "pick";
    renderCurrentScreen();
    return;
  }

  appEl.innerHTML = `
    <div class="card roulette-card">
      <div class="pill pill-red" style="margin-bottom:10px">🎅 Тайная миссия для ${escapeHtml(
        data.myName
      )}</div>
      <h2>Твой получатель подарка:</h2>

      <div class="roulette-window">
        <div class="roulette-label">Ты даришь подарок</div>
        ${
          state.hideTarget
            ? `<div class="roulette-name hidden-mask">🙈 Имя скрыто</div>`
            : `<div class="roulette-name ${justRevealed ? "pop" : ""}">${escapeHtml(
                data.targetName
              )}</div>`
        }
      </div>

      <p class="card-subtitle" style="max-width:440px;margin:0 auto 20px">
        Никому не говори, кто тебе выпал! Сайт запомнил этот результат в твоём браузере — при обновлении он останется тем же.
      </p>

      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="toggle-hide-target-btn">
          ${state.hideTarget ? "👁️ Показать имя" : "🙈 Скрыть имя с экрана"}
        </button>
      </div>
    </div>
  `;

  document.getElementById("toggle-hide-target-btn").addEventListener("click", () => {
    state.hideTarget = !state.hideTarget;
    renderResultScreen(false);
  });
}

/* ---------------- ADMIN SCREEN ---------------- */

openAdminBtn.addEventListener("click", () => {
  state.screen = state.screen === "admin" ? "welcome" : "admin";
  renderCurrentScreen();
});

function renderAdminScreen() {
  const isFirstSetup = !state.room;

  if (!isFirstSetup && !state.adminAuthorized) {
    appEl.innerHTML = `
      <div class="card" style="max-width:480px;margin:0 auto">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔐 Вход для организатора</h2>
            <p class="card-subtitle">Введи секретное слово, которое ты задал при запуске игры.</p>
          </div>
        </div>
        <form id="admin-login-form">
          <div class="form-group">
            <label for="admin-pass-input">Секретное слово</label>
            <input type="password" id="admin-pass-input" required placeholder="Введи секретное слово..." />
          </div>
          <div class="btn-row" style="justify-content:flex-start">
            <button type="submit" class="btn btn-primary">Войти</button>
            <button type="button" class="btn btn-secondary" id="admin-back-btn">Назад</button>
          </div>
        </form>
      </div>
    `;

    document.getElementById("admin-back-btn").addEventListener("click", () => {
      state.screen = "welcome";
      renderCurrentScreen();
    });

    document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const secret = document.getElementById("admin-pass-input").value.trim();
      if (!secret) return;
      const hash = await sha256Hex(`admin:${secret}`);
      if (hash === state.room.adminHash) {
        setSavedAdminSecret(secret);
        state.adminAuthorized = true;
        renderAdminScreen();
      } else {
        showToast("Неверное секретное слово", true);
      }
    });
    return;
  }

  const currentNamesText = state.participants.map((p) => p.name).join("\n");
  const exclusions = state.room?.exclusions || [];
  const noMutualChecked = state.room ? Boolean(state.room.noMutual) : true;
  const shareUrl = baseUrl();

  const namesListForSelect = state.participants.map((p) => p.name);

  appEl.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">⚙️ Настройка игры и участников</h2>
            <p class="card-subtitle">Никаких комнат — просто впиши имена друзей в столбик и нажми «Запустить».</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="admin-to-game-btn">← К игре</button>
        </div>

        <form id="admin-setup-form">
          <div class="form-grid">
            <div class="form-group">
              <label for="adm-title">Название игры</label>
              <input type="text" id="adm-title" required maxlength="80" value="${escapeHtml(
                state.room?.title || "Тайный Санта"
              )}" />
            </div>
            ${
              isFirstSetup
                ? `
              <div class="form-group">
                <label for="adm-secret">Секретное слово админа (чтобы заходить только тебе)</label>
                <input type="text" id="adm-secret" required maxlength="40" value="krasotki" />
              </div>
            `
                : `
              <div class="form-group">
                <label>Ссылка для всех друзей</label>
                <div class="copy-box">
                  <input type="text" readonly value="${escapeHtml(shareUrl)}" />
                  <button type="button" class="btn btn-primary btn-sm" id="copy-share-url-btn">Копировать</button>
                </div>
              </div>
            `
            }
          </div>

          <div class="form-group">
            <label for="adm-greeting">Текст на экране приветствия</label>
            <input type="text" id="adm-greeting" maxlength="200" value="${escapeHtml(
              state.room?.greeting ||
                "Волшебство уже рядом! Заходи, нажимай на своё имя и узнай, кому будешь дарить подарок."
            )}" />
          </div>

          <div class="form-group">
            <label for="adm-names">Список участников (каждое имя с новой строки)</label>
            <textarea id="adm-names" required placeholder="Аня&#10;Даша&#10;Катя&#10;Лиза&#10;Саша">${escapeHtml(
              currentNamesText
            )}</textarea>
            <span class="field-hint">Минимум 3 имени для хорошей игры. Повторяющиеся имена переименуй (например: «Аня К.» и «Аня М.»).</span>
          </div>

          <label class="checkbox-row">
            <input type="checkbox" id="adm-no-mutual" ${noMutualChecked ? "checked" : ""} />
            <span>Запретить взаимные пары (чтобы двое не дарили друг другу)</span>
          </label>

          <div class="notice notice-green" style="margin-bottom:14px">
            <strong>Как работает защита от совпадений:</strong> при нажатии кнопки ниже система один раз математически распределяет всех «1 к 1» — у каждого будет ровно один уникальный человек, и два разных друга никогда не получат одного и того же получателя.
          </div>

          <button type="submit" class="btn btn-festive btn-block" id="adm-save-shuffle-btn">
            🎲 ${isFirstSetup ? "Перемешать и запустить игру!" : "Сохранить список и перемешать всех заново"}
          </button>
        </form>
      </div>

      ${
        !isFirstSetup
          ? `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🚫 Исключения <span style="font-weight:400;font-size:0.9rem;color:var(--text-muted)">(необязательно)</span></h2>
              <p class="card-subtitle">Если двое точно не должны выпасть друг другу — добавь пару и потом нажми «Сохранить и перемешать» выше.</p>
            </div>
          </div>

          ${
            namesListForSelect.length >= 3
              ? `
              <form id="adm-exclusion-form" class="exclusion-row">
                <select id="adm-ex-a">
                  ${namesListForSelect
                    .map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`)
                    .join("")}
                </select>
                <span style="text-align:center;font-weight:700;color:var(--text-muted)">↔</span>
                <select id="adm-ex-b">
                  ${namesListForSelect
                    .map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`)
                    .join("")}
                </select>
                <button type="submit" class="btn btn-secondary">Добавить</button>
              </form>
            `
              : `<p class="field-hint">Добавь минимум 3 участников, чтобы настраивать исключения.</p>`
          }

          <div class="exclusion-tags">
            ${
              exclusions.length
                ? exclusions
                    .map(
                      (ex, idx) => `
                    <span class="exclusion-tag">
                      ${escapeHtml(ex.aName)} ↔ ${escapeHtml(ex.bName)}
                      <button type="button" data-del-ex="${idx}" title="Убрать">×</button>
                    </span>
                  `
                    )
                    .join("")
                : `<span class="field-hint">Исключений пока нет.</span>`
            }
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">👀 Кто уже крутил рулетку</h2>
              <p class="card-subtitle">Если кто-то случайно нажал чужое имя, нажми «Сбросить отметку» — и человек сможет выбрать заново. Пары здесь не показываются.</p>
            </div>
          </div>
          <div class="stack" style="gap:10px">
            ${state.participants
              .map(
                (p) => `
                <div class="admin-row">
                  <div>
                    <strong>${escapeHtml(p.name)}</strong>
                    <div class="name-tile-sub">${p.claimed ? "✓ Уже узнал(а)" : "⏳ Ещё не заходил(а)"}</div>
                  </div>
                  ${
                    p.claimed
                      ? `<button type="button" class="btn btn-danger-soft btn-sm" data-unclaim-id="${escapeHtml(
                          p.id
                        )}">Сбросить отметку</button>`
                      : ""
                  }
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      `
          : ""
      }
    </div>
  `;

  document.getElementById("admin-to-game-btn").addEventListener("click", () => {
    state.screen = "welcome";
    renderCurrentScreen();
  });

  const copyShareBtn = document.getElementById("copy-share-url-btn");
  if (copyShareBtn) {
    copyShareBtn.addEventListener("click", () => {
      copyText(shareUrl, "Ссылка на сайт скопирована — кидай друзьям в чат!");
    });
  }

  if (!isFirstSetup && namesListForSelect.length >= 3) {
    const selB = document.getElementById("adm-ex-b");
    if (selB) selB.selectedIndex = 1;

    document.getElementById("adm-exclusion-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const aName = document.getElementById("adm-ex-a").value;
      const bName = document.getElementById("adm-ex-b").value;
      if (!aName || !bName || aName === bName) {
        showToast("Выбери двух разных людей", true);
        return;
      }
      const already = exclusions.some(
        (ex) =>
          (ex.aName === aName && ex.bName === bName) ||
          (ex.aName === bName && ex.bName === aName)
      );
      if (already) {
        showToast("Такое исключение уже добавлено");
        return;
      }
      try {
        await updateDoc(doc(db, "rooms", GAME_DOC_ID), {
          exclusions: [...exclusions, { aName, bName }]
        });
        showToast("Исключение добавлено! Не забудь нажать «Сохранить и перемешать», чтобы применить.");
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  }

  appEl.querySelectorAll("[data-del-ex]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.getAttribute("data-del-ex"));
      const next = exclusions.filter((_, i) => i !== idx);
      try {
        await updateDoc(doc(db, "rooms", GAME_DOC_ID), { exclusions: next });
        showToast("Исключение удалено.");
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  });

  appEl.querySelectorAll("[data-unclaim-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-unclaim-id");
      const p = state.participants.find((x) => x.id === id);
      if (!p) return;
      if (!confirm(`Сбросить отметку для «${p.name}», чтобы это имя снова можно было нажать?`)) {
        return;
      }
      try {
        await updateDoc(doc(db, "rooms", GAME_DOC_ID, "participants", id), {
          claimed: false,
          claimedAt: null
        });
        showToast(`Отметка для ${p.name} сброшена.`);
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  });

  document.getElementById("admin-setup-form").addEventListener("submit", async (e) => {
    e.preventDefault();

    if (!isFirstSetup && state.participants.some((p) => p.claimed)) {
      const ok = confirm(
        "Некоторые участники уже открыли свои имена! Если перемешать заново, все старые пары сбросятся, и каждому нужно будет крутить снова. Продолжить?"
      );
      if (!ok) return;
    }

    const title = document.getElementById("adm-title").value.trim() || "Тайный Санта";
    const greeting = document.getElementById("adm-greeting").value.trim();
    const rawNames = document.getElementById("adm-names").value;
    const noMutual = document.getElementById("adm-no-mutual").checked;

    const names = rawNames
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    if (names.length < 2) {
      showToast("Добавь минимум 2 имени (а лучше 3 и больше).", true);
      return;
    }

    const seenLower = new Set();
    for (const n of names) {
      const low = n.toLowerCase();
      if (seenLower.has(low)) {
        showToast(`Имя «${n}» написано два раза — добавь фамилию или инициал, чтобы различать.`, true);
        return;
      }
      seenLower.add(low);
    }

    const saveBtn = document.getElementById("adm-save-shuffle-btn");
    saveBtn.disabled = true;
    saveBtn.textContent = "Перемешиваем...";

    try {
      let adminHash = state.room?.adminHash || null;
      if (isFirstSetup) {
        const secret = document.getElementById("adm-secret").value.trim();
        if (!secret) {
          showToast("Придумай секретное слово админа", true);
          saveBtn.disabled = false;
          return;
        }
        adminHash = await sha256Hex(`admin:${secret}`);
        setSavedAdminSecret(secret);
        state.adminAuthorized = true;
      }

      const gameVersion = randomToken(10);
      const newParticipants = names.map((name, order) => ({
        id: `p_${order}_${randomToken(6)}`,
        name,
        order
      }));

      const validExclusions = (state.room?.exclusions || []).filter(
        (ex) => seenLower.has(ex.aName.toLowerCase()) && seenLower.has(ex.bName.toLowerCase())
      );

      const pairs = computeBijectionPairs(newParticipants, validExclusions, noMutual);

      // Delete old participant and assignment docs first
      const oldPartsSnap = await getDocs(collection(db, "rooms", GAME_DOC_ID, "participants"));
      const ops = [];

      for (const oldDoc of oldPartsSnap.docs) {
        ops.push({ type: "delete", ref: doc(db, "rooms", GAME_DOC_ID, "participants", oldDoc.id) });
        ops.push({ type: "delete", ref: doc(db, "rooms", GAME_DOC_ID, "assignments", oldDoc.id) });
      }

      ops.push({
        type: "set",
        ref: doc(db, "rooms", GAME_DOC_ID),
        data: {
          title,
          greeting,
          gameVersion,
          noMutual,
          exclusions: validExclusions,
          adminHash,
          updatedAt: serverTimestamp()
        }
      });

      for (const { giver, recipient } of pairs) {
        ops.push({
          type: "set",
          ref: doc(db, "rooms", GAME_DOC_ID, "participants", giver.id),
          data: {
            name: giver.name,
            order: giver.order,
            claimed: false,
            claimedAt: null
          }
        });
        ops.push({
          type: "set",
          ref: doc(db, "rooms", GAME_DOC_ID, "assignments", giver.id),
          data: {
            targetId: recipient.id,
            targetName: recipient.name,
            gameVersion
          }
        });
      }

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const op of ops.slice(i, i + 400)) {
          if (op.type === "delete") batch.delete(op.ref);
          if (op.type === "set") batch.set(op.ref, op.data);
        }
        await batch.commit();
      }

      setSavedClaim(null);
      showToast("Готово! Все участники честно перемешаны — скидывай обычную ссылку друзьям!");
    } catch (err) {
      console.error(err);
      showToast(formatError(err), true);
      saveBtn.disabled = false;
      saveBtn.textContent = isFirstSetup
        ? "Перемешать и запустить игру!"
        : "Сохранить список и перемешать всех заново";
    }
  });
}

/* ---------------- Boot ---------------- */

initSnow();
updateMusicButton();
initApp();
