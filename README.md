# gaugeCalc

[![CI](https://github.com/ARayneStovall/gauge-calc/actions/workflows/ci.yml/badge.svg)](https://github.com/ARayneStovall/gauge-calc/actions/workflows/ci.yml)

A tool for knitters: upload a PDF pattern and your actual gauge, get back the same PDF with stitch and row counts recalculated for your gauge — stamped directly over the original numbers. The original number is painted over with a white rectangle and the recalculated one is drawn on top in red, so the original isn't recoverable from the output PDF.

Try it at [gaugecalculator.vercel.app](https://gaugecalculator.vercel.app/). Made by [Abby Rayne Stovall](https://araynestovall.github.io/RaynesPortfolio/).

## How it works

1. **Extraction** — the uploaded PDF's text is pulled out along with each text fragment's position on the page (`pdfjs-dist`).
2. **Parsing** — the raw pattern text is sent to Gemini, which extracts structured data: the pattern's gauge, and each section (ribbing, front panel, sleeve decreases, etc.) with its stitch count, row count, and repeat constraints. If the pattern lists multiple sizes, the size being made is passed through so Gemini extracts counts for that size specifically. The website checks it first, before calling Gemini: if it isn't one of the pattern's sizes, or is left blank, the answer is the list of sizes to choose from. (The command-line scripts skip that check and fall back to a position or the middle size, so one size can be run over every pattern.)
3. **Rescaling** — deterministic math (no LLM involved) converts each section's stitch/row counts from the pattern's gauge to the knitter's actual gauge, then rounds to the nearest count that fits the section's stitch pattern: a multiple of its repeat, plus the same leftover stitches the pattern's own count has beyond whole repeats (so a flat 2x2 rib written as 4n + 2 stays 4n + 2, and an odd row count stays odd). A sock's heel, gusset and toe are worked out together instead (`heelTurn.ts`, `toe.ts`), because their numbers depend on each other: the new heel, instep and picked-up stitches add up to the new gusset total, and decreases land on counts they can actually reach.
4. **Stamping** — the recalculated numbers are drawn back onto the original PDF (`pdf-lib`) at the same position as the original numbers. Each number is matched within its own section's text range, so a repeated number (e.g. the same stitch count used in both the front and back panel) only gets replaced within its own section. Within that range, `matchRules.ts` decides which occurrences really are the target: it has to be a whole number (not inside "11", "8.5", "k2tog" or a URL); in a bracketed size list like "56 (64, 72)" it has to sit in the knitter's own size's slot; and shaping counts only match in repeat sentences ("N more times", "a total of N", "every Nth round"). A number's on-page position comes from the widths of the PDF's own glyphs (`stampLayout.ts`), so it stays accurate in dense multi-size lists like "(192) 204 (218)". The white box covers only the old digits, leaving the brackets, commas and other sizes beside them readable, and a new number too wide for the space is drawn slightly smaller. An optional manual x-offset nudge is available for fine-tuning.

## How accuracy is measured

Three numbers, measured 2026-12-17 with fresh Gemini parses (`npm run score -- --repeat 3`; 75 of 78 runs, 3 lost to Gemini "high demand" errors):

| What | How it's checked | Result |
|---|---|---|
| Parsing | Each of 26 sample patterns parsed 3 times and compared with a hand-checked answer key (gauge; each section's stitch count, row count and repeats) | 77.7% of checks right: 93.4% of sections found, 80.2% of numbers right in the sections found |
| Stamps | 23 hand-checked keys (21 patterns, 596 numbers and notes) list what every number on the stamped PDF should become | 100% (1,707 of 1,707 across all runs) |
| Patterns without a module | 17 knitting patterns with a readable size list and no module, middle size, knitter's gauge 10% tighter | 46% of numbers in size lists changed (162 of 350); the rest left as printed and listed on the results page |

Stamps score higher than parsing because the pattern modules read their numbers from the PDF's text and work them out together, so a wrong count from Gemini rarely reaches the page. That figure is a best case: every keyed pattern has a module built from that pattern. The third row is the honest picture for a new pattern. It counts what changed, not whether each change was right, and some of those patterns were used to tune the general rules. The general rules only change a number when the numbers around it add up, so what's left is mostly numbers the code didn't risk changing.

To check these figures yourself, or measure accuracy on patterns of your own, see [docs/checking-accuracy.md](docs/checking-accuracy.md).

The unit tests run on every pull request and every push to main. For a change that shouldn't move anything, every stamp from 312 sample runs and 46 new-pattern runs is compared before and after, and must match.

## Known limitations

- **Patterns without a module leave many numbers as printed.** Garments whose numbers depend on each other (yokes, raglans, socks, vests) are handled by a pattern module in `src/patterns/` that works them out together. On any other pattern, general rules change section counts, shaping, part lists ("Back: 60 sts, each front: 30") and underarm cast-ons only where the printed numbers add up, and leave the rest as printed rather than risk a pattern that doesn't knit. The results page lists every number in a size list that wasn't changed. See "How accuracy is measured" for how many that is.
- **Open-ended shaping isn't rescaled.** `fitShaping()` (`rescale.ts`) rescales "every Nth row, M times" so it lands on the stamped end count, and adds a note when no single spacing fits. A phase written as "until 8 sts remain" has no count to stamp, and a phase whose own numbers don't add up is left as printed.
- **Size-slot matching needs a size list it can read.** Without one, a count can land on another size's number. Lists that cover only some sizes ("Sizes 1, 3, 6 only:") aren't stamped. When the code is unsure, the original number stays.
- **The missed-number check only covers size lists.** A number printed once for every size ("work 20 rounds") isn't checked. Its suggestions scale one number at a time, so they may not add up with the numbers around them.
- **Rare stamping slips.** A count repeated in the designer's own worked-out math can be stamped twice, the white box can clip a bracket pressed against a number, and italic text can leave a sliver of the old number.
- **Parsing isn't deterministic.** Gemini (`gemini-3.5-flash-lite`, temperature 0) can return different values, or drop a section, between identical calls. `npm run test:patterns -- --repeat N` shows how consistent one pattern is.
- **Knitting only, and only PDFs with text.** The site refuses a crochet pattern (`patternCheck.ts`: crochet stitches like sc and dc outnumber knitting words, or it's Tunisian crochet; a knitting pattern with a crochet edging still goes through) and a scanned PDF with no text to read, with a message saying why. A toe-up sock's cast-on is only rescaled in its own module.

## Stack

- **Backend**: Node.js + TypeScript, Express, `pdfjs-dist` (extraction), `pdf-lib` (stamping), Google Gen AI SDK (`@google/genai`) with Zod structured outputs for parsing pattern text. Parsing was first built on Claude and moved to Gemini for its free tier, which made it less consistent from run to run.
- **Frontend**: React + TypeScript (Vite).

## Running locally

You'll need a Gemini API key. Put it in a `.env` file in the project root (gitignored) as `GEMINI_API_KEY=...`; the server and every script load it from there. A `GEMINI_API_KEY` already set in your environment takes priority over the file.

You'll also need Node 24 (the version in `.node-version`; `pdfjs-dist` needs 22.13 or later).

**Backend:**
```
npm install
npm run build
npm start
```
Runs on `http://localhost:3001`. (`npm run build` compiles `src/` into `dist/`; re-run it after editing backend source, or use your editor's TS watch/build task instead.)

**Frontend** (separate terminal):
```
cd frontend
npm install
npm run dev
```
Runs on `http://localhost:5173`.

With both running, open the frontend in your browser, upload a pattern PDF, enter your gauge and the size you're making (blank is fine for a one-size pattern), and download the recalculated version. (`stampDx`, a manual x-offset nudge for fine-tuning stamp position, is a backend/CLI-only knob — see [Testing against sample patterns](#testing-against-sample-patterns) — not exposed in the UI.)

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
- **Cleared after 90 days:** the results exactly as the results page got them, which include the pattern's own sentences around each number. `purgeOldText` in `runs.ts` sets that column to null, once on start-up and then daily. The numbers stay.

The site's privacy note says all this too (`frontend/index.html`). Change one, change the other.

To use it, create a Neon project and put its pooled connection string in `.env` as `DATABASE_URL`. Use a development branch, not production. Put the direct (unpooled) one as `DATABASE_URL_UNPOOLED`, then run:

```
npm run db:migrate
```

It applies each file in `db/migrations/` once, in name order, and records them in `schema_migrations`. On Render, set `DATABASE_URL` to the production branch's pooled string. CI tests the record against a throwaway Postgres.

## Project structure

The backend's TypeScript is in `src/`, with each unit test beside the file it tests. `npm run build` compiles it to `dist/`.

- `src/server.ts`: the Express API. `/api/sizes` lists a pattern's sizes as soon as it's chosen, and `/api/rescale` returns the stamped PDF. Sent `withResults=1`, it returns a multipart reply with the PDF and a summary for the results page (each change in the pattern's own words, the notes, and the numbers left at the pattern's gauge, with a rough count where one is safe), and knitter messages as JSON.
- `src/types.ts`: the parse, the sections as the pipeline works on them, and the numbers to stamp.

**`src/pipeline/`: reading the PDF and drawing on it**
- `extractStampText.ts`: the core pipeline, in order. `alignSections` runs each stage below on the parse, and `stampPattern` draws the new numbers onto the PDF and returns it with a list of every number and note drawn on it. `extractAndStamp` returns just the PDF, and `extractStampDiagnostics` just the numbers. The server and scripts import from here.
- `pdfText.ts`: reads the PDF's text and where each piece sits on the page.
- `parse.ts`: sends the text to the LLM, checks the parse, and keeps only row counts the pattern prints. Also reads the pattern's sizes.
- `patternCheck.ts`: refuses a PDF the site can't recalculate: no text to read (usually a scan), or a crochet pattern.
- `sectionRanges.ts`: where each section's text starts and ends.
- `shaping.ts`: periodic shaping in each section, fitted to the new gauge, with its end carried into the sections worked on the same count.
- `sockTargets.ts`: heel flaps, heel turns, gussets and toes.
- `ribbedEdges.ts`: ribbing worked over the first and last stitches of a round and bound off, and the flat piece decreased from what's left (Edinburgh).
- `printedNumbers.ts`: small helpers the stages share for finding a number where the pattern prints it.
- `loneTotals.ts`: a total built from a start and some repeats, when nothing else works it out. The pattern's own size lists show how they're related (total = start + a number + a number x repeats, the same in every size), so the start and repeats follow the gauge and the total lands where they take it. If no relation holds in every size, the total is left as printed and listed as missed.
- `repeatSteps.ts`: a start, the repeats that change it and the total they make ("Cast on 72 (80) sts ... a total of 18 (20) times ... 396 (440) sts"), worked out together by the same size-list relation, so the repeat count follows its total.
- `itemStamps.ts`: which piece of text on the page each new number replaces.
- `results.ts`: the results the server sends back, and `describeResults` for the results page.
- `stampLayout.ts`: where a new number or note goes on the page.

**`src/rules/`: the general rules, for any pattern**
- `rescale.ts`: gauge rescaling and rounding to a whole repeat.
- `matchRules.ts`: which places a number appears in the text count as a match (whole numbers, size-list slots, repeat sentences for shaping).
- `resolveSize.ts`: finds the pattern's size list and where the knitter's size sits in it.
- `rowRepeats.ts`: checks a stitch pattern's row repeat against what the pattern prints, and rescales spelled-out repeats ("nineteen more times").
- `numberWords.ts`: reads and writes numbers spelled as words ("nineteen").
- `partCounts.ts`: lists of how a total is split between parts ("Back: 102 sts, Sleeves: 68 sts each"), split again from the new total so they still add up.
- `underarm.ts`: where a top-down sweater splits into body and sleeves, the held sleeves, underarm cast-ons and pick-ups, worked out together.
- `missedNumbers.ts`: after stamping, lists the numbers for the knitter's size that are still at the pattern's gauge, with a rough suggestion for plain stitch counts. `stampPattern` returns them as `missed`.

**`src/patterns/`: shapes whose numbers only work together.** Each checks the pattern's own arithmetic first and leaves it to the general rules if it doesn't add up.
- `yoke.ts`: `findYoke` tries each whole-garment module below. It also covers round yokes, cardigans and V-necks itself, with `vNeckYoke.ts`. `placements.ts` has the helpers they share.
- `heelTurn.ts`, `toe.ts`, `cuffPanel.ts`: sock heels, gussets and toes, and a panel down the front of a sock (RYE), kept in the middle of the top of the foot.
- `toeUpSock.ts`: socks knit from the toe up with a short-row heel (Utsubo).
- `armHoles.ts`: arm holes cast on in a round, and the numbers to stamp for them.
- `splitBody.ts`: tops worked from the hem and split in half under the arms (Maddy).
- `collarYoke.ts`: cardigans picked up from a garter collar (Harvest, up to adult L). If the yoke would come out too shallow, or its start too far from the pattern's width, it can leave out the fast increase rows and add a note.
- `hatCrown.ts`: one-size hats closed with a square crown (My Baker's Hat).
- `measuredRaglan.ts`: one-size raglans whose yoke is knit to a length (Roomy Raglan).
- `ribRaglan.ts`: raglans in k2, p2 rib from neck to hem (Copper Crest), chosen so the rib never breaks.
- `chartYoke.ts`: round yokes worked from a chart (Lavender Field).
- `shortRowRaglan.ts`: raglans with short rows at the back neck (Real Easy Raglan).
- `setupRaglan.ts`: raglans whose first round sets up the parts (Summer Lotus).
- `slitHemRaglan.ts`: raglans from a ribbed collar down to slit hems (Umber Cloud).
- `flatVest.ts`: vests knit flat from the shoulders (See My Vest).
- `vNeckTank.ts`: tanks knit bottom up in two halves (Tip Top Tank).

**`src/llm/`: reading the pattern with an LLM**
- `promptingGemini.ts`: sends pattern text to Gemini and returns structured gauge and section data. `promptingClaude.ts` does the same with Claude (`LLM_PROVIDER=claude`).
- `promptShared.ts`: the schema and system prompt both use.
- `loadEnv.ts`: loads `.env`.

**`src/db/`: the run record**
- `runs.ts`: records each recalculation in Postgres (see "Recording runs"). `db/migrations/` holds the table, applied by `npm run db:migrate`.

**`src/scoring/`: measuring accuracy**
- `stampScore.ts`: compares what was stamped with a checked stamp key, for `npm run score`.
- `savedParses.ts`: finds the parses saved in a `scoreRuns/` or `testRuns/` folder, by pattern and size.

**Elsewhere**
- `frontend/`: the React upload form and results page.
- `scripts/`: command-line tools for testing against the sample pattern PDFs without the UI (see below).

## Unit tests

```
npm test
```
Builds, then runs every `*.test.ts` with Node's built-in test runner. These cover the deterministic code (rescaling, matching, sizes, layout) with no LLM calls. CI (`.github/workflows/ci.yml`) runs them on every pull request and push to main, along with the frontend's lint, tests and build.

## Testing against sample patterns

The scripts below run real pattern PDFs through the pipeline outside the UI. The PDFs aren't in this repo: they're published by their designers (most are free to download), and the copyright is theirs. Keep your own copies in a folder named `gaugeCalcPatterns/` beside the main checkout (every worktree finds that one), or name another folder with `SAMPLE_PATTERNS_DIR=...` in `.env`: a full path, one starting with `~`, or one relative to the repo root. The scripts read it through `scripts/sampleDir.mjs`. If it's missing, the scripts that run every pattern (batch, validate, test:patterns, stamp-key, eval:dataset) stop with a message; `npm run score` warns and scores the parses without the stamps, and `inspect_output.mjs` skips each PDF it can't find. The scripts that run every pattern use only the PDFs at the top of the folder (the patterns with a module); `npm run score` also finds an answer key's PDF in a subfolder, such as `unbuilt/`. Outputs go to `output/` and `diagnostics/` (both gitignored).

```
npm run batch -- --sts 20 --row 28 --preferredSize 3 --stampDx 0
```
Runs `extractAndStamp` over every PDF in the sample pattern folder, writing stamped copies to `output/`.

```
npm run validate -- --sts 20 --row 28 --preferredSize 3
```
Runs `extractStampDiagnostics` over every sample PDF and writes per-file match/position data (section, original/rescaled number, page, computed offsets) to `diagnostics/`, without touching the PDFs.

```
npm run test:patterns
npm run test:patterns -- --files "Bow Pop Mittens,Petty_Harbour" --sts 20 --row 28 --preferredSize 3 --repeat 3
npm run test:patterns -- --config myOtherConfig.json
npm run test:patterns -- --clean
```
Runs one or more specific patterns (matched by exact or partial filename) with your own gauge/size/offset, `--repeat N` times each. Reads `test.config.json` at the repo root by default (edit it directly instead of typing flags every time — see below), or point at a different file with `--config`; any CLI flag passed overrides the config for that run. When `repeat` is greater than 1, it also diffs each section's original/rescaled numbers across runs and flags any that differ — since `prompting()` hits Gemini fresh every call (see the non-determinism note above), this is how to check whether a given pattern parses consistently before trusting a one-off result.

`test.config.json` is gitignored (so your own local tweaks — testing one file at a time, adjusting repeat counts, etc. — never show up as diffs). Copy `test.config.example.json` to `test.config.json` to get started; the example file tracks the full sample-pattern set and is what should get updated if the actual defaults need to change.

Each invocation writes to its own folder named `<date>-<run number>` (e.g. `testRuns/2026-07-26-01/`, then `-02` for the next run that same day, and so on) — every file tested in that invocation shares it, so successive test runs build up a history instead of overwriting each other. Inside, each file gets its own subfolder (`run-N-parse.json` with the LLM's parse and `run-N-diagnostics.json` per repeat, `run-1-stamped.pdf` for the first run — pass `stampEveryRun: true` to write one for every repeat). The diagnostics and stamped PDF for a run both come from that one saved parse, and passing it back as the `parsed` argument of `extractStampDiagnostics`/`extractAndStamp` replays the run without calling the LLM again; `testRuns/<date>-<run number>/summary.json` gives the full per-file overview for that invocation, and `testRuns/<date>-<run number>/inconsistencies.txt` is a flat, quick-scan list of every inconsistency found across every file tested (skip straight to this one instead of digging through each file's own summary). `--clean` wipes the whole `testRuns/` folder if you want to clear the history out (and resets the run number back to 01). `testRuns/` is gitignored.

`test.config.json` accepts:
```json
{
  "sts": 20,
  "row": 28,
  "preferredSize": "3",
  "stampDx": 0,
  "repeat": 1,
  "stampEveryRun": false,
  "files": null
}
```
`files: null` tests every sample pattern with the settings above. To test specific patterns, list their names in `files`; to give one of them different settings, add an entry under `overrides` keyed by that same name (only the fields you name there override the top-level settings, everything else is inherited):
```json
"files": ["Bow Pop Mittens", "Petty_Harbour"],
"overrides": {
  "Petty_Harbour": { "sts": 22, "row": 30, "repeat": 5 }
}
```

```
node scripts/inspect_output.mjs
```
Compares each stamped PDF in `output/` against its original in the sample pattern folder, page by page, reporting which numeric tokens are new and cross-checking them against the corresponding `diagnostics/` file's expected rescaled values.

## Running the scores

`test:patterns` checks whether repeat runs agree with each other. `npm run score` checks whether a parse is actually right, by comparing it to the hand-reviewed answer key in `evalData/raw/` (every file with `"reviewed": true`). Use it to compare prompt or model changes by one number.

```
npm run score                          # parse every reviewed pattern once and score it
npm run score -- --repeat 3            # parse each 3 times (parsing isn't deterministic)
npm run score -- --files "Hat,Petty"   # only these patterns (exact or partial name)
npm run score -- --from scoreRuns/2026-11-24-01   # re-score saved parses, no LLM calls
```

Each parse is scored on a list of checks, one point each: the three gauge fields; for every section in the answer key, whether it was found plus its `stitch_count`, `row_count`, `repeat_multiple` and `row_repeat_multiple` (a missed section loses all five); and one lost point for every extra section the answer key doesn't have. Sections are paired by name, so "Sleeves" and "Sleeves (make 2)" still match. Row counts follow the app's row-count rule (below) on both sides before they're compared, so a total that's never printed, or a 0 against a 1, isn't counted as a mistake. The report gives overall accuracy plus three numbers that separate the kinds of failure: sections found, extra sections, and numbers right within the sections it found. Shaping phases aren't scored, because the answer key predates them.

Live runs save each parse to `scoreRuns/<date>-<run number>/` (gitignored) with `score.txt`, `mistakes.txt` (every wrong answer, by file) and `report.json`. `--from` also accepts a `testRuns/` folder, skipping any file that was parsed at a different size than the answer key's, and writes `rescore-score.txt` and `rescore-mistakes.txt` beside the parses.

**Stamps.** A parse can score well and still leave numbers unstamped, so the report also has a separate "Stamps right" figure for what ends up on the PDF. It stamps each pattern that has a key in `evalData/stamps/` at the key's size and gauge, then compares every changed number and note: right, wrong, missing, or extra (changed when it should have stayed; costs a point). If the key's size isn't the answer key's, live runs make extra parses at that size. The stamp figure isn't part of overall accuracy, so older scores stay comparable.

To make a key, draft it from a saved parse and check it by hand:

```
npm run stamp-key -- --file Petty --size S --sts 20 --row 28 --from testRuns/2026-12-12-06
```

It lists every number that changes. Work out what each should be from the pattern, not from the draft, fix any that are wrong, add any that are missing, and set `"approved": true`. If a number shouldn't change, don't delete it: set `to` to the number it already is (or a note's `text` to `""`) and approve it, so the score counts it as wrong when the app changes it. Only approved entries are scored. Running it again only adds to the key: nothing already in it is changed or removed, and the old file is copied to `evalData/stamps/backups/` first. If the pattern's text has shifted since, entries follow their numbers, and any that can't be found are kept under `lost` to check again. The folder has to hold a parse made at that size.

**Checking a change moves no stamps.** Before merging a change to the pipeline, stamp saved parses with the old and new code and compare every number drawn:

```
npm run compare -- main                # this checkout against main (about 6 minutes)
npm run compare -- main --set new      # only the patterns without a module (about 30 seconds)
npm run compare -- main my-branch      # two git refs, or a checkout folder in place of either
```

It uses two sets of saved parses, so it makes no LLM calls and gives the same answer every time. `sample` is 78 parses of the 26 sample patterns, each stamped at 16x22, 20x28, 24x32 and 28x40 (312 runs). `new` is one parse each of 23 patterns without a module, stamped at the pattern's gauge x1.1 and at 20x28 (46 runs). For every run that differs it lists stamps lost, added or moved, notes that changed, and numbers newly missed or no longer missed, then totals for each set. It exits with 1 when anything differs. A git ref is built once into the system temp folder and reused.

`evalData/` (answer keys, stamp keys, and the compare parses in `evalData/compare/`) is a separate private repo, since the files quote the patterns. It's gitignored here.

**The row-count rule.** A section's `row_count` is the row or round number printed in that section's own text that sets how long it is ("work 24 rounds", "until you have worked 78 rows"), and 0 when there isn't one: the length is a measurement, only a total you'd have to work out from repeats, or a repeat count ("work rounds 1-2 a total of 10 times"). Stamping can only replace a number printed on the page, so `keepOnlyPrintedRowCounts()` in `src/pipeline/parse.ts` zeroes any row count that isn't printed in the knitter's size slot within its section. It runs on every parse, including the answer key and saved parses when scoring, so all of them follow the same rule. The stamped PDF doesn't change.
