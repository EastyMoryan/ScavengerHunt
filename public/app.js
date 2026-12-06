const STORAGE_KEY = "scavenger-hunt-progress-v2";
const SESSION_KEY = "scavenger-hunt-session-v1";
const TRACKED_KEY = "scavenger-hunt-tracked-v1";
const FINALE_ID = "finale";
const HINT_STEP_MS = 30 * 60 * 1000;
const HINT_CHECK_MS = 30 * 1000;
/** Clue 2 text players saw before the rewrite. Used once to ask those players to re-enter clue 1. */
const CLUE_2_OLD_TEXT =
  "https://docs.google.com/document/d/1p3F_L5KSYL7hHPQgriQHi-3QFCBFnlWKncWTd6j4srs/edit?usp=sharing";
let clueCount = 0;

const listEl = document.getElementById("clue-list");
const template = document.getElementById("clue-template");
const titleEl = document.getElementById("hunt-title");
const subtitleEl = document.getElementById("hunt-subtitle");
const expandAllBtn = document.getElementById("expand-all");
const showCurrentBtn = document.getElementById("show-current");
const resetProgressBtn = document.getElementById("reset-progress");

/** @type {{ texts: Map<number, string>, codesUsed: Set<number>, finale: string | null, unlockedAt: Map<number, number>, hintsShown: Map<number, number> }} */
let progress = loadProgress();
/** @type {Map<number, object>} */
const cluePayloads = new Map();
/** @type {Map<number, string[]>} */
let hintsById = new Map();
let kdfConfig = {
  name: "PBKDF2",
  hash: "SHA-256",
  iterations: 210_000,
};
/** @type {Map<number, HTMLElement>} */
const cardNodes = new Map();
/** @type {"all" | "current"} */
let viewMode = "current";

function emptyProgress() {
  return {
    texts: new Map(),
    codesUsed: new Set(),
    finale: null,
    unlockedAt: new Map(),
    hintsShown: new Map(),
  };
}

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return emptyProgress();
    }
    const parsed = JSON.parse(raw);
    return {
      texts: new Map(
        Object.entries(parsed.texts || {}).map(([id, text]) => [
          Number(id),
          String(text),
        ])
      ),
      codesUsed: new Set(
        (parsed.codesUsed || []).map((id) => Number(id)).filter(Boolean)
      ),
      finale: parsed.finale ? String(parsed.finale) : null,
      unlockedAt: new Map(
        Object.entries(parsed.unlockedAt || {}).map(([id, time]) => [
          Number(id),
          Number(time),
        ])
      ),
      hintsShown: new Map(
        Object.entries(parsed.hintsShown || {}).map(([id, count]) => [
          Number(id),
          Number(count),
        ])
      ),
    };
  } catch {
    return emptyProgress();
  }
}

function getSessionId() {
  try {
    let id = localStorage.getItem(SESSION_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function loadTracked() {
  try {
    const raw = localStorage.getItem(TRACKED_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveTracked(seen) {
  try {
    localStorage.setItem(TRACKED_KEY, JSON.stringify([...seen]));
  } catch {
    // ignore
  }
}

/** Best-effort funnel ping. Never blocks or surfaces errors to the player. */
function trackStage(stage) {
  try {
    const sessionId = getSessionId();
    const key = String(stage);
    if (!sessionId || !key) return;

    const seen = loadTracked();
    if (seen.has(key)) return;

    void fetch("/api/event", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: key, sessionId }),
      keepalive: true,
    })
      .then((response) => {
        if (!response.ok && response.status !== 204) return;
        seen.add(key);
        saveTracked(seen);
      })
      .catch(() => {});
  } catch {
    // ignore
  }
}

function trackReachedStages() {
  for (const id of progress.texts.keys()) {
    trackStage(id);
  }
  if (progress.finale) trackStage("finale");
}

function saveProgress() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      texts: Object.fromEntries(progress.texts),
      codesUsed: [...progress.codesUsed],
      finale: progress.finale,
      unlockedAt: Object.fromEntries(progress.unlockedAt),
      hintsShown: Object.fromEntries(progress.hintsShown),
    })
  );
}

/** Active step: first clue with text whose code hasn’t been entered yet. */
function getCurrentClueId() {
  for (let id = 1; id <= clueCount; id += 1) {
    if (progress.texts.has(id) && !progress.codesUsed.has(id)) {
      return id;
    }
  }
  if (progress.finale || progress.codesUsed.has(clueCount)) {
    return clueCount;
  }
  return 1;
}

function setViewMode(mode, { scroll = false } = {}) {
  viewMode = mode;
  const currentId = getCurrentClueId();

  expandAllBtn.classList.toggle("is-active", mode === "all");
  showCurrentBtn.classList.toggle("is-active", mode === "current");

  for (let id = 1; id <= clueCount; id += 1) {
    const node = cardNodes.get(id);
    if (!node) continue;

    // Never show future locked cards (no text yet) — blocks UI guessing ahead.
    const isFuture = !progress.texts.has(id);
    const hidden = isFuture || (mode === "current" && id !== currentId);
    node.classList.toggle("is-hidden", hidden);
    node.classList.toggle("is-current", id === currentId);
  }

  if (scroll) {
    cardNodes.get(currentId)?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Lowercase and strip all whitespace; keep punctuation. */
function normalizeCode(code) {
  return String(code).replace(/\s+/g, "").toLowerCase();
}

async function deriveKey(code, salt) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(normalizeCode(code)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: kdfConfig.iterations,
      hash: kdfConfig.hash,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
}

async function decryptClue(payload, code) {
  const key = await deriveKey(code, fromBase64(payload.salt));
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(payload.iv) },
    key,
    fromBase64(payload.ciphertext)
  );
  return new TextDecoder().decode(plainBuffer);
}

function setFeedback(el, message, ok = false) {
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    el.classList.remove("is-ok");
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle("is-ok", ok);
}

/** True when this player saw the old clue 2 text and hasn't solved clue 2 yet. */
function needsClue2Refresh() {
  return (
    progress.texts.get(2) === CLUE_2_OLD_TEXT && !progress.codesUsed.has(2)
  );
}

function applyCardState(id) {
  const node = cardNodes.get(id);
  if (!node) return;

  const form = node.querySelector(".clue-form");
  const textEl = node.querySelector(".clue-text");
  const status = node.querySelector(".clue-status");
  const finaleEl = node.querySelector(".clue-finale");

  const text = progress.texts.get(id);
  const codeUsed = progress.codesUsed.has(id);

  if (text) {
    node.classList.add("has-text");
    textEl.hidden = false;
    textEl.textContent = text;
  } else {
    node.classList.remove("has-text");
    textEl.hidden = true;
    textEl.textContent = "";
  }

  if (codeUsed) {
    node.classList.add("is-code-used");
    form.hidden = true;
  } else {
    node.classList.remove("is-code-used");
    form.hidden = false;
  }

  if (id === clueCount && finaleEl) {
    if (progress.finale) {
      finaleEl.hidden = false;
      finaleEl.textContent = progress.finale;
      node.classList.add("has-finale");
    } else {
      finaleEl.hidden = true;
      finaleEl.textContent = "";
      node.classList.remove("has-finale");
    }
  }

  if (progress.finale && id === clueCount) {
    status.textContent = "Complete";
  } else if (codeUsed) {
    status.textContent = "Code used";
  } else if (text) {
    status.textContent = "Unlocked";
  } else {
    status.textContent = "Locked";
  }

  const refreshNote = node.querySelector(".clue-refresh-note");
  if (refreshNote) {
    refreshNote.hidden = !(needsClue2Refresh() && !codeUsed);
  }

  applyHintState(id);
}

function revealText(id, text) {
  progress.texts.set(id, text);
  if (!progress.unlockedAt.has(id)) {
    progress.unlockedAt.set(id, Date.now());
  }
  saveProgress();
  applyCardState(id);
}

/** Players who unlocked clues before hints shipped start their timers now. */
function ensureUnlockTimes() {
  for (const id of progress.texts.keys()) {
    if (!progress.unlockedAt.has(id)) {
      progress.unlockedAt.set(id, Date.now());
    }
  }
}

function hintsForClue(id) {
  return hintsById.get(id) || [];
}

/** How many hints have opened for this clue, based on time since it unlocked. */
function hintsOpenCount(id) {
  const unlockedAt = progress.unlockedAt.get(id);
  if (!unlockedAt) return 0;
  const elapsed = Date.now() - unlockedAt;
  const reached = Math.floor(elapsed / HINT_STEP_MS);
  return Math.min(reached, hintsForClue(id).length);
}

function applyHintState(id) {
  const node = cardNodes.get(id);
  if (!node) return;

  const wrap = node.querySelector(".clue-hints");
  const list = node.querySelector(".hint-list");
  const button = node.querySelector(".hint-btn");
  if (!wrap || !list || !button) return;

  const hints = hintsForClue(id);
  const shown = progress.hintsShown.get(id) || 0;
  const active =
    progress.texts.has(id) && !progress.codesUsed.has(id) && hints.length > 0;
  const canReveal = active && hintsOpenCount(id) > shown;

  list.replaceChildren(
    ...hints.slice(0, shown).map((hint) => {
      const item = document.createElement("li");
      item.textContent = hint;
      return item;
    })
  );
  button.hidden = !canReveal;
  wrap.hidden = !active || (shown === 0 && !canReveal);
}

function refreshHints() {
  for (let id = 1; id <= clueCount; id += 1) {
    applyHintState(id);
  }
}

function markCodeUsed(id) {
  progress.codesUsed.add(id);
  saveProgress();
  applyCardState(id);
}

function revealFinale(text) {
  progress.finale = text;
  saveProgress();
  applyCardState(clueCount);
}

function renderClue(id) {
  const node = template.content.firstElementChild.cloneNode(true);
  node.dataset.id = String(id);
  node.querySelector(".clue-number").textContent = `#${id}`;

  const form = node.querySelector(".clue-form");
  const input = form.querySelector(".code-input");
  const feedback = node.querySelector(".clue-feedback");

  if (id === 1) {
    const refreshNote = document.createElement("p");
    refreshNote.className = "clue-refresh-note";
    refreshNote.hidden = true;
    refreshNote.textContent =
      "Re-enter this code to refresh clue #2. Your progress is kept.";
    node.querySelector(".clue-text").after(refreshNote);
  }

  if (id === clueCount) {
    const finaleEl = document.createElement("p");
    finaleEl.className = "clue-finale";
    finaleEl.hidden = true;
    node.appendChild(finaleEl);
  }

  input.setAttribute("aria-label", `Code for clue ${id}`);
  input.name = `code-${id}`;

  node.querySelector(".hint-btn").addEventListener("click", () => {
    const shown = progress.hintsShown.get(id) || 0;
    if (shown >= hintsOpenCount(id)) return;
    progress.hintsShown.set(id, shown + 1);
    saveProgress();
    applyCardState(id);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = input.value;
    if (!normalizeCode(code)) return;

    const payload = cluePayloads.get(id);
    if (!payload) {
      setFeedback(feedback, "Clue data failed to load.");
      return;
    }

    const button = form.querySelector("button");
    button.disabled = true;
    setFeedback(feedback, "Checking…");

    try {
      const text = await decryptClue(payload, code);
      markCodeUsed(id);

      if (payload.unlocksId === FINALE_ID) {
        revealFinale(text);
        trackStage("finale");
        setFeedback(feedback, "Finale unlocked!", true);
        setViewMode(viewMode, { scroll: viewMode === "current" });
      } else {
        const nextId = Number(payload.unlocksId);
        revealText(nextId, text);
        trackStage(nextId);
        setFeedback(feedback, `Unlocked #${nextId}.`, true);
        setViewMode(viewMode, { scroll: true });
      }

      input.value = "";
    } catch {
      setFeedback(feedback, "That code doesn’t unlock the next clue.");
      input.select();
    } finally {
      button.disabled = false;
    }
  });

  cardNodes.set(id, node);
  return node;
}

function renderAll() {
  cardNodes.clear();
  const fragment = document.createDocumentFragment();
  for (let id = 1; id <= clueCount; id += 1) {
    fragment.appendChild(renderClue(id));
  }
  listEl.replaceChildren(fragment);
  for (let id = 1; id <= clueCount; id += 1) {
    applyCardState(id);
  }
  setViewMode(viewMode);
}

expandAllBtn.addEventListener("click", () => {
  setViewMode("all");
});

showCurrentBtn.addEventListener("click", () => {
  setViewMode("current", { scroll: true });
});

resetProgressBtn.addEventListener("click", () => {
  const ok = window.confirm(
    "Clear all unlocked clues on this device and start over?"
  );
  if (!ok) return;
  localStorage.removeItem(STORAGE_KEY);
  window.location.reload();
});

async function init() {
  try {
    const response = await fetch("./clues.enc.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Failed to load clues (${response.status})`);
    }
    const data = await response.json();

    if (data.title) {
      titleEl.textContent = data.title;
      document.title = data.title;
    }
    if (data.subtitle) {
      subtitleEl.textContent = data.subtitle;
    }
    if (data.kdf?.iterations) {
      kdfConfig = { ...kdfConfig, ...data.kdf };
    }

    for (const clue of data.clues || []) {
      cluePayloads.set(clue.id, clue);
    }
    clueCount = cluePayloads.size;
    if (clueCount < 1) {
      throw new Error("No clues found in clues.enc.json");
    }

    hintsById = new Map(
      Object.entries(data.hints || {}).map(([id, list]) => [Number(id), list])
    );

    if (data.startingClue && !progress.texts.has(1)) {
      progress.texts.set(1, String(data.startingClue));
    }
    // One-time: players who saw the old clue 2 must re-enter clue 1 to get the new text.
    if (needsClue2Refresh()) {
      progress.codesUsed.delete(1);
    }
    ensureUnlockTimes();
    saveProgress();

    renderAll();
    trackReachedStages();
    setInterval(refreshHints, HINT_CHECK_MS);
  } catch (error) {
    listEl.innerHTML = `<li class="clue"><p class="clue-feedback">Couldn’t load the hunt. Run <code>npm run build</code> and refresh.</p></li>`;
    console.error(error);
  }
}

init();
