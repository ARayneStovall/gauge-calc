# gaugeCalc

[![CI](https://github.com/ARayneStovall/gauge-calc/actions/workflows/ci.yml/badge.svg)](https://github.com/ARayneStovall/gauge-calc/actions/workflows/ci.yml)

A tool for knitters: upload a PDF pattern and your actual gauge, get back the same PDF with stitch and row counts recalculated for your gauge — stamped directly over the original numbers. The original number is painted over with a white rectangle and the recalculated one is drawn on top in red, so the original isn't recoverable from the output PDF.

Try it at [gaugecalculator.vercel.app](https://gaugecalculator.vercel.app/). Made by [Abby Rayne Stovall](https://araynestovall.github.io/RaynesPortfolio/).

## How it works

1. **Extraction** — the uploaded PDF's text is pulled out along with each text fragment's position on the page (`pdfjs-dist`).
2. **Parsing** — the raw pattern text is sent to Gemini, which extracts structured data: the pattern's gauge, and each section (ribbing, front panel, sleeve decreases, etc.) with its stitch count, row count, and repeat constraints. If the pattern lists multiple sizes, the size being made is passed through so Gemini extracts counts for that size specifically. The website checks it first, before calling Gemini: if it isn't one of the pattern's sizes, or is left blank, the answer is the list of sizes to choose from. (The command-line scripts skip that check and fall back to a position or the middle size, so one size can be run over every pattern.)
3. **Rescaling** — deterministic math (no LLM involved) converts each section's stitch/row counts from the pattern's gauge to the knitter's actual gauge.
   - **Rounding.** Each count is rounded to the nearest one that fits the section's stitch pattern: a multiple of its repeat, plus the same leftover stitches the pattern's own count has beyond whole repeats (so a flat 2x2 rib written as 4n + 2 stays 4n + 2, and an odd row count stays odd).
   - **Numbers that depend on each other.** A sock's heel, gusset and toe are worked out together instead (`heelTurn.ts`, `toe.ts`): the new heel, instep and picked-up stitches add up to the new gusset total, and decreases land on counts they can actually reach.
4. **Stamping** — the recalculated numbers are drawn back onto the original PDF (`pdf-lib`) at the same position as the original numbers.
   - **Which numbers.** Each number is matched within its own section's text range, so a repeated number (e.g. the same stitch count used in both the front and back panel) only gets replaced within its own section. Within that range, `matchRules.ts` decides which occurrences really are the target:
     - it has to be a whole number (not inside "11", "8.5", "k2tog" or a URL);
     - in a bracketed size list like "56 (64, 72)" it has to sit in the knitter's own size's slot;
     - shaping counts only match in repeat sentences ("N more times", "a total of N", "every Nth round").
   - **Where.** A number's on-page position comes from the widths of the PDF's own glyphs (`stampLayout.ts`), so it stays accurate in dense multi-size lists like "(192) 204 (218)".
   - **How it looks.** The white box covers only the old digits, leaving the brackets, commas and other sizes beside them readable, and a new number too wide for the space is drawn slightly smaller. An optional manual x-offset nudge is available for fine-tuning.

## How accuracy is measured

Three numbers, measured 2026-12-17 with fresh Gemini parses (`npm run score -- --repeat 3`; 75 of 78 runs, 3 lost to Gemini "high demand" errors). The stamp figure was re-scored on 2026-12-29 from the same parses:

| What | How it's checked | Result |
|---|---|---|
| Parsing | Each of 26 sample patterns parsed 3 times and compared with a hand-checked answer key (gauge; each section's stitch count, row count and repeats) | 77.7% of checks right: 93.4% of sections found, 80.2% of numbers right in the sections found |
| Stamps | 23 hand-checked keys (21 patterns, 596 numbers and notes) list what every number on the stamped PDF should become | 95.8% (1,641 of 1,707 across all runs) |
| Patterns without a module | 17 knitting patterns with a readable size list and no module, middle size, knitter's gauge 10% tighter | 46% of numbers in size lists changed (162 of 350); the rest left as printed and listed on the results page |

Stamps score higher than parsing because the pattern modules read their numbers from the PDF's text and work them out together, so a wrong count from Gemini rarely reaches the page. That figure is still a best case, since the code was built with the keyed patterns in front of it. All the misses are on two of them: a dog sweater that lost code written only for it, so the rules that remain apply to patterns in general, and a sock toe the app gets wrong. The third row is the honest picture for a new pattern. It counts what changed, not whether each change was right, and some of those patterns were used to tune the general rules. The general rules only change a number when the numbers around it add up, so what's left is mostly numbers the code didn't risk changing.

To check these figures yourself, or measure accuracy on patterns of your own, see [docs/checking-accuracy.md](docs/checking-accuracy.md).

An experiment in checking a pattern's arithmetic row by row, including what it could and couldn't catch and why, is written up in [docs/row-simulator.md](docs/row-simulator.md).

The answer keys and stamp keys are in `evalData/`, a separate private repo that's gitignored here, because the files quote the patterns and the designers hold the copyright. Saved parses and scores go in `scoreRuns/` and `testRuns/`, also gitignored. [docs/development.md](docs/development.md) explains each.

The unit tests run on every pull request and every push to main. For a change that shouldn't move anything, every stamp from 312 sample runs and 46 new-pattern runs is compared before and after, and must match.

## Known limitations

- **Patterns without a module leave many numbers as printed.** Garments whose numbers depend on each other (yokes, raglans, socks, vests) are handled by a pattern module in `src/patterns/` that works them out together. On any other pattern, general rules change section counts, shaping, part lists ("Back: 60 sts, each front: 30") and underarm cast-ons only where the printed numbers add up, and leave the rest as printed rather than risk a pattern that doesn't knit. The results page lists every number in a size list that wasn't changed. See "How accuracy is measured" for how many that is.
- **Open-ended shaping isn't rescaled.** `fitShaping()` (`rescale.ts`) rescales "every Nth row, M times" so it lands on the stamped end count, and adds a note when no single spacing fits. A phase written as "until 8 sts remain" has no count to stamp, and a phase whose own numbers don't add up is left as printed.
- **Size-slot matching needs a size list it can read.** Without one, a count can land on another size's number. Lists that cover only some sizes ("Sizes 1, 3, 6 only:") aren't stamped. When the code is unsure, the original number stays.
- **Manual-check warnings are best-effort.** In addition to unrescaled size-list values, the results page flags likely count-like numbers outside size lists for the knitter to check. The scan can include false positives, and it can still miss a count whose wording is ambiguous or whose section is hard to read. A rough suggestion scales one number at a time, so it may not add up with the numbers around it.
- **Rare stamping slips.** A count repeated in the designer's own worked-out math can be stamped twice, the white box can clip a bracket pressed against a number, and italic text can leave a sliver of the old number.
- **Parsing isn't deterministic.** Gemini (`gemini-3.5-flash-lite`, temperature 0) can return different values, or drop a section, between identical calls. `npm run test:patterns -- --repeat N` shows how consistent one pattern is.
- **Knitting only, and only PDFs with text.** The site refuses a crochet pattern (`patternCheck.ts`: crochet stitches like sc and dc outnumber knitting words, or it's Tunisian crochet; a knitting pattern with a crochet edging still goes through) and a scanned PDF with no text to read, with a message saying why. A toe-up sock's cast-on is only rescaled in its own module.

## Stack

- **Backend**: Node.js + TypeScript, Express, `pdfjs-dist` (extraction), `pdf-lib` (stamping), Google Gen AI SDK (`@google/genai`) with Zod structured outputs for parsing pattern text. Parsing was first built on Claude and moved to Gemini for its free tier, which made it less consistent from run to run.
- **Frontend**: React + TypeScript (Vite).

## Running locally

You'll need **Node 24** (the version in `.node-version`; `pdfjs-dist` needs 22.13 or later) and a **Gemini API key** from [Google AI Studio](https://aistudio.google.com/app/apikey). Check your Node version with `node --version`; it should print `v24.x`. A database is optional and isn't needed to run the app locally.

From the repository root, create a `.env` file with your key:

```
GEMINI_API_KEY=your-key-here
```

`.env` is gitignored; don't commit your key. A `GEMINI_API_KEY` already set in your shell takes priority over the value in `.env`.

**1. Start the backend.** In a terminal at the repository root, run:

```
npm install
npm run build
npm start
```

Leave it running; by default the API is at `http://localhost:3001`. (`npm run build` compiles `src/` into `dist/`; re-run it after editing backend source, or use your editor's TS watch/build task instead.)

**2. Start the frontend.** Open a second terminal at the repository root and run:

```
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. The development frontend connects to the backend at `http://localhost:3001` by default. Upload a text-based knitting pattern PDF under 20MB, enter your stitches and rows per 4 inches, and choose the size you're making. For a one-size pattern, leave the size blank. Review the results before knitting.

The unit tests don't need a Gemini key or a database: run `npm test` from the repository root. Frontend checks are in [CONTRIBUTING.md](CONTRIBUTING.md). (`stampDx`, a manual x-offset nudge for fine-tuning stamp position, is a backend/CLI-only knob — see [Testing against sample patterns](docs/development.md#testing-against-sample-patterns) — not exposed in the UI.)

## Deploying

The frontend (static) and backend (needs a running Node process + your Gemini API key kept secret) are hosted separately, both on free tiers.

**Backend — [Render](https://render.com):**
1. New → Blueprint, connect this repo. Render will read `render.yaml` and set up the build (`npm install --include=dev && npm run build`) and start (`node dist/server.js`) commands automatically.
2. When prompted for env vars, set `GEMINI_API_KEY` (required), `DATABASE_URL` (optional, see "Recording runs") and `FRONTEND_ORIGIN` (optional — the deployed frontend's URL, once you have it, to restrict CORS instead of allowing any origin). When set, CORS also automatically allows any Vercel preview URL for this same project (matched by a `gaugecalculator-*.vercel.app` pattern in `server.ts`) so preview deployments can hit the same shared backend — update that pattern if you rename the Vercel project.
3. Note the resulting service URL (`https://<name>.onrender.com`) — the frontend needs it.

Free tier caveats: the service spins down after inactivity, so the first request after idle time takes 10–30s to wake up before PDF processing even starts; uploads are also capped at 20MB (`server.ts`), since the whole file is buffered into memory before processing.

**Frontend — [Vercel](https://vercel.com):**
1. New Project, import this repo, set **Root Directory** to `frontend`. Vercel auto-detects the Vite build.
2. Add env var `VITE_API_URL` set to the Render backend URL from above.
3. Deploy. Vite only bakes in vars prefixed `VITE_` at build time, so if you change `VITE_API_URL` later you'll need to redeploy the frontend, not just the backend.

## Recording runs

To find and fix mistakes on real patterns, each recalculation is recorded in Postgres (Neon), one row per upload in the `runs` table (`db/migrations/001_runs.sql`, written by `src/db/runs.ts`). It is optional: without `DATABASE_URL` nothing is recorded, which is how local runs and the unit tests behave.

- **Kept:** the outcome (done, refused, bad gauge, unknown size, overloaded, failed), how long it took, the knitter's gauge and size, a fingerprint of the PDF (its SHA-256 and size, so repeat uploads group together), the LLM used, the counts of changes, missed numbers and notes, and the numbers themselves.
- **Never kept:** the PDF. A failed run keeps the error's name only, since its message could quote the pattern.
- **Cleared after 90 days:** the stored results include the pattern's own sentences around changed and size-list-missed numbers. Broad manual-review suggestions shown on the results page are not stored. `purgeOldText` in `runs.ts` sets the stored results column to null, once on start-up and then daily. The stored numbers stay.

The site's privacy note says all this too (`frontend/index.html`). Change one, change the other.

To use it, create a Neon project and put its pooled connection string in `.env` as `DATABASE_URL`. Use a development branch, not production. Put the direct (unpooled) one as `DATABASE_URL_UNPOOLED`, then run:

```
npm run db:migrate
```

It applies each file in `db/migrations/` once, in name order, and records them in `schema_migrations`. On Render, set `DATABASE_URL` to the production branch's pooled string. CI tests the record against a throwaway Postgres.

## Development

The backend is in `src/` and the React page in `frontend/`. `npm test` builds and runs the unit tests with no LLM calls, and CI runs them on every pull request and push to main, along with the frontend's lint, tests and build.

[docs/development.md](docs/development.md) has the rest: what each file in `src/` does, how to run the scripts against sample patterns, and how the accuracy scores are made. To check the accuracy figures above on patterns of your own, see [docs/checking-accuracy.md](docs/checking-accuracy.md).

To help out, see [CONTRIBUTING.md](CONTRIBUTING.md).
