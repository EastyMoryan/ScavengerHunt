import { webcrypto } from "node:crypto";
import { readFile, writeFile, copyFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const crypto = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const sourcePath = join(root, "clues.source.json");
const examplePath = join(root, "clues.source.example.json");
const outPath = join(root, "public", "clues.enc.json");

const PBKDF2_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function toBase64(buffer) {
  return Buffer.from(buffer).toString("base64");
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
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
}

async function encryptText(code, text) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(code, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(text)
  );

  return {
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertext),
  };
}

async function loadSource() {
  try {
    await access(sourcePath);
    return JSON.parse(await readFile(sourcePath, "utf8"));
  } catch {
    console.warn("clues.source.json not found — copying from example.");
    await copyFile(examplePath, sourcePath);
    return JSON.parse(await readFile(sourcePath, "utf8"));
  }
}

const source = await loadSource();

if (!Array.isArray(source.clues) || source.clues.length < 1) {
  throw new Error("clues.source.json must contain at least one clue.");
}

const clueCount = source.clues.length;
const byId = new Map();
for (const clue of source.clues) {
  if (!Number.isInteger(clue.id) || clue.id < 1 || clue.id > clueCount) {
    throw new Error(`Invalid clue id: ${clue.id}`);
  }
  if (byId.has(clue.id)) {
    throw new Error(`Duplicate clue id: ${clue.id}`);
  }
  if (!clue.code || !normalizeCode(clue.code)) {
    throw new Error(`Clue #${clue.id} is missing a code.`);
  }
  if (!clue.text || !String(clue.text).trim()) {
    throw new Error(`Clue #${clue.id} is missing text.`);
  }
  if (clue.hints !== undefined && !Array.isArray(clue.hints)) {
    throw new Error(`Clue #${clue.id} hints must be an array of strings.`);
  }
  byId.set(clue.id, clue);
}

/** Hints are shown in order; hint i opens i × 10 minutes after the clue unlocks. */
const hints = {};
for (const clue of source.clues) {
  const list = (clue.hints ?? [])
    .map((hint) => String(hint).trim())
    .filter(Boolean);
  if (list.length) hints[clue.id] = list;
}

for (let id = 1; id <= clueCount; id += 1) {
  if (!byId.has(id)) {
    throw new Error(`Missing clue id: ${id}`);
  }
}

const finale =
  (source.finale && String(source.finale).trim()) ||
  "You found them all — claim your prize!";

/**
 * Chain model:
 * - text for #N is the clue for #N (shown on card #N)
 * - #1 text starts visible (plaintext)
 * - entering code for #N unlocks text for #(N+1)
 * - entering the last code unlocks finale
 */
const encryptedClues = [];

for (let id = 1; id < clueCount; id += 1) {
  const current = byId.get(id);
  const next = byId.get(id + 1);
  const payload = await encryptText(current.code, String(next.text));
  encryptedClues.push({
    id,
    unlocksId: id + 1,
    ...payload,
  });
}

const last = byId.get(clueCount);
const finalePayload = await encryptText(last.code, finale);
encryptedClues.push({
  id: clueCount,
  unlocksId: "finale",
  ...finalePayload,
});

const output = {
  title: source.title || "Ritualistic Hunt",
  subtitle: source.subtitle || "Enter each code to unlock the next clue.",
  startingClue: String(byId.get(1).text),
  hints,
  kdf: {
    name: "PBKDF2",
    hash: "SHA-256",
    iterations: PBKDF2_ITERATIONS,
  },
  clues: encryptedClues,
};

await writeFile(outPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
console.log(
  `Encrypted ${clueCount}-clue chain: #1 starts open; each code unlocks the next → public/clues.enc.json`
);
