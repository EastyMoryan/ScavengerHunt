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
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
}

async function encryptClue(code, text) {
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

if (!Array.isArray(source.clues) || source.clues.length !== 20) {
  throw new Error("clues.source.json must contain exactly 20 clues.");
}

const ids = new Set();
const encryptedClues = [];

for (const clue of source.clues) {
  if (!Number.isInteger(clue.id) || clue.id < 1 || clue.id > 20) {
    throw new Error(`Invalid clue id: ${clue.id}`);
  }
  if (ids.has(clue.id)) {
    throw new Error(`Duplicate clue id: ${clue.id}`);
  }
  if (!clue.code || !String(clue.code).trim()) {
    throw new Error(`Clue #${clue.id} is missing a code.`);
  }
  if (!clue.text || !String(clue.text).trim()) {
    throw new Error(`Clue #${clue.id} is missing text.`);
  }

  ids.add(clue.id);
  const payload = await encryptClue(String(clue.code), String(clue.text));
  encryptedClues.push({ id: clue.id, ...payload });
}

encryptedClues.sort((a, b) => a.id - b.id);

const output = {
  title: source.title || "The Hunt",
  subtitle: source.subtitle || "Enter each code to unlock the next clue.",
  kdf: {
    name: "PBKDF2",
    hash: "SHA-256",
    iterations: PBKDF2_ITERATIONS,
  },
  clues: encryptedClues,
};

await writeFile(outPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
console.log(`Encrypted ${encryptedClues.length} clues → public/clues.enc.json`);
