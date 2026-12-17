# gaugeCalc

[![CI](https://github.com/ARayneStovall/gauge-calc/actions/workflows/ci.yml/badge.svg)](https://github.com/ARayneStovall/gauge-calc/actions/workflows/ci.yml)

A tool for knitters and crocheters: upload a PDF pattern and your actual gauge, get back the same PDF with stitch and row counts recalculated for your gauge — stamped directly over the original numbers. The original number is painted over with a white rectangle and the recalculated one is drawn on top in red, so the original isn't recoverable from the output PDF.

Try it at [gaugecalculator.vercel.app](https://gaugecalculator.vercel.app/). Made by [Abby Rayne Stovall](https://araynestovall.github.io/RaynesPortfolio/).

## How it works

1. **Extraction** — the uploaded PDF's text is pulled out along with each text fragment's position on the page (`pdfjs-dist`).
2. **Parsing** — the raw pattern text is sent to Gemini, which extracts structured data: the pattern's gauge, and each section (ribbing, front panel, sleeve decreases, etc.) with its stitch count, row count, and repeat constraints. If the pattern lists multiple sizes, the size being made is passed through so Gemini extracts counts for that size specifically. The website checks it first, before calling Gemini: if it isn't one of the pattern's sizes, or is left blank, the answer is the list of sizes to choose from. (The command-line scripts skip that check and fall back to a position or the middle size, so one size can be run over every pattern.)
3. **Rescaling** — deterministic math (no LLM involved) converts each section's stitch/row counts from the pattern's gauge to the knitter's actual gauge, then rounds to the nearest count that fits the section's stitch pattern: a multiple of its repeat, plus the same leftover stitches the pattern's own count has beyond whole repeats (so a flat 2x2 rib written as 4n + 2 stays 4n + 2, and an odd row count stays odd). A sock's heel, gusset and toe are worked out together instead (`heelTurn.ts`, `toe.ts`), because their numbers depend on each other: the new heel, instep and picked-up stitches add up to the new gusset total, and decreases land on counts they can actually reach.
4. **Stamping** — the recalculated numbers are drawn back onto the original PDF (`pdf-lib`) at the same position as the original numbers. Each number is matched within its own section's text range, so a repeated number (e.g. the same stitch count used in both the front and back panel) only gets replaced within its own section. Within that range, `matchRules.ts` decides which occurrences really are the target: it has to be a whole number (not inside "11", "8.5", "k2tog" or a URL); in a bracketed size list like "56 (64, 72)" it has to sit in the knitter's own size's slot; and shaping counts only match in repeat sentences ("N more times", "a total of N", "every Nth round"). A number's on-page position comes from the widths of the PDF's own glyphs (`stampLayout.ts`), so it stays accurate in dense multi-size lists like "(192) 204 (218)". The white box covers only the old digits, leaving the brackets, commas and other sizes beside them readable, and a new number too wide for the space is drawn slightly smaller. An optional manual x-offset nudge is available for fine-tuning.

## Known limitations

- **Periodic shaping adds up, but open-ended "until N remain" tails aren't rescaled.** Beyond a section's flat endpoint stitch/row counts, `fitShaping()` in `rescale.ts` works out each phase of a section's *periodic* shaping — how many times a decrease/increase round is worked (`event_count`) and the row/round interval between them (`interval_rows`) — together with its end count, so a knitter following the stamped "every Nth row, M times" lands on the stamped end count. The end moves to the nearest count the shaping can reach that also fits the stitch pattern (or to the count a part after it already settled, such as a cuff, if the shaping can reach it), and sections worked on that count after it follow, so the end also fits their stitch patterns (`alignShapingEnds()` in `extractStampText.ts`). A phase with several rates (e.g. a sock toe that speeds up near the end) is chained end-to-end. Every row and every other row are kept as printed, since they're how a toe, crown or raglan line is made, and so are short rates (every 4th row or closer) that get closer together and finish every row or every other row (a toe's 3, then 2, then 1 even rounds); a sleeve's every 8th, then every 2nd, is rescaled. A longer spacing becomes the one closest to the shaping's length without running past it, and if that's more than 2.5 cm off, a note gives two spacings a row apart that make the length exactly ("Decrease every 7th row 8 times and every 6th row 3 times, mixed evenly"). The spacing is stamped where the page prints it, as "every Nth" or as the "Work N rounds" between shaping rounds (only at the spot found for the shaping, together with the "Work these N rounds" that repeats them), and the note uses the same words; where neither is found, the note goes by the "N times". Plain rounds are stamped only when a "Work these N rounds" follows them; plain rounds or a spacing that would read "Work 0 rounds", "Work 1 rounds" or "every 1st round" aren't stamped either, and a note gives the spacing instead ("Decrease every round N times"). An ordinal is stamped with its new ending ("every 4th" becomes "every 3rd"); "80st" is a stitch count and isn't one. Toes are left to `toe.ts`. Pattern modules that work out their own shaping (socks, yokes, raglans) override this. If two phases in the same section land on the same event count or interval value, the number-matching step (see "rare residual false-positive matches" below) can occasionally stamp one phase's value at the other's location. A phase that isn't stated as "N times" at all — e.g. "work Toe Decrease Rounds only until 8 stitches remain" — has no prompt instruction telling the model to derive an event count for it; it may occasionally do so anyway, but not reliably.
- **Shaping phases that don't add up are left unrescaled.** If a phase's event count times stitches per event doesn't match its own start-to-end stitch change (within one event's worth), the model has mixed up the cadence and the endpoints, and fitting them together produces nonsense like "every 4th row" for shaping worked every 2nd. Those phases are skipped, so the pattern's original numbers stay on the page. A rescaled shaping value of 0 is also never stamped over a nonzero original, since stamping it turned text like "k2tog" into "k0tog".
- **Cover-rectangle padding can occasionally clip adjacent punctuation.** The small padding added around each cover rectangle (to fully hide anti-aliased edges of the original glyph) can, on rare occasions, slightly overlap a parenthesis or other character sitting with zero gap against the number (e.g. "(44)") if the position estimate is off by even a couple of points.
- **Rare residual false-positive matches.** Numbers are matched as whole numbers within their own section's text range (not substrings), which fixed most false-positive stamping. A narrower edge case remains: if a stitch count is legitimately repeated inside the pattern author's own worked-example math prose, it can still get matched and stamped more than once.
- **Size-slot matching needs a size list it can read, and errs toward not stamping.** When `resolveSize.ts` can't find the pattern's size list, size lists aren't checked and a count can still land on another size's number. Lists that only cover some sizes (e.g. under a "Sizes 1, 3, 6, 7 only:" clause) aren't stamped at all, since their slots don't line up with the full list. Shaping intervals are rarely printed as "every Nth row" (most patterns write the rows out instead), so they're seldom stamped. In each case the original number stays on the page rather than risking a wrong one. When the model reads a count from another size's slot, the stamp is now dropped, but that count was still used in the rescaling math.
- **The missed-number check only covers size lists.** `missedNumbers.ts` finds every list like "56 (64, 72)" where the knitter's own number wasn't replaced. A number printed once for every size ("work 20 rounds") isn't checked, and neither is a pattern with no size list, where `missed` is null rather than empty. Its suggestions scale one number at a time, so they may not add up with the numbers around them or fit a rib.
- **LLM parsing isn't perfectly deterministic.** Each run sends the pattern text to Gemini fresh, so two separate runs can occasionally return slightly different section boundaries or values — worse on patterns with many repeated, similarly-shaped size lists or checkpoint sentences (e.g. "You should still have N sts on your needles" restated many times throughout a pattern). Temperature is set to 0, `max_tokens` is generous, and the prompt requires a verbatim source quote per section plus explicit rules for section boundaries and size-position resolution, which together substantially reduce (but don't eliminate) this. Some pattern structures also don't map cleanly onto the extraction schema at all — a section spanning several rounds that each restate their own running stitch total has no single canonical "the" count for that section. Switching from Claude to Gemini (for the free tier) measurably regressed this. The app ships on `gemini-3.5-flash-lite`, which can drop whole sections outright (not just disagree on a value) across otherwise-identical calls at temperature 0 — worse than Claude Haiku ever was, even after porting over the same checkpoint-sentence and section-boundary rules that worked for Claude. A bigger, more consistent Gemini model was tested and rejected: it spends a large, variable token budget on hidden reasoning before the visible output (so `maxOutputTokens` needs real headroom above that, or responses truncate mid-JSON), and more importantly its free tier caps at 20 requests/day — unworkable for a deployed app with real traffic, versus flash-lite's much more generous per-minute-based free limit. Closing this consistency gap on flash-lite would take dedicated prompt-tuning investment similar to what the original Claude non-determinism work took; not pursued further as of 2026-07-27. Use `npm run test:patterns -- --repeat N` (see below) to check whether a specific pattern parses consistently before trusting a one-off result.

## Stack

- **Backend**: Node.js + TypeScript, Express, `pdfjs-dist` (extraction), `pdf-lib` (stamping), Google Gen AI SDK (`@google/genai`) with Zod structured outputs for parsing pattern text.
- **Frontend**: React + TypeScript (Vite).

## Running locally

You'll need a Gemini API key. Put it in a `.env` file in the project root (gitignored) as `GEMINI_API_KEY=...`; the server and every script load it from there. A `GEMINI_API_KEY` already set in your environment takes priority over the file.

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
2. When prompted for env vars, set `GEMINI_API_KEY` (required) and `FRONTEND_ORIGIN` (optional — the deployed frontend's URL, once you have it, to restrict CORS instead of allowing any origin). When set, CORS also automatically allows any Vercel preview URL for this same project (matched by a `gaugecalculator-*.vercel.app` pattern in `server.ts`) so preview deployments can hit the same shared backend — update that pattern if you rename the Vercel project.
3. Note the resulting service URL (`https://<name>.onrender.com`) — the frontend needs it.

Free tier caveats: the service spins down after inactivity, so the first request after idle time takes 10–30s to wake up before PDF processing even starts; uploads are also capped at 20MB (`server.ts`), since the whole file is buffered into memory before processing.

**Frontend — [Vercel](https://vercel.com):**
1. New Project, import this repo, set **Root Directory** to `frontend`. Vercel auto-detects the Vite build.
2. Add env var `VITE_API_URL` set to the Render backend URL from above.
3. Deploy. Vite only bakes in vars prefixed `VITE_` at build time, so if you change `VITE_API_URL` later you'll need to redeploy the frontend, not just the backend.

## Project structure

The backend's TypeScript is in `src/`, with each unit test beside the file it tests. `npm run build` compiles it to `dist/`.

- `src/server.ts`: the Express API. `/api/sizes` lists a pattern's sizes as soon as it's chosen, and `/api/rescale` returns the stamped PDF. Sent `withResults=1`, it returns a multipart reply with the PDF and a summary for the results page (each change in the pattern's own words, the notes, and the numbers left at the pattern's gauge, with a rough count where one is safe), and knitter messages as JSON.
- `src/types.ts`: the parse, the sections as the pipeline works on them, and the numbers to stamp.

**`src/pipeline/`: reading the PDF and drawing on it**
- `extractStampText.ts`: the core pipeline, in order. `alignSections` runs each stage below on the parse, and `stampPattern` draws the new numbers onto the PDF and returns it with a list of every number and note drawn on it. `extractAndStamp` returns just the PDF, and `extractStampDiagnostics` just the numbers. The server and scripts import from here.
- `pdfText.ts`: reads the PDF's text and where each piece sits on the page.
- `parse.ts`: sends the text to the LLM, checks the parse, and keeps only row counts the pattern prints. Also reads the pattern's sizes.
- `sectionRanges.ts`: where each section's text starts and ends.
- `shaping.ts`: periodic shaping in each section, fitted to the new gauge, with its end carried into the sections worked on the same count.
- `sockTargets.ts`: heel flaps, heel turns, gussets and toes.
- `ribbedEdges.ts`: ribbing worked over the first and last stitches of a round and bound off, and the flat piece decreased from what's left (Edinburgh).
- `printedNumbers.ts`: small helpers the stages share for finding a number where the pattern prints it.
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

The scripts below run real pattern PDFs through the pipeline outside the UI. The PDFs aren't in this repo: they're published by their designers (most are free to download), and the copyright is theirs. Keep your own copies in a folder named `gaugeCalcPatterns/` beside the main checkout (every worktree finds that one), or name another folder with `SAMPLE_PATTERNS_DIR=...` in `.env`: a full path, one starting with `~`, or one relative to the repo root. The scripts read it through `scripts/sampleDir.mjs`. If it's missing, the scripts that run every pattern (batch, validate, test:patterns, stamp-key, finetune:dataset) stop with a message; `npm run score` warns and scores the parses without the stamps, and `inspect_output.mjs` skips each PDF it can't find. Outputs go to `output/` and `diagnostics/` (both gitignored).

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

## Scoring accuracy

`test:patterns` checks whether repeat runs agree with each other. `npm run score` checks whether a parse is actually right, by comparing it to the hand-reviewed answer key in `finetuneData/raw/` (every file with `"reviewed": true`). Use it to compare prompt, model or fine-tuning changes by one number.

```
npm run score                          # parse every reviewed pattern once and score it
npm run score -- --repeat 3            # parse each 3 times (parsing isn't deterministic)
npm run score -- --files "Hat,Petty"   # only these patterns (exact or partial name)
npm run score -- --from scoreRuns/2026-11-24-01   # re-score saved parses, no LLM calls
```

Each parse is scored on a list of checks, one point each: the three gauge fields; for every section in the answer key, whether it was found plus its `stitch_count`, `row_count`, `repeat_multiple` and `row_repeat_multiple` (a missed section loses all five); and one lost point for every extra section the answer key doesn't have. Sections are paired by name, so "Sleeves" and "Sleeves (make 2)" still match. Row counts follow the app's row-count rule (below) on both sides before they're compared, so a total that's never printed, or a 0 against a 1, isn't counted as a mistake. The report gives overall accuracy plus three numbers that separate the kinds of failure: sections found, extra sections, and numbers right within the sections it found. Shaping phases aren't scored, because the answer key predates them.

Live runs save each parse to `scoreRuns/<date>-<run number>/` (gitignored) with `score.txt`, `mistakes.txt` (every wrong answer, by file) and `report.json`. `--from` also accepts a `testRuns/` folder, skipping any file that was parsed at a different size than the answer key's, and writes `rescore-score.txt` and `rescore-mistakes.txt` beside the parses.

**Stamps.** A parse can score well and still leave numbers unstamped, so the report also has a separate "Stamps right" figure for what ends up on the PDF. It stamps each pattern that has a key in `finetuneData/stamps/` at the key's size and gauge, then compares every changed number and note: right, wrong, missing, or extra (changed when it should have stayed; costs a point). If the key's size isn't the answer key's, live runs make extra parses at that size. The stamp figure isn't part of overall accuracy, so older scores stay comparable.

To make a key, draft it from a saved parse and check it by hand:

```
npm run stamp-key -- --file Petty --size S --sts 20 --row 28 --from testRuns/2026-12-12-06
```

It lists every number that changes. Work out what each should be from the pattern, not from the draft, fix any that are wrong, add any that are missing, and set `"approved": true`. If a number shouldn't change, don't delete it: set `to` to the number it already is (or a note's `text` to `""`) and approve it, so the score counts it as wrong when the app changes it. Only approved entries are scored. Running it again only adds to the key: nothing already in it is changed or removed, and the old file is copied to `finetuneData/stamps/backups/` first. If the pattern's text has shifted since, entries follow their numbers, and any that can't be found are kept under `lost` to check again. The folder has to hold a parse made at that size.

**The row-count rule.** A section's `row_count` is the row or round number printed in that section's own text that sets how long it is ("work 24 rounds", "until you have worked 78 rows"), and 0 when there isn't one: the length is a measurement, only a total you'd have to work out from repeats, or a repeat count ("work rounds 1-2 a total of 10 times"). Stamping can only replace a number printed on the page, so `keepOnlyPrintedRowCounts()` in `src/pipeline/extractStampText.ts` zeroes any row count that isn't printed in the knitter's size slot within its section. It runs on every parse, on the answer key and parses when scoring, and on the fine-tuning examples, so all of them follow the same rule. The stamped PDF doesn't change.
