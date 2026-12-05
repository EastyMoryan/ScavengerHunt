# Scavenger Hunt (Cloudflare Pages)

A static 20-clue scavenger hunt. Each clue is **AES-256-GCM encrypted** with a code. Only ciphertext ships in the deployed site, so reading the page source won’t reveal the clues.

## How it works

1. Edit plaintext clues and codes in `clues.source.json` (gitignored; start from `clues.source.example.json`).
2. Run `npm run build` — this encrypts every clue into `public/clues.enc.json`.
3. Deploy the `public/` folder to Cloudflare Pages.

On the page, each `#1`–`#20` has a code box. The correct code derives a key (PBKDF2, 210k iterations) and decrypts that clue in the browser. Unlocked clues stay saved in `localStorage`.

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

### Git-connected deploy (optional)

Connect the GitHub repo in the Cloudflare dashboard. Because `clues.source.json` is gitignored, use one of these:

1. **Commit encrypted output** — run `npm run build` locally, commit `public/clues.enc.json`, and set Cloudflare build to `exit 0` (or leave build empty) with output directory `public`.
2. **Private repo with source committed** — stop gitignoring `clues.source.json`, then use:

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Build output directory | `public` |
| Root | repository root |

**Important:** Do not put `clues.source.json` in `public/`. Only `clues.enc.json` (ciphertext) should be public.

## Customizing

In `clues.source.json`:

```json
{
  "title": "Your Hunt Name",
  "subtitle": "Short instructions",
  "clues": [
    { "id": 1, "code": "YOUR-CODE", "text": "Where to look next…" }
  ]
}
```

Use 20 clues with ids `1`–`20`. Codes are case-sensitive and trimmed only at the ends.

After changing clues, rebuild so `public/clues.enc.json` updates. Players may need to clear site data if an old unlock was cached for a rewritten clue.
