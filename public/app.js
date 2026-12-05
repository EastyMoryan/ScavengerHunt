const STORAGE_KEY = "scavenger-hunt-unlocked-v1";
const CLUE_COUNT = 20;

const listEl = document.getElementById("clue-list");
const template = document.getElementById("clue-template");
const titleEl = document.getElementById("hunt-title");
const subtitleEl = document.getElementById("hunt-subtitle");
const progressEl = document.getElementById("progress");

/** @type {Map<number, string>} */
let unlocked = loadUnlocked();
/** @type {Map<number, object>} */
const cluePayloads = new Map();
let kdfConfig = {
  name: "PBKDF2",
  hash: "SHA-256",
  iterations: 210_000,
};

function loadUnlocked() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    return new Map(
      Object.entries(parsed).map(([id, text]) => [Number(id), String(text)])
    );
  } catch {
    return new Map();
  }
}

function saveUnlocked() {
  const obj = Object.fromEntries(unlocked);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
}

function updateProgress() {
  progressEl.textContent = `${unlocked.size} / ${CLUE_COUNT} unlocked`;
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveKey(code, salt) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(code.trim()),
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

function renderClue(id) {
  const node = template.content.firstElementChild.cloneNode(true);
  node.dataset.id = String(id);
  node.querySelector(".clue-number").textContent = `#${id}`;

  const form = node.querySelector(".clue-form");
  const input = form.querySelector(".code-input");
  const feedback = node.querySelector(".clue-feedback");
  const textEl = node.querySelector(".clue-text");
  const status = node.querySelector(".clue-status");

  input.setAttribute("aria-label", `Code for clue ${id}`);
  input.name = `code-${id}`;

  const existing = unlocked.get(id);
  if (existing) {
    node.classList.add("is-unlocked");
    status.textContent = "Unlocked";
    textEl.hidden = false;
    textEl.textContent = existing;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = input.value;
    if (!code.trim()) return;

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
      unlocked.set(id, text);
      saveUnlocked();
      updateProgress();

      node.classList.add("is-unlocked");
      status.textContent = "Unlocked";
      textEl.hidden = false;
      textEl.textContent = text;
      setFeedback(feedback, "", true);
      input.value = "";
    } catch {
      setFeedback(feedback, "That code doesn’t unlock this clue.");
      input.select();
    } finally {
      button.disabled = false;
    }
  });

  return node;
}

function renderAll() {
  const fragment = document.createDocumentFragment();
  for (let id = 1; id <= CLUE_COUNT; id += 1) {
    fragment.appendChild(renderClue(id));
  }
  listEl.replaceChildren(fragment);
  updateProgress();
}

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

    // Drop stale unlocks if encrypted payloads were rebuilt.
    for (const id of [...unlocked.keys()]) {
      if (!cluePayloads.has(id)) unlocked.delete(id);
    }
    saveUnlocked();
    renderAll();
  } catch (error) {
    listEl.innerHTML = `<li class="clue"><p class="clue-feedback">Couldn’t load the hunt. Run <code>npm run build</code> and refresh.</p></li>`;
    console.error(error);
  }
}

init();
