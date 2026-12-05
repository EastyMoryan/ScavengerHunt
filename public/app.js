const STORAGE_KEY = "scavenger-hunt-progress-v2";
const CLUE_COUNT = 20;
const FINALE_ID = "finale";

const listEl = document.getElementById("clue-list");
const template = document.getElementById("clue-template");
const titleEl = document.getElementById("hunt-title");
const subtitleEl = document.getElementById("hunt-subtitle");
const progressEl = document.getElementById("progress");

/** @type {{ texts: Map<number, string>, codesUsed: Set<number>, finale: string | null }} */
let progress = loadProgress();
/** @type {Map<number, object>} */
const cluePayloads = new Map();
let kdfConfig = {
  name: "PBKDF2",
  hash: "SHA-256",
  iterations: 210_000,
};
/** @type {Map<number, HTMLElement>} */
const cardNodes = new Map();

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { texts: new Map(), codesUsed: new Set(), finale: null };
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
    };
  } catch {
    return { texts: new Map(), codesUsed: new Set(), finale: null };
  }
}

function saveProgress() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      texts: Object.fromEntries(progress.texts),
      codesUsed: [...progress.codesUsed],
      finale: progress.finale,
    })
  );
}

function updateProgress() {
  const revealed = progress.texts.size;
  if (progress.finale) {
    progressEl.textContent = `${revealed} / ${CLUE_COUNT} clues · finale unlocked`;
  } else {
    progressEl.textContent = `${revealed} / ${CLUE_COUNT} clues unlocked`;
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

  if (id === CLUE_COUNT && finaleEl) {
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

  if (progress.finale && id === CLUE_COUNT) {
    status.textContent = "Complete";
  } else if (codeUsed) {
    status.textContent = "Code used";
  } else if (text) {
    status.textContent = "Unlocked";
  } else {
    status.textContent = "Locked";
  }
}

function revealText(id, text) {
  progress.texts.set(id, text);
  saveProgress();
  updateProgress();
  applyCardState(id);
}

function markCodeUsed(id) {
  progress.codesUsed.add(id);
  saveProgress();
  applyCardState(id);
}

function revealFinale(text) {
  progress.finale = text;
  saveProgress();
  updateProgress();
  applyCardState(CLUE_COUNT);
}

function renderClue(id) {
  const node = template.content.firstElementChild.cloneNode(true);
  node.dataset.id = String(id);
  node.querySelector(".clue-number").textContent = `#${id}`;

  const form = node.querySelector(".clue-form");
  const input = form.querySelector(".code-input");
  const feedback = node.querySelector(".clue-feedback");

  if (id === CLUE_COUNT) {
    const finaleEl = document.createElement("p");
    finaleEl.className = "clue-finale";
    finaleEl.hidden = true;
    node.appendChild(finaleEl);
  }

  input.setAttribute("aria-label", `Code for clue ${id}`);
  input.name = `code-${id}`;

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
        setFeedback(feedback, "Finale unlocked!", true);
      } else {
        const nextId = Number(payload.unlocksId);
        revealText(nextId, text);
        setFeedback(feedback, `Unlocked #${nextId}.`, true);
        cardNodes.get(nextId)?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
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
  for (let id = 1; id <= CLUE_COUNT; id += 1) {
    fragment.appendChild(renderClue(id));
  }
  listEl.replaceChildren(fragment);
  for (let id = 1; id <= CLUE_COUNT; id += 1) {
    applyCardState(id);
  }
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

    if (data.startingClue && !progress.texts.has(1)) {
      progress.texts.set(1, String(data.startingClue));
      saveProgress();
    }

    renderAll();
  } catch (error) {
    listEl.innerHTML = `<li class="clue"><p class="clue-feedback">Couldn’t load the hunt. Run <code>npm run build</code> and refresh.</p></li>`;
    console.error(error);
  }
}

init();
