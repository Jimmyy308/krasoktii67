import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

const STORAGE_KEY = "secret_santa_rooms_v1";
const SNOW_STORAGE_KEY = "secret_santa_snow_v1";

const WISHLIST_CHIPS = [
  "Книги",
  "Уютный плед / свечи",
  "Чай, кофе, сладости",
  "Косметика и уход",
  "Настольные игры",
  "Кружка / термос",
  "Носки с принтом",
  "Подарочный сертификат"
];

const GIFT_STATUS_LABELS = {
  looking: { icon: "🔍", santa: "Ищу идею", recipient: "Твой Санта пока выбирает подарок" },
  bought: { icon: "🛍️", santa: "Подарок куплен", recipient: "Твой Санта уже купил подарок!" },
  packed: { icon: "🎁", santa: "Упакован и готов", recipient: "Подарок уже упакован и ждёт вручения!" }
};

const appEl = document.getElementById("app");
const topbarActionsEl = document.getElementById("topbar-actions");
const toastContainerEl = document.getElementById("toast-container");
const snowLayerEl = document.getElementById("snow-layer");
const toggleSnowBtn = document.getElementById("toggle-snow-btn");

const state = {
  roomId: null,
  pToken: null,
  participantId: null,
  adminToken: null,
  viewMode: "participant", // "participant" | "admin"
  room: null,
  participants: [],
  assignment: null,
  inbox: null,
  adminPrivateKeyJwk: null,
  revealOpen: false,
  editingMyWishlist: false,
  myGiftStatus: "looking",
  recipientGiftStatus: "looking",
  unsubscribes: [],
  santaChatUnsub: null,
  inboxChatUnsub: null,
  santaChatStatusUnsub: null,
  inboxChatStatusUnsub: null,
  activeSantaChatId: null,
  activeInboxChatId: null,
  lastSantaMsgs: null,
  lastInboxMsgs: null,
  secretResultUnsubs: []
};

/* ---------------- Utility & Crypto Helpers ---------------- */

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
  setTimeout(() => {
    toast.remove();
  }, 3600);
}

function formatError(err) {
  const code = err?.code || "";
  if (code === "permission-denied") {
    return "Нет доступа к базе Firestore. Вставь правила из файла firestore.rules в Firebase Console → Firestore Database → Rules и нажми Publish.";
  }
  if (code === "unavailable" || code === "failed-precondition") {
    return "База Firestore недоступна. Проверь, что в Firebase Console создана Firestore Database и есть интернет.";
  }
  return err?.message || "Произошла ошибка. Попробуй ещё раз.";
}

function randomChars(length, alphabet) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function randomToken(length = 24) {
  return randomChars(length, "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789");
}

function randomRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return `${randomChars(4, chars)}-${randomChars(4, chars)}`;
}

// Pure-JS SHA-256 fallback (used only if crypto.subtle is unavailable over plain HTTP)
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
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return sha256Fallback(text);
}

async function participantIdFromToken(pToken) {
  const digest = await sha256Hex(`p:${pToken}`);
  return digest.slice(0, 20);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function generateRoomKeyPair() {
  if (!window.crypto?.subtle) return null;
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256"
    },
    true,
    ["encrypt", "decrypt"]
  );
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKeyJwk, privateKeyJwk };
}

async function encryptTokenForAdmin(publicKeyJwk, token) {
  if (publicKeyJwk && window.crypto?.subtle) {
    const key = await crypto.subtle.importKey(
      "jwk",
      publicKeyJwk,
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["encrypt"]
    );
    const encoded = new TextEncoder().encode(token);
    const cipher = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, encoded);
    return `rsa:${arrayBufferToBase64(cipher)}`;
  }
  return `b64:${btoa(unescape(encodeURIComponent(token)))}`;
}

async function decryptTokenByAdmin(privateKeyJwk, encrypted) {
  if (!encrypted) return null;
  if (encrypted.startsWith("rsa:")) {
    if (!privateKeyJwk || !window.crypto?.subtle) {
      throw new Error("Не найден ключ организатора для расшифровки ссылок.");
    }
    const key = await crypto.subtle.importKey(
      "jwk",
      privateKeyJwk,
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["decrypt"]
    );
    const buffer = base64ToArrayBuffer(encrypted.slice(4));
    const plain = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, key, buffer);
    return new TextDecoder().decode(plain);
  }
  if (encrypted.startsWith("b64:")) {
    return decodeURIComponent(escape(atob(encrypted.slice(4))));
  }
  return encrypted;
}

/* ---------------- Local Storage ---------------- */

function readRoomStore() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeRoomStore(store) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function getSavedRoomSession(roomId) {
  const store = readRoomStore();
  return store[roomId] || null;
}

function saveRoomSession(roomId, patch) {
  const store = readRoomStore();
  const prev = store[roomId] || { roomId };
  store[roomId] = {
    ...prev,
    ...patch,
    roomId,
    updatedAt: Date.now()
  };
  writeRoomStore(store);
}

function getRecentRooms() {
  const store = readRoomStore();
  return Object.values(store)
    .filter((r) => r && r.roomId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/* ---------------- URL & Clipboard ---------------- */

function baseAppUrl() {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

function buildInviteUrl(roomId) {
  const url = new URL(baseAppUrl());
  url.searchParams.set("room", roomId);
  return url.toString();
}

function buildParticipantUrl(roomId, pToken) {
  const url = new URL(baseAppUrl());
  url.searchParams.set("room", roomId);
  url.searchParams.set("p", pToken);
  return url.toString();
}

function buildAdminUrl(roomId, adminToken) {
  const url = new URL(baseAppUrl());
  url.searchParams.set("room", roomId);
  url.searchParams.set("admin", adminToken);
  return url.toString();
}

function buildTelegramShareUrl(url, text) {
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
}

async function copyText(text, successMsg = "Скопировано в буфер обмена!") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.style.position = "fixed";
    tmp.style.opacity = "0";
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
    showToast(successMsg);
  }
}

function extractRoomCode(input) {
  const trimmed = (input || "").trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    const param = url.searchParams.get("room");
    if (param) return param.trim().toUpperCase();
  } catch {
    // Not a URL, treat as direct code
  }
  return trimmed.toUpperCase();
}

function formatDateRu(isoDate) {
  if (!isoDate) return "";
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function getInitials(name) {
  const clean = (name || "?").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

/* ---------------- Snow Animation ---------------- */

function initSnow() {
  const saved = localStorage.getItem(SNOW_STORAGE_KEY);
  const enabled = saved !== "off";
  applySnowState(enabled);

  toggleSnowBtn.addEventListener("click", () => {
    const currentlyHidden = snowLayerEl.classList.contains("hidden");
    const nextEnabled = currentlyHidden;
    localStorage.setItem(SNOW_STORAGE_KEY, nextEnabled ? "on" : "off");
    applySnowState(nextEnabled);
  });
}

function applySnowState(enabled) {
  snowLayerEl.classList.toggle("hidden", !enabled);
  toggleSnowBtn.textContent = enabled ? "❄️ Снег: вкл" : "❄️ Снег: выкл";
  if (enabled && snowLayerEl.childElementCount === 0) {
    for (let i = 0; i < 24; i++) {
      const flake = document.createElement("span");
      flake.className = "snowflake";
      flake.textContent = i % 3 === 0 ? "❄" : "•";
      flake.style.left = `${(i * 4.2 + Math.random() * 3) % 100}%`;
      flake.style.fontSize = `${10 + Math.random() * 12}px`;
      flake.style.animationDuration = `${8 + Math.random() * 10}s`;
      flake.style.animationDelay = `${-Math.random() * 12}s`;
      snowLayerEl.appendChild(flake);
    }
  }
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

function computeSecretSantaPairs(participants, exclusions = []) {
  const n = participants.length;
  if (n < 2) {
    throw new Error("Для жеребьёвки нужно минимум 2 участника (а для интриги лучше от 3).");
  }

  const indexById = new Map(participants.map((p, idx) => [p.id, idx]));
  const forbidden = Array.from({ length: n }, (_, i) => new Set([i]));

  for (const ex of exclusions) {
    const idxA = indexById.get(ex.a);
    const idxB = indexById.get(ex.b);
    if (idxA !== undefined && idxB !== undefined && idxA !== idxB) {
      forbidden[idxA].add(idxB);
      forbidden[idxB].add(idxA);
    }
  }

  const allowed = Array.from({ length: n }, (_, i) => {
    const list = [];
    for (let j = 0; j < n; j++) {
      if (!forbidden[i].has(j)) list.push(j);
    }
    return list;
  });

  // Sort givers by fewest available choices first (with random tie-break)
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
      "С такими исключениями невозможно распределить всех без совпадений. Удалите одно из ограничений."
    );
  }

  return assignment.map((recipientIdx, giverIdx) => ({
    giver: participants[giverIdx],
    recipient: participants[recipientIdx]
  }));
}

/* ---------------- Listener Cleanup & Navigation ---------------- */

function cleanupRoomListeners() {
  while (state.unsubscribes.length) {
    const unsub = state.unsubscribes.pop();
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  cleanupSecretResultListeners();
}

function cleanupSecretResultListeners() {
  while (state.secretResultUnsubs.length) {
    const unsub = state.secretResultUnsubs.pop();
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  cleanupChatListeners();
}

function cleanupChatListeners() {
  for (const key of [
    "santaChatUnsub",
    "inboxChatUnsub",
    "santaChatStatusUnsub",
    "inboxChatStatusUnsub"
  ]) {
    if (state[key]) {
      try {
        state[key]();
      } catch {
        // ignore
      }
      state[key] = null;
    }
  }
  state.activeSantaChatId = null;
  state.activeInboxChatId = null;
  state.lastSantaMsgs = null;
  state.lastInboxMsgs = null;
}

function navigateTo(url) {
  window.history.pushState({}, "", url);
  bootFromUrl();
}

window.addEventListener("popstate", () => {
  bootFromUrl();
});

document.getElementById("brand-home").addEventListener("click", (e) => {
  e.preventDefault();
  navigateTo(baseAppUrl());
});

/* ---------------- Wishlist Chips Helper ---------------- */

function bindWishlistChips(containerEl, textareaEl) {
  containerEl.querySelectorAll("[data-chip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute("data-chip");
      const current = textareaEl.value.trim();
      const lines = current ? current.split("\n").map((l) => l.trim()) : [];
      if (!lines.some((l) => l.toLowerCase() === value.toLowerCase())) {
        textareaEl.value = current ? `${current}\n• ${value}` : `• ${value}`;
      }
      textareaEl.focus();
    });
  });
}

function renderWishlistFieldsHtml(prefix, initial = {}) {
  const chipsHtml = WISHLIST_CHIPS.map(
    (c) => `<button type="button" class="chip-btn" data-chip="${escapeHtml(c)}">+ ${escapeHtml(c)}</button>`
  ).join("");

  return `
    <div class="form-group">
      <label for="${prefix}-wish">🎁 Что хочу получить</label>
      <textarea id="${prefix}-wish" placeholder="Например: тёплый плед, книга Стивена Кинга, сертификат в Золотое Яблоко, вкусный зерновой кофе...">${escapeHtml(
        initial.wishlist || ""
      )}</textarea>
      <div class="chips-row" id="${prefix}-chips">${chipsHtml}</div>
      <span class="field-hint">Можно нажимать на подсказки выше или написать своими словами (даже со ссылками).</span>
    </div>
    <div class="form-grid">
      <div class="form-group">
        <label for="${prefix}-anti">🚫 Чего точно НЕ дарить <span class="optional-tag">(по желанию)</span></label>
        <textarea id="${prefix}-anti" placeholder="Аллергия на орехи, статуэтки, сладкое...">${escapeHtml(
          initial.antiWishlist || ""
        )}</textarea>
      </div>
      <div class="form-group">
        <label for="${prefix}-notes">📏 Полезные детали <span class="optional-tag">(по желанию)</span></label>
        <textarea id="${prefix}-notes" placeholder="Размер одежды M, обуви 39, люблю чёрный и зелёный цвета...">${escapeHtml(
          initial.notes || ""
        )}</textarea>
      </div>
    </div>
  `;
}

/* ---------------- HOME VIEW ---------------- */

function renderHomeView() {
  cleanupRoomListeners();
  state.roomId = null;
  state.room = null;
  state.participants = [];
  topbarActionsEl.innerHTML = "";

  const recentRooms = getRecentRooms();

  const recentHtml = recentRooms.length
    ? `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Мои игры на этом устройстве</h2>
            <p class="card-subtitle">Ссылки сохраняются автоматически — пароль и PIN не нужны</p>
          </div>
        </div>
        <div class="recent-list">
          ${recentRooms
            .map(
              (r) => `
              <div class="recent-card">
                <div>
                  <strong>${escapeHtml(r.title || `Комната ${r.roomId}`)}</strong>
                  <div class="participant-sub">
                    Код: <code>${escapeHtml(r.roomId)}</code>
                    ${r.participantName ? ` • Вы: ${escapeHtml(r.participantName)}` : ""}
                    ${r.adminToken ? " • Организатор" : ""}
                  </div>
                </div>
                <div class="btn-row" style="margin-top:0">
                  ${
                    r.pToken
                      ? `<button type="button" class="btn btn-soft btn-sm" data-open-room="${escapeHtml(
                          r.roomId
                        )}" data-open-mode="participant">🎅 Моя игра</button>`
                      : ""
                  }
                  ${
                    r.adminToken
                      ? `<button type="button" class="btn btn-secondary btn-sm" data-open-room="${escapeHtml(
                          r.roomId
                        )}" data-open-mode="admin">⚙️ Управление</button>`
                      : ""
                  }
                  ${
                    !r.pToken && !r.adminToken
                      ? `<button type="button" class="btn btn-soft btn-sm" data-open-room="${escapeHtml(
                          r.roomId
                        )}">Открыть</button>`
                      : ""
                  }
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `
    : "";

  appEl.innerHTML = `
    <section class="hero">
      <div class="hero-badge">🎄 Без регистрации и без PIN-кодов</div>
      <h1>Тайный Санта с вишлистами для своей компании</h1>
      <p>Создай комнату, скинь друзьям одну ссылку — каждый напишет свои пожелания, а потом ты одной кнопкой распределишь всех тайно.</p>
    </section>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">✨ Создать новую игру</h2>
            <p class="card-subtitle">Для организатора. Получишь ссылку для друзей и кнопку запуска жеребьёвки.</p>
          </div>
        </div>

        <form id="create-room-form">
          <div class="form-group">
            <label for="room-title">Название игры</label>
            <input type="text" id="room-title" required maxlength="80" placeholder="Например: Тайный Санта 2026 • Красотки" />
          </div>

          <div class="form-grid">
            <div class="form-group">
              <label for="room-budget">Бюджет подарка <span class="optional-tag">(необязательно)</span></label>
              <input type="text" id="room-budget" maxlength="60" placeholder="Например: до 2000 ₽ / 10 000 ₸" />
            </div>
            <div class="form-group">
              <label for="room-date">Дата обмена <span class="optional-tag">(необязательно)</span></label>
              <input type="date" id="room-date" />
            </div>
          </div>

          <div class="form-group">
            <label for="room-desc">Комментарий или правила <span class="optional-tag">(необязательно)</span></label>
            <textarea id="room-desc" style="min-height:70px" placeholder="Где и когда дарим подарки, общие пожелания..."></textarea>
          </div>

          <label class="checkbox-row">
            <input type="checkbox" id="org-participates" checked />
            <span>Я тоже участвую в обмене (сразу заполню свой вишлист)</span>
          </label>

          <div id="org-wishlist-wrap">
            <div class="form-group">
              <label for="org-name">Твоё имя</label>
              <input type="text" id="org-name" maxlength="50" placeholder="Как тебя знают друзья" />
            </div>
            ${renderWishlistFieldsHtml("org")}
          </div>

          <button type="submit" class="btn btn-festive btn-block" id="create-room-btn">
            🎄 Создать комнату и получить ссылки
          </button>
        </form>
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🔗 Войти по коду или ссылке</h2>
              <p class="card-subtitle">Если друг прислал код комнаты, вставь его сюда.</p>
            </div>
          </div>
          <form id="join-code-form">
            <div class="form-group">
              <label for="join-code-input">Код комнаты или ссылка</label>
              <input type="text" id="join-code-input" required placeholder="Например: AB34-CD56" />
            </div>
            <button type="submit" class="btn btn-primary btn-block">Перейти в комнату</button>
          </form>
        </div>

        ${recentHtml}
      </div>
    </div>

    <div class="how-steps">
      <div class="how-step">
        <div class="how-num">1</div>
        <strong>Сбор вишлистов</strong>
        <p class="card-subtitle" style="margin-top:6px">Друзья переходят по общей ссылке, пишут имя и вишлист — браузер запоминает их без всяких PIN-кодов.</p>
      </div>
      <div class="how-step">
        <div class="how-num">2</div>
        <strong>Тайная жеребьёвка</strong>
        <p class="card-subtitle" style="margin-top:6px">Когда все в сборе, ты задаёшь исключения (если нужно) и жмёшь «Распределить». Пары скрыты даже от организатора.</p>
      </div>
      <div class="how-step">
        <div class="how-num">3</div>
        <strong>Подарки и чат</strong>
        <p class="card-subtitle" style="margin-top:6px">Каждый видит только своего получателя и его актуальный вишлист, плюс может анонимно задать ему вопрос.</p>
      </div>
    </div>
  `;

  const orgParticipatesCheckbox = document.getElementById("org-participates");
  const orgWishlistWrap = document.getElementById("org-wishlist-wrap");
  const orgNameInput = document.getElementById("org-name");
  orgNameInput.required = orgParticipatesCheckbox.checked;

  orgParticipatesCheckbox.addEventListener("change", () => {
    const checked = orgParticipatesCheckbox.checked;
    orgWishlistWrap.style.display = checked ? "block" : "none";
    orgNameInput.required = checked;
  });

  bindWishlistChips(
    document.getElementById("org-chips"),
    document.getElementById("org-wish")
  );

  document.getElementById("join-code-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = document.getElementById("join-code-input").value;
    const code = extractRoomCode(raw);
    if (!code) return;
    if (raw.includes("?room=")) {
      try {
        const parsed = new URL(raw.trim());
        const target = new URL(baseAppUrl());
        for (const [k, v] of parsed.searchParams.entries()) {
          target.searchParams.set(k, v);
        }
        navigateTo(target.toString());
        return;
      } catch {
        // fallback below
      }
    }
    navigateTo(buildInviteUrl(code));
  });

  document.querySelectorAll("[data-open-room]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rId = btn.getAttribute("data-open-room");
      const mode = btn.getAttribute("data-open-mode");
      const sess = getSavedRoomSession(rId);
      if (mode === "admin" && sess?.adminToken) {
        navigateTo(buildAdminUrl(rId, sess.adminToken));
      } else if (sess?.pToken) {
        navigateTo(buildParticipantUrl(rId, sess.pToken));
      } else {
        navigateTo(buildInviteUrl(rId));
      }
    });
  });

  document.getElementById("create-room-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById("create-room-btn");
    const title = document.getElementById("room-title").value.trim();
    const budget = document.getElementById("room-budget").value.trim();
    const exchangeDate = document.getElementById("room-date").value;
    const description = document.getElementById("room-desc").value.trim();
    const participates = orgParticipatesCheckbox.checked;
    const orgName = orgNameInput.value.trim();
    const orgWish = document.getElementById("org-wish").value.trim();
    const orgAnti = document.getElementById("org-anti").value.trim();
    const orgNotes = document.getElementById("org-notes").value.trim();

    if (!title) {
      showToast("Введи название игры", true);
      return;
    }
    if (participates && !orgName) {
      showToast("Введи своё имя для участия", true);
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Создаём комнату...";

    try {
      const roomId = randomRoomCode();
      const adminToken = randomToken(24);
      const adminTokenHash = await sha256Hex(`admin:${adminToken}`);
      const keyPair = await generateRoomKeyPair();

      const batch = writeBatch(db);
      const roomRef = doc(db, "rooms", roomId);
      batch.set(roomRef, {
        title,
        budget,
        exchangeDate,
        description,
        status: "open",
        exclusions: [],
        adminTokenHash,
        publicKeyJwk: keyPair ? keyPair.publicKeyJwk : null,
        drawNonce: null,
        createdAt: serverTimestamp()
      });

      const vaultRef = doc(db, "rooms", roomId, "adminVault", adminToken);
      batch.set(vaultRef, {
        privateKeyJwk: keyPair ? keyPair.privateKeyJwk : null,
        createdAt: serverTimestamp()
      });

      let pToken = null;
      let participantId = null;

      if (participates) {
        pToken = randomToken(24);
        participantId = await participantIdFromToken(pToken);
        const encryptedToken = await encryptTokenForAdmin(
          keyPair ? keyPair.publicKeyJwk : null,
          pToken
        );
        const pRef = doc(db, "rooms", roomId, "participants", participantId);
        batch.set(pRef, {
          name: orgName,
          wishlist: orgWish,
          antiWishlist: orgAnti,
          notes: orgNotes,
          encryptedToken,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }

      await batch.commit();

      saveRoomSession(roomId, {
        title,
        adminToken,
        pToken,
        participantName: participates ? orgName : null
      });

      showToast("Комната создана! Скопируй ссылку-приглашение для друзей.");
      navigateTo(buildAdminUrl(roomId, adminToken));
    } catch (err) {
      console.error(err);
      showToast(formatError(err), true);
      submitBtn.disabled = false;
      submitBtn.textContent = "🎄 Создать комнату и получить ссылки";
    }
  });
}

/* ---------------- ROOM LOADING & SHELL ---------------- */

async function loadRoomView(roomId, urlPToken, urlAdminToken) {
  cleanupRoomListeners();

  appEl.innerHTML = `
    <div class="loading-state">
      <div class="spinner"></div>
      <p>Открываем комнату <strong>${escapeHtml(roomId)}</strong>...</p>
    </div>
  `;

  const saved = getSavedRoomSession(roomId);

  let pToken = urlPToken || saved?.pToken || null;
  let adminToken = urlAdminToken || saved?.adminToken || null;

  state.roomId = roomId;
  state.pToken = pToken;
  state.participantId = pToken ? await participantIdFromToken(pToken) : null;
  state.adminToken = adminToken;
  state.adminPrivateKeyJwk = null;
  state.assignment = null;
  state.inbox = null;
  state.revealOpen = false;
  state.editingMyWishlist = false;
  state.viewMode = urlAdminToken && !urlPToken ? "admin" : "participant";

  try {
    const roomSnap = await getDoc(doc(db, "rooms", roomId));
    if (!roomSnap.exists()) {
      renderNotFoundRoom(roomId);
      return;
    }

    state.room = { id: roomSnap.id, ...roomSnap.data() };

    if (adminToken) {
      const expectedHash = await sha256Hex(`admin:${adminToken}`);
      if (expectedHash !== state.room.adminTokenHash) {
        adminToken = null;
        state.adminToken = null;
        state.viewMode = "participant";
        showToast("Код организатора не подошёл.", true);
      } else {
        const vaultSnap = await getDoc(doc(db, "rooms", roomId, "adminVault", adminToken));
        if (vaultSnap.exists()) {
          state.adminPrivateKeyJwk = vaultSnap.data().privateKeyJwk || null;
        }
      }
    }

    saveRoomSession(roomId, {
      title: state.room.title,
      pToken: state.pToken,
      adminToken: state.adminToken
    });

    // Clean sensitive tokens from address bar? Wait: keeping URL bookmarkable OR keeping ?room=ROOM_ID?
    // If user reloads or bookmarks ?room=ID&p=... or ?room=ID&admin=..., keeping it in URL lets them bookmark it directly,
    // AND localStorage already remembers it on ?room=ID too! So keeping the URL untouched is safe and bookmark-friendly.

    renderRoomShell();
    subscribeRoomData();
  } catch (err) {
    console.error(err);
    appEl.innerHTML = `
      <div class="card">
        <h2>Не удалось открыть комнату</h2>
        <p>${escapeHtml(formatError(err))}</p>
        <button type="button" class="btn btn-primary" id="back-home-err">На главную</button>
      </div>
    `;
    document.getElementById("back-home-err").addEventListener("click", () => navigateTo(baseAppUrl()));
  }
}

function renderNotFoundRoom(roomId) {
  topbarActionsEl.innerHTML = "";
  appEl.innerHTML = `
    <div class="card" style="max-width:560px;margin:24px auto;text-align:center">
      <h2>Комната не найдена</h2>
      <p class="card-subtitle">Игры с кодом <strong>${escapeHtml(roomId)}</strong> не существует (или ссылка скопирована не полностью).</p>
      <div class="btn-row" style="justify-content:center;margin-top:18px">
        <button type="button" class="btn btn-primary" id="nf-home-btn">Создать новую игру</button>
      </div>
    </div>
  `;
  document.getElementById("nf-home-btn").addEventListener("click", () => navigateTo(baseAppUrl()));
}

function subscribeRoomData() {
  const roomId = state.roomId;

  // 1. Room live listener
  const unsubRoom = onSnapshot(
    doc(db, "rooms", roomId),
    (snap) => {
      if (!snap.exists()) return;
      const prevStatus = state.room?.status;
      const prevNonce = state.room?.drawNonce;
      state.room = { id: snap.id, ...snap.data() };
      saveRoomSession(roomId, { title: state.room.title });
      renderRoomBanner();
      renderTopbarActions();

      if (prevStatus !== state.room.status || prevNonce !== state.room.drawNonce) {
        if (state.room.status === "drawn" && state.pToken) {
          subscribeSecretResult();
        } else {
          state.assignment = null;
          state.inbox = null;
          state.revealOpen = false;
          state.myGiftStatus = "looking";
          state.recipientGiftStatus = "looking";
          cleanupSecretResultListeners();
        }
      }

      if (state.viewMode === "admin") {
        renderAdminDrawCard();
        renderAdminExclusions();
      } else {
        renderParticipantWorkspace();
      }
    },
    (err) => {
      console.error("Room snapshot error:", err);
      showToast(formatError(err), true);
    }
  );
  state.unsubscribes.push(unsubRoom);

  // 2. Participants live listener
  const pQuery = query(collection(db, "rooms", roomId, "participants"), orderBy("joinedAt", "asc"));
  const unsubParticipants = onSnapshot(
    pQuery,
    (snap) => {
      state.participants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

      if (state.participantId) {
        const me = state.participants.find((p) => p.id === state.participantId);
        if (me) {
          saveRoomSession(roomId, { participantName: me.name });
        }
      }

      renderRoster();

      if (state.viewMode === "admin") {
        renderAdminParticipants();
        renderAdminExclusions();
        renderAdminDrawCard();
      } else {
        // Update recipient wishlist live if already revealed, without wiping chat input!
        updateRecipientWishlistLive();
        // If user hasn't joined yet or just joined, ensure workspace matches
        const hasMyCard = Boolean(document.getElementById("my-profile-section"));
        const me = getMe();
        if ((me && !hasMyCard) || (!me && hasMyCard)) {
          renderParticipantWorkspace();
        } else if (me && !state.editingMyWishlist) {
          renderMyProfileSection();
        }
      }
    },
    (err) => {
      console.error("Participants snapshot error:", err);
      showToast(formatError(err), true);
    }
  );
  state.unsubscribes.push(unsubParticipants);

  if (state.room?.status === "drawn" && state.pToken) {
    subscribeSecretResult();
  }
}

function subscribeSecretResult() {
  if (!state.pToken || !state.roomId) return;
  cleanupSecretResultListeners();
  const roomId = state.roomId;
  const pToken = state.pToken;

  // Assignment (who I give a gift to)
  const unsubAssign = onSnapshot(
    doc(db, "rooms", roomId, "assignments", pToken),
    (snap) => {
      state.assignment = snap.exists() ? snap.data() : null;
      if (state.viewMode === "participant") {
        renderDrawResultSection();
      }
      if (state.assignment?.chatId) {
        subscribeSantaChat(state.assignment.chatId);
      }
    },
    (err) => {
      console.error("Assignment listener error:", err);
    }
  );
  state.secretResultUnsubs.push(unsubAssign);

  // Inbox (messages from my own Secret Santa)
  const unsubInbox = onSnapshot(
    doc(db, "rooms", roomId, "inboxes", pToken),
    (snap) => {
      state.inbox = snap.exists() ? snap.data() : null;
      if (state.viewMode === "participant" && !state.editingMyWishlist) {
        renderMyProfileSection();
      }
      if (state.inbox?.chatId) {
        subscribeInboxChat(state.inbox.chatId, true);
      }
    },
    (err) => {
      console.error("Inbox listener error:", err);
    }
  );
  state.secretResultUnsubs.push(unsubInbox);
}

function getMe() {
  if (!state.participantId) return null;
  return state.participants.find((p) => p.id === state.participantId) || null;
}

/* ---------------- ROOM SHELL & NAVIGATION ---------------- */

function renderTopbarActions() {
  if (!state.room) {
    topbarActionsEl.innerHTML = "";
    return;
  }

  const switchHtml = state.adminToken
    ? `
      <div class="view-switch">
        <button type="button" class="view-switch-btn ${
          state.viewMode === "participant" ? "active" : ""
        }" id="nav-to-participant">🎅 Моя игра</button>
        <button type="button" class="view-switch-btn ${
          state.viewMode === "admin" ? "active" : ""
        }" id="nav-to-admin">⚙️ Организатор</button>
      </div>
    `
    : `<span class="pill pill-green">Код: ${escapeHtml(state.roomId)}</span>`;

  topbarActionsEl.innerHTML = switchHtml;

  if (state.adminToken) {
    document.getElementById("nav-to-participant").addEventListener("click", () => {
      if (state.viewMode === "participant") return;
      state.viewMode = "participant";
      renderTopbarActions();
      renderRoomShell();
      if (state.room?.status === "drawn" && state.pToken) {
        subscribeSecretResult();
      }
    });
    document.getElementById("nav-to-admin").addEventListener("click", () => {
      if (state.viewMode === "admin") return;
      state.viewMode = "admin";
      renderTopbarActions();
      renderRoomShell();
    });
  }
}

function renderRoomShell() {
  renderTopbarActions();

  if (state.viewMode === "admin" && state.adminToken) {
    appEl.innerHTML = `
      <div id="room-banner-wrap"></div>
      <div class="stack" id="admin-root">
        <div class="card" id="admin-share-card"></div>
        <div class="card" id="admin-draw-card"></div>
        <div class="card" id="admin-participants-card"></div>
        <div class="card" id="admin-exclusions-card"></div>
        <div class="card" id="admin-settings-card"></div>
      </div>
    `;
    renderRoomBanner();
    renderAdminShareCard();
    renderAdminDrawCard();
    renderAdminParticipants();
    renderAdminExclusions();
    renderAdminSettings();
  } else {
    appEl.innerHTML = `
      <div id="room-banner-wrap"></div>
      <div class="stack" id="participant-workspace"></div>
      <div class="card" style="margin-top:20px" id="room-roster-wrap"></div>
    `;
    renderRoomBanner();
    renderParticipantWorkspace();
    renderRoster();
  }
}

function renderRoomBanner() {
  const wrap = document.getElementById("room-banner-wrap");
  if (!wrap || !state.room) return;
  const r = state.room;
  const isDrawn = r.status === "drawn";

  wrap.innerHTML = `
    <div class="room-banner">
      <div class="room-meta">
        <span class="pill pill-light">${isDrawn ? "🎉 Жеребьёвка проведена" : "📝 Идёт сбор вишлистов"}</span>
        <span class="pill pill-light">👥 Участников: ${state.participants.length}</span>
        ${r.budget ? `<span class="pill pill-light">💰 Бюджет: ${escapeHtml(r.budget)}</span>` : ""}
        ${r.exchangeDate ? `<span class="pill pill-light">📅 Обмен: ${escapeHtml(formatDateRu(r.exchangeDate))}</span>` : ""}
      </div>
      <h1>${escapeHtml(r.title)}</h1>
      ${r.description ? `<div class="room-notes">${escapeHtml(r.description)}</div>` : ""}
    </div>
  `;
}

/* ---------------- PARTICIPANT VIEW ---------------- */

function renderParticipantWorkspace() {
  const root = document.getElementById("participant-workspace");
  if (!root || !state.room) return;

  const me = getMe();

  if (!me) {
    // Not joined yet on this device / token
    if (state.room.status === "drawn") {
      root.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🎲 Жеребьёвка в этой комнате уже прошла</h2>
              <p class="card-subtitle">Если ты уже участвовал с другого телефона, открой свою личную ссылку (её можно попросить у организатора).</p>
            </div>
          </div>
          <div class="notice notice-gold">
            Новые участники сейчас не могут добавиться сами — но организатор может при необходимости сбросить жеребьёвку и провести её заново.
          </div>
        </div>
      `;
      return;
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🎁 Присоединиться и заполнить вишлист</h2>
            <p class="card-subtitle">Никакого пароля и PIN-кода не нужно — сайт запомнит тебя в этом браузере и выдаст личную ссылку.</p>
          </div>
        </div>
        <form id="join-room-form">
          <div class="form-group">
            <label for="join-name">Твоё имя</label>
            <input type="text" id="join-name" required maxlength="50" placeholder="Например: Алина К." />
            <span class="field-hint">Напиши так, чтобы друзья точно поняли, кто ты.</span>
          </div>
          ${renderWishlistFieldsHtml("join")}
          <button type="submit" class="btn btn-festive btn-block" id="join-submit-btn">
            ✨ Участвовать и сохранить вишлист
          </button>
        </form>
      </div>
    `;

    bindWishlistChips(
      document.getElementById("join-chips"),
      document.getElementById("join-wish")
    );

    document.getElementById("join-room-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("join-submit-btn");
      const name = document.getElementById("join-name").value.trim();
      const wishlist = document.getElementById("join-wish").value.trim();
      const antiWishlist = document.getElementById("join-anti").value.trim();
      const notes = document.getElementById("join-notes").value.trim();

      if (!name) {
        showToast("Введи своё имя", true);
        return;
      }

      const duplicate = state.participants.some(
        (p) => p.name.trim().toLowerCase() === name.toLowerCase()
      );
      if (duplicate) {
        const ok = confirm(
          `Участник с именем «${name}» уже есть в списке. Если это не ты, лучше допиши фамилию или инициал. Всё равно добавить?`
        );
        if (!ok) return;
      }

      btn.disabled = true;
      btn.textContent = "Сохраняем...";

      try {
        const pToken = randomToken(24);
        const participantId = await participantIdFromToken(pToken);
        const encryptedToken = await encryptTokenForAdmin(state.room.publicKeyJwk, pToken);

        await setDoc(doc(db, "rooms", state.roomId, "participants", participantId), {
          name,
          wishlist,
          antiWishlist,
          notes,
          encryptedToken,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        state.pToken = pToken;
        state.participantId = participantId;
        saveRoomSession(state.roomId, {
          title: state.room.title,
          pToken,
          participantName: name
        });

        showToast("Готово! Ты в списке участников.");
        renderParticipantWorkspace();
        renderRoster();
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
        btn.disabled = false;
        btn.textContent = "✨ Участвовать и сохранить вишлист";
      }
    });
    return;
  }

  // Joined participant view
  root.innerHTML = `
    <div id="draw-result-section"></div>
    <div id="my-profile-section"></div>
    <div id="magic-link-section"></div>
  `;

  renderDrawResultSection();
  renderMyProfileSection();
  renderMagicLinkSection();

  if (state.room.status === "drawn" && state.assignment?.chatId) {
    subscribeSantaChat(state.assignment.chatId);
  }
  if (state.room.status === "drawn" && state.inbox?.chatId) {
    subscribeInboxChat(state.inbox.chatId);
  }
}

function renderDrawResultSection() {
  const wrap = document.getElementById("draw-result-section");
  if (!wrap || !state.room) return;

  if (state.room.status !== "drawn") {
    wrap.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">⏳ Ожидаем жеребьёвку</h2>
            <p class="card-subtitle">Все участники сейчас собираются и пишут вишлисты. Как только организатор запустит распределение, прямо здесь появится имя того, кому ты даришь подарок!</p>
          </div>
          <span class="pill pill-gold">Участников: ${state.participants.length}</span>
        </div>
        <div class="notice notice-green">
          Можешь пока дополнить или поправить свой вишлист ниже — и смело закрывать страницу. Когда откроешь её после жеребьёвки, результат уже будет ждать здесь.
        </div>
      </div>
    `;
    return;
  }

  if (!state.assignment) {
    wrap.innerHTML = `
      <div class="card">
        <div class="notice notice-gold">
          Жеребьёвка уже прошла, но для твоей ссылки пара не найдена (возможно, ты добавился после распределения). Обратись к организатору.
        </div>
      </div>
    `;
    return;
  }

  const recipient = state.participants.find((p) => p.id === state.assignment.recipientId);

  if (!state.revealOpen) {
    wrap.innerHTML = `
      <div class="reveal-box">
        <div style="font-size:2.4rem;margin-bottom:8px">🎁</div>
        <h2>Жеребьёвка состоялась!</h2>
        <p class="card-subtitle" style="max-width:460px;margin:0 auto 18px">
          Убедись, что никто не подглядывает в экран, и нажми кнопку, чтобы увидеть, кому ты даришь подарок и его вишлист.
        </p>
        <button type="button" class="btn btn-festive" id="open-reveal-btn">
          ✨ Открыть моего получателя
        </button>
      </div>
    `;
    document.getElementById("open-reveal-btn").addEventListener("click", () => {
      state.revealOpen = true;
      renderDrawResultSection();
      if (state.assignment?.chatId) {
        subscribeSantaChat(state.assignment.chatId, true);
      }
    });
    return;
  }

  const statusObj = GIFT_STATUS_LABELS[state.myGiftStatus] || GIFT_STATUS_LABELS.looking;

  wrap.innerHTML = `
    <div class="reveal-box revealed">
      <div class="card-header" style="margin-bottom:10px">
        <div>
          <span class="pill pill-red">🎅 Твоя секретная миссия</span>
          <div class="recipient-name" id="recipient-name-display">${escapeHtml(
            recipient ? recipient.name : "Участник"
          )}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="hide-reveal-btn">🙈 Скрыть с экрана</button>
      </div>

      <div id="recipient-wishlist-body"></div>

      <div style="margin-top:16px">
        <label>Твой прогресс по подарку <span class="optional-tag">(получатель увидит статус анонимно, без твоего имени)</span></label>
        <div class="status-pills" id="gift-status-pills">
          ${Object.entries(GIFT_STATUS_LABELS)
            .map(
              ([key, val]) => `
              <button type="button" class="status-pill-btn ${
                state.myGiftStatus === key ? "active" : ""
              }" data-gift-status="${key}">
                ${val.icon} ${val.santa}
              </button>
            `
            )
            .join("")}
        </div>
      </div>

      <div class="divider"></div>

      <div>
        <h3 style="font-size:1.12rem;margin-bottom:4px">💬 Анонимный вопрос для ${escapeHtml(
          recipient ? recipient.name : "получателя"
        )}</h3>
        <p class="card-subtitle" style="margin-bottom:10px">Получатель увидит сообщение как «От моего Тайного Санты» и не узнает, кто пишет.</p>
        <div class="chat-messages" id="chat-santa-messages">
          <div class="chat-empty">Сообщений пока нет. Можно уточнить размер, вкус или удобный способ вручения.</div>
        </div>
        <form class="chat-input-row" id="chat-santa-form">
          <input type="text" id="chat-santa-input" placeholder="Написать анонимный вопрос..." maxlength="500" required />
          <button type="submit" class="btn btn-primary">Отправить</button>
        </form>
      </div>
    </div>
  `;

  updateRecipientWishlistLive();

  document.getElementById("hide-reveal-btn").addEventListener("click", () => {
    state.revealOpen = false;
    renderDrawResultSection();
  });

  document.querySelectorAll("[data-gift-status]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextStatus = btn.getAttribute("data-gift-status");
      if (!state.assignment?.chatId) return;
      state.myGiftStatus = nextStatus;
      document.querySelectorAll("[data-gift-status]").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-gift-status") === nextStatus);
      });
      try {
        await setDoc(
          doc(db, "rooms", state.roomId, "chatStatus", state.assignment.chatId),
          { giftStatus: nextStatus, updatedAt: serverTimestamp() },
          { merge: true }
        );
        showToast(`Статус обновлён: ${statusObj ? GIFT_STATUS_LABELS[nextStatus].santa : nextStatus}`);
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  });

  document.getElementById("chat-santa-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("chat-santa-input");
    const text = input.value.trim();
    if (!text || !state.assignment?.chatId) return;
    input.value = "";
    try {
      await addDoc(collection(db, "rooms", state.roomId, "chats", state.assignment.chatId, "messages"), {
        senderRole: "santa",
        text,
        createdAt: serverTimestamp()
      });
    } catch (err) {
      console.error(err);
      showToast(formatError(err), true);
      input.value = text;
    }
  });

  if (state.assignment?.chatId) {
    subscribeSantaChat(state.assignment.chatId, true);
  }
}

function updateRecipientWishlistLive() {
  const container = document.getElementById("recipient-wishlist-body");
  if (!container || !state.assignment) return;
  const recipient = state.participants.find((p) => p.id === state.assignment.recipientId);

  const nameEl = document.getElementById("recipient-name-display");
  if (nameEl && recipient) {
    nameEl.textContent = recipient.name;
  }

  if (!recipient) {
    container.innerHTML = `<div class="notice">Профиль получателя не найден.</div>`;
    return;
  }

  const hasAny = recipient.wishlist || recipient.antiWishlist || recipient.notes;

  container.innerHTML = hasAny
    ? `
      ${
        recipient.wishlist
          ? `
        <div class="wishlist-section">
          <div class="wishlist-section-label">🎁 Что хочет получить</div>
          <p class="wishlist-text">${escapeHtml(recipient.wishlist)}</p>
        </div>
      `
          : ""
      }
      ${
        recipient.antiWishlist
          ? `
        <div class="wishlist-section">
          <div class="wishlist-section-label">🚫 Чего точно не дарить</div>
          <p class="wishlist-text">${escapeHtml(recipient.antiWishlist)}</p>
        </div>
      `
          : ""
      }
      ${
        recipient.notes
          ? `
        <div class="wishlist-section">
          <div class="wishlist-section-label">📏 Полезные детали и размеры</div>
          <p class="wishlist-text">${escapeHtml(recipient.notes)}</p>
        </div>
      `
          : ""
      }
    `
    : `<div class="notice notice-gold">${escapeHtml(
        recipient.name
      )} пока не заполнил вишлист — можешь спросить пожелания анонимно в чате ниже!</div>`;
}

function renderMyProfileSection() {
  const wrap = document.getElementById("my-profile-section");
  if (!wrap) return;
  const me = getMe();
  if (!me) {
    wrap.innerHTML = "";
    return;
  }

  if (state.editingMyWishlist) {
    wrap.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">✏️ Редактировать мой вишлист</h2>
            <p class="card-subtitle">Если жеребьёвка уже прошла, у твоего Санты карточка обновится автоматически.</p>
          </div>
        </div>
        <form id="edit-my-wishlist-form">
          <div class="form-group">
            <label for="edit-my-name">Моё имя</label>
            <input type="text" id="edit-my-name" required maxlength="50" value="${escapeHtml(me.name)}" />
          </div>
          ${renderWishlistFieldsHtml("edit", me)}
          <div class="btn-row">
            <button type="submit" class="btn btn-primary" id="save-my-wish-btn">Сохранить изменения</button>
            <button type="button" class="btn btn-secondary" id="cancel-my-wish-btn">Отмена</button>
          </div>
        </form>
      </div>
    `;

    bindWishlistChips(
      document.getElementById("edit-chips"),
      document.getElementById("edit-wish")
    );

    document.getElementById("cancel-my-wish-btn").addEventListener("click", () => {
      state.editingMyWishlist = false;
      renderMyProfileSection();
    });

    document.getElementById("edit-my-wishlist-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("save-my-wish-btn");
      const name = document.getElementById("edit-my-name").value.trim();
      const wishlist = document.getElementById("edit-wish").value.trim();
      const antiWishlist = document.getElementById("edit-anti").value.trim();
      const notes = document.getElementById("edit-notes").value.trim();

      if (!name) {
        showToast("Имя не может быть пустым", true);
        return;
      }

      btn.disabled = true;
      try {
        await updateDoc(doc(db, "rooms", state.roomId, "participants", me.id), {
          name,
          wishlist,
          antiWishlist,
          notes,
          updatedAt: serverTimestamp()
        });
        state.editingMyWishlist = false;
        showToast("Вишлист обновлён!");
        renderMyProfileSection();
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
        btn.disabled = false;
      }
    });
    return;
  }

  const inboxStatus = GIFT_STATUS_LABELS[state.recipientGiftStatus] || GIFT_STATUS_LABELS.looking;
  const hasAny = me.wishlist || me.antiWishlist || me.notes;

  const inboxChatHtml =
    state.room?.status === "drawn" && state.inbox?.chatId
      ? `
      <div class="divider"></div>
      <div>
        <div class="card-header" style="margin-bottom:8px">
          <div>
            <h3 style="font-size:1.12rem;margin-bottom:2px">✉️ Сообщения от твоего Тайного Санты</h3>
            <p class="card-subtitle">Если твой Санта что-то спросит, переписка появится здесь.</p>
          </div>
          <span class="pill pill-green" id="inbox-santa-status-badge">${inboxStatus.icon} ${escapeHtml(
            inboxStatus.recipient
          )}</span>
        </div>
        <div class="chat-messages" id="chat-inbox-messages">
          <div class="chat-empty">Пока твой Санта ничего не писал.</div>
        </div>
        <form class="chat-input-row" id="chat-inbox-form">
          <input type="text" id="chat-inbox-input" placeholder="Ответить своему Санте..." maxlength="500" required />
          <button type="submit" class="btn btn-primary">Ответить</button>
        </form>
      </div>
    `
      : "";

  wrap.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">📝 Мой вишлист — ${escapeHtml(me.name)}</h2>
          <p class="card-subtitle">Эти пожелания видит только тот, кому ты выпал(а) после жеребьёвки.</p>
        </div>
        <button type="button" class="btn btn-soft btn-sm" id="start-edit-wish-btn">✏️ Редактировать</button>
      </div>

      ${
        hasAny
          ? `
          ${
            me.wishlist
              ? `<div class="wishlist-section"><div class="wishlist-section-label">🎁 Хочу получить</div><p class="wishlist-text">${escapeHtml(
                  me.wishlist
                )}</p></div>`
              : ""
          }
          ${
            me.antiWishlist
              ? `<div class="wishlist-section"><div class="wishlist-section-label">🚫 Не дарить</div><p class="wishlist-text">${escapeHtml(
                  me.antiWishlist
                )}</p></div>`
              : ""
          }
          ${
            me.notes
              ? `<div class="wishlist-section"><div class="wishlist-section-label">📏 Полезные детали</div><p class="wishlist-text">${escapeHtml(
                  me.notes
                )}</p></div>`
              : ""
          }
        `
          : `<div class="notice notice-gold">Ты пока ничего не написал в вишлисте — нажми «Редактировать», чтобы помочь своему Санте!</div>`
      }

      ${inboxChatHtml}
    </div>
  `;

  document.getElementById("start-edit-wish-btn").addEventListener("click", () => {
    state.editingMyWishlist = true;
    renderMyProfileSection();
  });

  if (state.room?.status === "drawn" && state.inbox?.chatId) {
    const inboxForm = document.getElementById("chat-inbox-form");
    if (inboxForm) {
      inboxForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = document.getElementById("chat-inbox-input");
        const text = input.value.trim();
        if (!text || !state.inbox?.chatId) return;
        input.value = "";
        try {
          await addDoc(collection(db, "rooms", state.roomId, "chats", state.inbox.chatId, "messages"), {
            senderRole: "recipient",
            text,
            createdAt: serverTimestamp()
          });
        } catch (err) {
          console.error(err);
          showToast(formatError(err), true);
          input.value = text;
        }
      });
    }
    subscribeInboxChat(state.inbox.chatId, true);
  }
}

function renderMagicLinkSection() {
  const wrap = document.getElementById("magic-link-section");
  if (!wrap || !state.pToken) return;
  const personalUrl = buildParticipantUrl(state.roomId, state.pToken);
  const tgUrl = buildTelegramShareUrl(
    personalUrl,
    `Моя личная ссылка в Тайном Санте (${state.room?.title || state.roomId}) — никому не пересылать!`
  );

  wrap.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title" style="font-size:1.12rem">🔑 Твоя личная ссылка (на всякий случай)</h3>
          <p class="card-subtitle">Этот браузер уже запомнил тебя. Сохрани ссылку в «Избранное» в Telegram, если захочешь открыть с другого устройства.</p>
        </div>
      </div>
      <div class="copy-box">
        <input type="text" readonly value="${escapeHtml(personalUrl)}" id="my-personal-link-input" />
        <button type="button" class="btn btn-primary btn-sm" id="copy-my-link-btn">Копировать</button>
      </div>
      <div class="btn-row" style="justify-content:space-between;align-items:center">
        <a href="${escapeHtml(tgUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">
          ✈️ Сохранить в Telegram
        </a>
        <button type="button" class="link-btn" style="font-size:0.84rem;color:var(--text-muted)" id="forget-me-btn">
          Выйти на этом устройстве
        </button>
      </div>
    </div>
  `;

  document.getElementById("copy-my-link-btn").addEventListener("click", () => {
    copyText(personalUrl, "Твоя личная ссылка скопирована!");
  });

  document.getElementById("forget-me-btn").addEventListener("click", () => {
    const ok = confirm(
      "Выйти из этого профиля на текущем устройстве? Убедись, что сохранил личную ссылку — без неё войти можно будет только через организатора."
    );
    if (!ok) return;
    saveRoomSession(state.roomId, { pToken: null, participantName: null });
    navigateTo(buildInviteUrl(state.roomId));
  });
}

function renderRoster() {
  const wrap = document.getElementById("room-roster-wrap");
  if (!wrap) return;

  if (state.participants.length === 0) {
    wrap.innerHTML = `
      <h3 class="card-title" style="font-size:1.15rem">👥 Участники (0)</h3>
      <p class="card-subtitle">Пока никого нет — будь первым, кто добавится в игру!</p>
    `;
    return;
  }

  wrap.innerHTML = `
    <div class="card-header">
      <div>
        <h3 class="card-title" style="font-size:1.15rem">👥 Кто уже в игре (${state.participants.length})</h3>
        <p class="card-subtitle">Показываются только имена и готовность вишлиста — содержимое вишлиста увидит только твой Санта.</p>
      </div>
    </div>
    <div class="roster-list">
      ${state.participants
        .map((p) => {
          const isMe = p.id === state.participantId;
          const hasWish = Boolean((p.wishlist || "").trim() || (p.notes || "").trim());
          return `
            <div class="participant-item ${isMe ? "is-me" : ""}">
              <div class="participant-left">
                <div class="avatar">${escapeHtml(getInitials(p.name))}</div>
                <div style="min-width:0">
                  <div class="participant-name">${escapeHtml(p.name)} ${isMe ? "(это ты)" : ""}</div>
                  <div class="participant-sub">${hasWish ? "✓ Вишлист заполнен" : "Вишлист пока пуст"}</div>
                </div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

/* ---------------- ANONYMOUS CHAT SUBSCRIPTIONS ---------------- */

function renderChatMessages(containerId, docs, myRole) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!docs.length) {
    el.innerHTML =
      myRole === "santa"
        ? `<div class="chat-empty">Сообщений пока нет. Можно анонимно уточнить размер, цвет или адрес.</div>`
        : `<div class="chat-empty">Пока твой Санта ничего не писал.</div>`;
    return;
  }

  el.innerHTML = docs
    .map((msg) => {
      const isMe = msg.senderRole === myRole;
      const authorLabel = isMe
        ? "Ты"
        : myRole === "santa"
        ? "Получатель"
        : "Твой Тайный Санта";
      return `
        <div class="chat-msg ${isMe ? "me" : "other"}">
          <div class="chat-msg-meta">${escapeHtml(authorLabel)}</div>
          <div>${escapeHtml(msg.text)}</div>
        </div>
      `;
    })
    .join("");
  el.scrollTop = el.scrollHeight;
}

function subscribeSantaChat(chatId, forceResubscribeRender = false) {
  if (!chatId) return;
  if (state.activeSantaChatId === chatId && !forceResubscribeRender) return;

  if (state.activeSantaChatId !== chatId) {
    if (state.santaChatUnsub) state.santaChatUnsub();
    if (state.santaChatStatusUnsub) state.santaChatStatusUnsub();
    state.activeSantaChatId = chatId;

    const q = query(
      collection(db, "rooms", state.roomId, "chats", chatId, "messages"),
      orderBy("createdAt", "asc")
    );
    state.santaChatUnsub = onSnapshot(q, (snap) => {
      state.lastSantaMsgs = snap.docs.map((d) => d.data());
      renderChatMessages("chat-santa-messages", state.lastSantaMsgs, "santa");
    });

    state.santaChatStatusUnsub = onSnapshot(
      doc(db, "rooms", state.roomId, "chatStatus", chatId),
      (snap) => {
        if (snap.exists() && snap.data().giftStatus) {
          state.myGiftStatus = snap.data().giftStatus;
          document.querySelectorAll("[data-gift-status]").forEach((b) => {
            b.classList.toggle("active", b.getAttribute("data-gift-status") === state.myGiftStatus);
          });
        }
      }
    );
  } else if (state.lastSantaMsgs) {
    renderChatMessages("chat-santa-messages", state.lastSantaMsgs, "santa");
  }
}

function subscribeInboxChat(chatId, forceRender = false) {
  if (!chatId) return;
  if (state.activeInboxChatId !== chatId) {
    if (state.inboxChatUnsub) state.inboxChatUnsub();
    if (state.inboxChatStatusUnsub) state.inboxChatStatusUnsub();
    state.activeInboxChatId = chatId;

    const q = query(
      collection(db, "rooms", state.roomId, "chats", chatId, "messages"),
      orderBy("createdAt", "asc")
    );
    state.inboxChatUnsub = onSnapshot(q, (snap) => {
      state.lastInboxMsgs = snap.docs.map((d) => d.data());
      if (!document.getElementById("chat-inbox-messages") && state.viewMode === "participant") {
        renderMyProfileSection();
      }
      renderChatMessages("chat-inbox-messages", state.lastInboxMsgs, "recipient");
    });

    state.inboxChatStatusUnsub = onSnapshot(
      doc(db, "rooms", state.roomId, "chatStatus", chatId),
      (snap) => {
        if (snap.exists() && snap.data().giftStatus) {
          state.recipientGiftStatus = snap.data().giftStatus;
          const badge = document.getElementById("inbox-santa-status-badge");
          const info = GIFT_STATUS_LABELS[state.recipientGiftStatus] || GIFT_STATUS_LABELS.looking;
          if (badge) badge.textContent = `${info.icon} ${info.recipient}`;
        }
      }
    );
  } else if (forceRender && state.lastInboxMsgs) {
    renderChatMessages("chat-inbox-messages", state.lastInboxMsgs, "recipient");
  }
}

/* ---------------- ADMIN / ORGANIZER PANEL ---------------- */

function renderAdminShareCard() {
  const card = document.getElementById("admin-share-card");
  if (!card) return;

  const inviteUrl = buildInviteUrl(state.roomId);
  const adminUrl = buildAdminUrl(state.roomId, state.adminToken);
  const tgInviteUrl = buildTelegramShareUrl(
    inviteUrl,
    `Привет! Заходи в «${state.room.title}» — напиши своё имя и вишлист для Тайного Санты:`
  );

  card.innerHTML = `
    <div class="card-header">
      <div>
        <h2 class="card-title">📣 Пригласить друзей</h2>
        <p class="card-subtitle">Отправь эту общую ссылку в групповой чат — каждый зайдёт и заполнит свой вишлист.</p>
      </div>
      <span class="pill pill-green">Код: ${escapeHtml(state.roomId)}</span>
    </div>

    <div class="copy-box">
      <input type="text" readonly value="${escapeHtml(inviteUrl)}" id="invite-url-input" />
      <button type="button" class="btn btn-primary btn-sm" id="copy-invite-btn">Копировать</button>
    </div>

    <div class="btn-row">
      <a href="${escapeHtml(tgInviteUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">
        ✈️ Поделиться в Telegram
      </a>
      <button type="button" class="btn btn-secondary btn-sm" id="copy-admin-url-btn">
        🔐 Скопировать мою админ-ссылку
      </button>
    </div>

    <div class="notice notice-green" style="margin-top:14px">
      <strong>Честная тайна:</strong> даже ты как организатор не увидишь чужие пары после жеребьёвки — только своего получателя во вкладке «Моя игра».
    </div>
  `;

  document.getElementById("copy-invite-btn").addEventListener("click", () => {
    copyText(inviteUrl, "Ссылка-приглашение скопирована!");
  });

  document.getElementById("copy-admin-url-btn").addEventListener("click", () => {
    copyText(adminUrl, "Твоя ссылка организатора скопирована! Никому её не показывай.");
  });
}

function renderAdminDrawCard() {
  const card = document.getElementById("admin-draw-card");
  if (!card || !state.room) return;

  const isDrawn = state.room.status === "drawn";
  const count = state.participants.length;

  if (isDrawn) {
    card.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">🎉 Жеребьёвка уже проведена!</h2>
          <p class="card-subtitle">Участников распределено: ${count}. Теперь каждый может открыть сайт и увидеть своего получателя.</p>
        </div>
        <span class="pill pill-red">Идёт обмен подарками</span>
      </div>
      <div class="btn-row">
        ${
          state.pToken
            ? `<button type="button" class="btn btn-primary" id="admin-go-play-btn">🎅 Посмотреть, кто выпал мне</button>`
            : ""
        }
        <button type="button" class="btn btn-danger-soft" id="reset-draw-btn">🔄 Сбросить и переиграть</button>
      </div>
      <p class="field-hint" style="margin-top:8px">Сброс нужен только в крайнем случае — например, если кто-то забыл записаться до запуска и нужно всех перемешать заново.</p>
    `;

    const playBtn = document.getElementById("admin-go-play-btn");
    if (playBtn) {
      playBtn.addEventListener("click", () => {
        state.viewMode = "participant";
        renderTopbarActions();
        renderRoomShell();
        subscribeSecretResult();
      });
    }

    document.getElementById("reset-draw-btn").addEventListener("click", handleResetDraw);
    return;
  }

  const ready = count >= 2;
  const warningHtml =
    count === 2
      ? `<div class="notice notice-gold" style="margin-bottom:14px">Сейчас только 2 участника — при таком количестве понятно, кто кому дарит. Для настоящей тайны подожди минимум 3 человек (но если тестируешь, можно нажать и сейчас).</div>`
      : count < 2
      ? `<div class="notice notice-gold" style="margin-bottom:14px">Нужно минимум 2 участника (а лучше от 3 и больше), чтобы запустить жеребьёвку.</div>`
      : "";

  card.innerHTML = `
    <div class="card-header">
      <div>
        <h2 class="card-title">🎲 Провести жеребьёвку</h2>
        <p class="card-subtitle">Нажимай, когда все друзья добавятся в список ниже.</p>
      </div>
      <span class="pill pill-gold">В игре сейчас: ${count}</span>
    </div>
    ${warningHtml}
    <button type="button" class="btn btn-festive btn-block" id="run-draw-btn" ${
      ready ? "" : "disabled"
    }>
      🎲 Распределить участников (${count})
    </button>
  `;

  document.getElementById("run-draw-btn").addEventListener("click", handleRunDraw);
}

async function handleRunDraw() {
  const btn = document.getElementById("run-draw-btn");
  if (!btn) return;
  if (state.participants.length < 2) return;

  const emptyCount = state.participants.filter(
    (p) => !(p.wishlist || "").trim() && !(p.notes || "").trim()
  ).length;
  if (emptyCount > 0) {
    const ok = confirm(
      `У ${emptyCount} участник(ов) вишлист пока пустой. Они смогут заполнить его и после жеребьёвки. Запускаем распределение?`
    );
    if (!ok) return;
  }

  btn.disabled = true;
  btn.textContent = "Распределяем пары...";

  try {
    const pairs = computeSecretSantaPairs(state.participants, state.room.exclusions || []);
    const decryptedTokens = new Map();

    for (const p of state.participants) {
      const tok = await decryptTokenByAdmin(state.adminPrivateKeyJwk, p.encryptedToken);
      if (!tok) {
        throw new Error(`Не удалось восстановить токен участника ${p.name}`);
      }
      decryptedTokens.set(p.id, tok);
    }

    const drawNonce = randomToken(10);
    const ops = [];

    for (const { giver, recipient } of pairs) {
      const giverToken = decryptedTokens.get(giver.id);
      const recipientToken = decryptedTokens.get(recipient.id);
      const chatId = randomToken(24);

      ops.push({
        type: "set",
        ref: doc(db, "rooms", state.roomId, "assignments", giverToken),
        data: {
          recipientId: recipient.id,
          chatId,
          drawNonce,
          createdAt: serverTimestamp()
        }
      });

      ops.push({
        type: "set",
        ref: doc(db, "rooms", state.roomId, "inboxes", recipientToken),
        data: {
          chatId,
          drawNonce,
          createdAt: serverTimestamp()
        }
      });

      ops.push({
        type: "set",
        ref: doc(db, "rooms", state.roomId, "chatStatus", chatId),
        data: {
          giftStatus: "looking",
          updatedAt: serverTimestamp()
        }
      });
    }

    ops.push({
      type: "update",
      ref: doc(db, "rooms", state.roomId),
      data: {
        status: "drawn",
        drawNonce,
        drawnAt: serverTimestamp()
      }
    });

    // Commit in chunks of 400 (Firestore batch limit is 500)
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + 400)) {
        if (op.type === "set") batch.set(op.ref, op.data);
        if (op.type === "update") batch.update(op.ref, op.data);
      }
      await batch.commit();
    }

    showToast("Готово! Все участники получили своих получателей.");
  } catch (err) {
    console.error(err);
    showToast(formatError(err), true);
    btn.disabled = false;
    btn.textContent = `🎲 Распределить участников (${state.participants.length})`;
  }
}

async function handleResetDraw() {
  const ok = confirm(
    "Точно сбросить текущую жеребьёвку? Старые пары и анонимные чаты станут недоступны, и нужно будет провести распределение заново."
  );
  if (!ok) return;

  const btn = document.getElementById("reset-draw-btn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Сбрасываем...";
  }

  try {
    const ops = [];
    for (const p of state.participants) {
      const tok = await decryptTokenByAdmin(state.adminPrivateKeyJwk, p.encryptedToken);
      if (tok) {
        ops.push({ type: "delete", ref: doc(db, "rooms", state.roomId, "assignments", tok) });
        ops.push({ type: "delete", ref: doc(db, "rooms", state.roomId, "inboxes", tok) });
      }
    }
    ops.push({
      type: "update",
      ref: doc(db, "rooms", state.roomId),
      data: {
        status: "open",
        drawNonce: null
      }
    });

    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + 400)) {
        if (op.type === "delete") batch.delete(op.ref);
        if (op.type === "update") batch.update(op.ref, op.data);
      }
      await batch.commit();
    }

    state.revealOpen = false;
    state.myGiftStatus = "looking";
    state.recipientGiftStatus = "looking";
    showToast("Жеребьёвка сброшена — можно добавлять людей и крутить заново.");
  } catch (err) {
    console.error(err);
    showToast(formatError(err), true);
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔄 Сбросить и переиграть";
    }
  }
}

function renderAdminParticipants() {
  const card = document.getElementById("admin-participants-card");
  if (!card || !state.room) return;
  const isOpen = state.room.status === "open";

  card.innerHTML = `
    <div class="card-header">
      <div>
        <h2 class="card-title">👥 Участники (${state.participants.length})</h2>
        <p class="card-subtitle">Если кто-то потерял свою страницу, нажми «Личная ссылка» и скинь ему в личку.</p>
      </div>
    </div>

    <div class="stack" style="gap:10px" id="admin-participants-list">
      ${
        state.participants.length
          ? state.participants
              .map((p) => {
                const hasWish = Boolean((p.wishlist || "").trim() || (p.notes || "").trim());
                return `
                  <div class="admin-participant-row">
                    <div class="participant-left">
                      <div class="avatar">${escapeHtml(getInitials(p.name))}</div>
                      <div>
                        <div class="participant-name">${escapeHtml(p.name)} ${
                  p.id === state.participantId ? "(ты)" : ""
                }</div>
                        <div class="participant-sub">${
                          hasWish ? "✓ Вишлист заполнен" : "Вишлист пустой"
                        }</div>
                      </div>
                    </div>
                    <div class="admin-participant-actions">
                      <button type="button" class="btn btn-soft btn-sm" data-copy-plink="${escapeHtml(
                        p.id
                      )}">🔗 Личная ссылка</button>
                      ${
                        isOpen
                          ? `<button type="button" class="btn btn-danger-soft btn-sm" data-del-p="${escapeHtml(
                              p.id
                            )}">Удалить</button>`
                          : ""
                      }
                    </div>
                  </div>
                `;
              })
              .join("")
          : `<div class="notice">Пока никто не присоединился.</div>`
      }
    </div>

    ${
      isOpen
        ? `
        <div class="divider"></div>
        <form id="admin-add-participant-form" class="chat-input-row" style="flex-wrap:wrap">
          <input type="text" id="admin-manual-name" placeholder="Добавить участника вручную (имя)..." maxlength="50" style="flex:1;min-width:200px" required />
          <button type="submit" class="btn btn-secondary">+ Добавить и скопировать ссылку</button>
        </form>
      `
        : ""
    }
  `;

  card.querySelectorAll("[data-copy-plink]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pId = btn.getAttribute("data-copy-plink");
      const p = state.participants.find((x) => x.id === pId);
      if (!p) return;
      try {
        const tok = await decryptTokenByAdmin(state.adminPrivateKeyJwk, p.encryptedToken);
        const link = buildParticipantUrl(state.roomId, tok);
        await copyText(link, `Личная ссылка для ${p.name} скопирована!`);
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  });

  card.querySelectorAll("[data-del-p]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pId = btn.getAttribute("data-del-p");
      const p = state.participants.find((x) => x.id === pId);
      if (!p) return;
      if (!confirm(`Удалить участника «${p.name}» из игры?`)) return;
      try {
        await deleteDoc(doc(db, "rooms", state.roomId, "participants", pId));
        const nextEx = (state.room.exclusions || []).filter((ex) => ex.a !== pId && ex.b !== pId);
        if (nextEx.length !== (state.room.exclusions || []).length) {
          await updateDoc(doc(db, "rooms", state.roomId), { exclusions: nextEx });
        }
        showToast(`${p.name} удалён из списка.`);
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  });

  const addForm = document.getElementById("admin-add-participant-form");
  if (addForm) {
    addForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = document.getElementById("admin-manual-name");
      const name = input.value.trim();
      if (!name) return;
      try {
        const pToken = randomToken(24);
        const participantId = await participantIdFromToken(pToken);
        const encryptedToken = await encryptTokenForAdmin(state.room.publicKeyJwk, pToken);

        await setDoc(doc(db, "rooms", state.roomId, "participants", participantId), {
          name,
          wishlist: "",
          antiWishlist: "",
          notes: "",
          encryptedToken,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        input.value = "";
        const link = buildParticipantUrl(state.roomId, pToken);
        await copyText(link, `${name} добавлен(а)! Личная ссылка уже в буфере обмена.`);
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  }
}

function renderAdminExclusions() {
  const card = document.getElementById("admin-exclusions-card");
  if (!card || !state.room) return;

  const isOpen = state.room.status === "open";
  const exclusions = state.room.exclusions || [];
  const pMap = new Map(state.participants.map((p) => [p.id, p.name]));

  const validExclusions = exclusions.filter((ex) => pMap.has(ex.a) && pMap.has(ex.b));

  const optionsHtml = state.participants
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
    .join("");

  card.innerHTML = `
    <div class="card-header">
      <div>
        <h2 class="card-title">🚫 Исключения <span class="optional-tag">(необязательно)</span></h2>
        <p class="card-subtitle">Если двое не должны выпасть друг другу (например, пара или родственники), добавь их сюда до жеребьёвки.</p>
      </div>
    </div>

    ${
      isOpen && state.participants.length >= 3
        ? `
        <form id="add-exclusion-form" class="exclusion-row">
          <select id="ex-a">${optionsHtml}</select>
          <span style="text-align:center;font-weight:700;color:var(--text-muted)">↔</span>
          <select id="ex-b">${optionsHtml}</select>
          <button type="submit" class="btn btn-secondary">Добавить</button>
        </form>
      `
        : isOpen
        ? `<p class="field-hint">Исключения можно будет добавить, когда соберётся хотя бы 3 участника.</p>`
        : ""
    }

    <div class="exclusion-tags">
      ${
        validExclusions.length
          ? validExclusions
              .map(
                (ex, idx) => `
              <span class="exclusion-tag">
                ${escapeHtml(pMap.get(ex.a))} ↔ ${escapeHtml(pMap.get(ex.b))}
                ${
                  isOpen
                    ? `<button type="button" data-remove-ex="${idx}" title="Убрать">×</button>`
                    : ""
                }
              </span>
            `
              )
              .join("")
          : `<span class="field-hint">Исключений пока нет — каждый может выпасть каждому.</span>`
      }
    </div>
  `;

  if (isOpen && state.participants.length >= 3) {
    const selB = document.getElementById("ex-b");
    if (selB && state.participants.length >= 2) {
      selB.selectedIndex = 1;
    }

    document.getElementById("add-exclusion-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const a = document.getElementById("ex-a").value;
      const b = document.getElementById("ex-b").value;
      if (!a || !b || a === b) {
        showToast("Выбери двух разных участников", true);
        return;
      }
      const already = validExclusions.some(
        (ex) => (ex.a === a && ex.b === b) || (ex.a === b && ex.b === a)
      );
      if (already) {
        showToast("Такое исключение уже есть");
        return;
      }
      try {
        await updateDoc(doc(db, "rooms", state.roomId), {
          exclusions: [...validExclusions, { a, b }]
        });
        showToast("Исключение добавлено!");
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  }

  card.querySelectorAll("[data-remove-ex]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.getAttribute("data-remove-ex"));
      const next = validExclusions.filter((_, i) => i !== idx);
      try {
        await updateDoc(doc(db, "rooms", state.roomId), { exclusions: next });
      } catch (err) {
        console.error(err);
        showToast(formatError(err), true);
      }
    });
  });
}

function renderAdminSettings() {
  const card = document.getElementById("admin-settings-card");
  if (!card || !state.room) return;

  card.innerHTML = `
    <div class="card-header">
      <div>
        <h2 class="card-title">⚙️ Настройки комнаты</h2>
        <p class="card-subtitle">Можно обновить бюджет, дату или правила в любой момент.</p>
      </div>
    </div>
    <form id="admin-settings-form">
      <div class="form-group">
        <label for="set-title">Название игры</label>
        <input type="text" id="set-title" required maxlength="80" value="${escapeHtml(state.room.title || "")}" />
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label for="set-budget">Бюджет подарка</label>
          <input type="text" id="set-budget" maxlength="60" value="${escapeHtml(state.room.budget || "")}" />
        </div>
        <div class="form-group">
          <label for="set-date">Дата обмена</label>
          <input type="date" id="set-date" value="${escapeHtml(state.room.exchangeDate || "")}" />
        </div>
      </div>
      <div class="form-group">
        <label for="set-desc">Комментарий / правила</label>
        <textarea id="set-desc" style="min-height:70px">${escapeHtml(state.room.description || "")}</textarea>
      </div>
      <button type="submit" class="btn btn-primary">Сохранить настройки</button>
    </form>
  `;

  document.getElementById("admin-settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = document.getElementById("set-title").value.trim();
    const budget = document.getElementById("set-budget").value.trim();
    const exchangeDate = document.getElementById("set-date").value;
    const description = document.getElementById("set-desc").value.trim();
    if (!title) return;

    try {
      await updateDoc(doc(db, "rooms", state.roomId), {
        title,
        budget,
        exchangeDate,
        description
      });
      showToast("Настройки сохранены!");
    } catch (err) {
      console.error(err);
      showToast(formatError(err), true);
    }
  });
}

/* ---------------- BOOTSTRAP ---------------- */

function bootFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const rawRoom = params.get("room");
  const pToken = params.get("p");
  const adminToken = params.get("admin");

  if (!rawRoom) {
    renderHomeView();
    return;
  }

  const roomId = rawRoom.trim().toUpperCase();
  loadRoomView(roomId, pToken, adminToken);
}

initSnow();
bootFromUrl();
