# Scavenger Hunt (Cloudflare Pages)

A static scavenger hunt with a chained clue list. Clue text is **AES-256-GCM encrypted** so reading the page source won’t reveal later clues.

## How it works

1. Edit plaintext clues and codes in `clues.source.json` (gitignored; start from `clues.source.example.json`).
2. Run `npm run build` — this encrypts the chain into `public/clues.enc.json`.
3. Deploy the `public/` folder to Cloudflare.

**Chain:** `#1`’s text starts visible. Entering the code for `#N` unlocks the text for `#N+1`. Entering the last code unlocks the `finale`. So the `text` next to a code is that clue’s text; entering the code reveals the next clue.

Unlocked progress is saved in `localStorage`.

## Local setup

```bash
# Edit codes + clue text
copy clues.source.example.json clues.source.json

npm run build
npm run dev
```

`npm run dev` serves `public/` with Wrangler Pages.

## Cloudflare Pages

### Direct deploy (recommended)

Keeps real clues in local `clues.source.json` (gitignored) and uploads only ciphertext:

```bash
npm install
npx wrangler login
npm run deploy
```

That creates/updates the `scavenger-hunt` Pages project and prints the live URL.

### Git-connected deploy (Workers Builds UI)

Connect the GitHub repo in the Cloudflare dashboard. Because `clues.source.json` is gitignored, commit `public/clues.enc.json` (already in the repo after `npm run build`) and use these settings:

| Setting | Value |
| --- | --- |
| Build command | *(leave empty)* |
| Deploy command | `npx wrangler deploy` |

`wrangler.toml` points `[assets].directory` at `./public`, so that deploy command uploads the static site. No “build output directory” field is needed in this UI.

**Important:** Do not put `clues.source.json` in `public/`. Only `clues.enc.json` (ciphertext) should be public.

## Customizing

In `clues.source.json`:

```json
{
  "title": "Your Hunt Name",
  "subtitle": "Short instructions",
  "finale": "Prize message after the last code",
  "clues": [
    { "id": 1, "code": "YOUR-CODE", "text": "Clue text for this number…" }
  ]
}
```

Use consecutive clue ids starting at `1`. Each `text` belongs to that clue number. Codes are case-insensitive; all whitespace is stripped (punctuation is kept).

After changing clues, rebuild so `public/clues.enc.json` updates. Players may need to clear site data if an old unlock was cached for a rewritten clue.
