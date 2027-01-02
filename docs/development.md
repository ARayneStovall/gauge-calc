# Developing Regauge

How the code is laid out, and how to test it and measure its accuracy. For what the app does and how to run it, see the [README](../README.md).

## Project structure

The backend's TypeScript is in `src/`, with each unit test beside the file it tests. `npm run build` compiles it to `dist/`.

- `src/server.ts`: starts the API, clears old records daily, and stops cleanly when Render replaces it.
- `src/app.ts`: the Express API. `/api/sizes` lists a pattern's sizes as soon as it's chosen, and `/api/rescale` returns the stamped PDF. Sent `withResults=1`, it returns a multipart reply with the PDF and a summary for the results page (each change in the pattern's own words, the notes, and the numbers left at the pattern's gauge, with a rough count where one is safe), and knitter messages as JSON.
- `src/types.ts`: the parse, the sections as the pipeline works on them, and the numbers to stamp.

**`src/pipeline/`: reading the PDF and drawing on it**
- `extractStampText.ts`: the core pipeline, in order. `alignSections` runs each stage below on the parse, and `stampPattern` draws the new numbers onto the PDF and returns it with a list of every number and note drawn on it. `extractAndStamp` returns just the PDF, and `extractStampDiagnostics` just the numbers. The server and scripts import from here.
- `pdfText.ts`: reads the PDF's text and where each piece sits on the page.
- `parse.ts`: sends the text to the LLM, checks the parse, and keeps only row counts the pattern prints. Also reads the pattern's sizes.
- `patternCheck.ts`: refuses a PDF the site can't recalculate: no text to read (usually a scan), or a crochet pattern.
- `sectionRanges.ts`: where each section's text starts and ends.
- `shaping.ts`: periodic shaping in each section, fitted to the new gauge, with its end carried into the sections worked on the same count.
- `sockTargets.ts`: heel flaps, heel turns, gussets and toes.
- `printedNumbers.ts`: small helpers the stages share for finding a number where the pattern prints it.
- `loneTotals.ts`: a total built from a start and some repeats, when nothing else works it out. The pattern's own size lists show how they're related (total = start + a number + a number x repeats, the same in every size), so the start and repeats follow the gauge and the total lands where they take it. If no relation holds in every size, the total is left as printed and listed as missed.
- `repeatSteps.ts`: a start, the repeats that change it and the total they make ("Cast on 72 (80) sts ... a total of 18 (20) times ... 396 (440) sts"), worked out together by the same size-list relation, so the repeat count follows its total.
- `src/rules/links.ts`: the arithmetic `loneTotals.ts`, `repeatSteps.ts`, `partCounts.ts`, `underarm.ts` and `countRuns.ts` share, with no garment words in it. A steps link is a start, some times and an end, with the stitches each time adds and a fixed number that doesn't follow the gauge. A split is parts that add up to a total. This file checks that a steps link holds in every size, finds the times that take the start nearest the end, splits a total so its parts add up and equal ones stay equal, and settles which number changes. Links that share numbers, like a body, its sleeves and the underarms between them, are solved together by `solveTies()`. The stages find the links.
- `src/rules/countRuns.ts`: finds splits a pattern spells out as an instruction, with no part named ("K51, pm, k90, pm, k51", "[...] twice", "k3, p12, knit to end"). Counts worked one after another are a split where they add up to a count printed nearby in every size. Parts that other stages have settled are left to them, and the parts are split again if the total they make is stamped with a new number. A part printed again nearby takes the same new number.
- `itemStamps.ts`: which piece of text on the page each new number replaces.
- `results.ts`: the results the server sends back, and `describeResults` for the results page.
- `stampLayout.ts`: where a new number or note goes on the page.

**`src/rules/`: the general rules, for any pattern**
- `rescale.ts`: gauge rescaling and rounding to a whole repeat.
- `matchRules.ts`: which places a number appears in the text count as a match (whole numbers, size-list slots, repeat sentences for shaping).
- `resolveSize.ts`: finds the pattern's size list and where the knitter's size sits in it.
- `rowRepeats.ts`: checks a stitch pattern's row repeat against what the pattern prints, keeps a row count in whole pairs where the shaping is said to be on every other round, and has a repeat count follow its total ("nineteen more times (20 rows total)") where the rows it repeats are written out and are plain knits and purls. Flat knitting keeps to the same side, and later mentions of the total follow. Where the repeat can't change, the total stays as printed, including where it's given as a row count earlier in the section.
- `setupRows.ts`: a row that places markers, spelled out between them: shares a changed total between its sides.
- `writtenRows.ts`: the same for rows with increases and slipped stitches, carried on through the rows written out after it, and "until 16 (18, 20) rows have been worked" set so they make the counts given next. Also short rows in the round that stop before the front is done, which is kept as wide as the back, and rounds worked in repeats ("[k2, p2] 3 (3, 4) times"), where the cast-on and the yoke's rounds change only by what keeps every part in whole repeats. Reads them with `src/sim/`.
- `rowsBetweenLists.ts`: rows worked between two lists of the same parts, where parts grow with every row or every so many, set so they make the second list.
- `plainRows.ts`: a note to work more rows with no increases, where sections whose rows follow their stitch counts come out half an inch or more too short.
- `saidIncreases.ts`: rounds that say what they add ("4 sts increased", "until 12 rounds have been worked") between two part lists, set so they make the second from the first.
- `listTotals.ts`: a part list's printed total, once the rules above have set its parts from the rows before it: what the parts now make.
- `underarmTotals.ts`: an underarm cast-on for both arms, chosen with the body and sleeve totals it makes from the part list before it. For the splits `underarm.ts` can't read. Raglan stitches printed in the part list stay as printed, and the body can take none, half or all of them, with the rest on the sleeves. It changes nothing when the yoke before it was missed.
- `relations.ts`: finds the size lists that are tied to each other in every size (a fixed distance apart, or one is another plus a multiple of a third), and checks which still hold after stamping. Used by `relationSolver.ts` and `scripts/score_relations.mjs`.
- `numberWords.ts`: reads and writes numbers spelled as words ("nineteen").
- `partCounts.ts`: lists of how a total is split between parts ("Back: 102 sts, Sleeves: 68 sts each"), split again from the new total so they still add up.
- `underarm.ts`: where a top-down sweater splits into body and sleeves, the held sleeves, underarm cast-ons and pick-ups, worked out together.
- `missedNumbers.ts`: after stamping, lists size-list numbers for the knitter's size that remain at the pattern's gauge, with a rough suggestion for plain stitch counts. A separate text scan flags likely count-like numbers outside size lists, and repeat counts written as words ("nineteen more times") that weren't stamped, for the knitter to check; those suggestions can include false positives. `stampPattern` returns them as `missed` and `manualReview`.

**`src/llm/`: reading the pattern with an LLM**
- `promptingGemini.ts`: sends pattern text to Gemini and returns structured gauge and section data. `promptingClaude.ts` does the same with Claude (`LLM_PROVIDER=claude`).
- `promptShared.ts`: the schema and system prompt both use.
- `loadEnv.ts`: loads `.env`.

**`src/db/`: the run record**
- `runs.ts`: records each recalculation in Postgres (see "Recording runs" in the [README](../README.md#recording-runs)). `db/migrations/` holds the table, applied by `npm run db:migrate`.

**`src/scoring/`: measuring accuracy**
- `stampScore.ts`: compares what was stamped with a checked stamp key, for `npm run score`.
- `sumCheck.ts`: says whether a stamp that differs from its key still fits sums the pattern prints, so the key isn't the only judge.
- `savedParses.ts`: finds the parses saved in a `scoreRuns/` or `testRuns/` folder, by pattern and size.

**Elsewhere**
- `frontend/`: the React upload form and results page.
- `scripts/`: command-line tools for testing against the sample pattern PDFs without the UI (see below).

## Unit tests

```
npm test
```
Builds, then runs every `*.test.ts` with Node's built-in test runner. These cover the deterministic code (rescaling, matching, sizes, layout) with no LLM calls. CI (`.github/workflows/ci.yml`) runs them on every pull request and push to main, along with the frontend's lint, tests and build.

## Whether a stamped pattern still adds up

```
npm run build && node scripts/score_relations.mjs
node scripts/score_relations.mjs --set new
```
Counts how many of each saved pattern's relations between size lists still hold after stamping. It needs no stamp key, so it works on patterns nothing was built for, but it shows that numbers agree with each other, not that they're right. Some relations are coincidences: on patterns whose stamps all match their key, about 1 in 8 still show as broken. Compare one build or setting with another rather than reading the figure on its own.

## Whether the instructions still hold

```
npm run build && node scripts/score_links.mjs
node scripts/score_links.mjs --files "Example" --broken
```
Checks a hand-made list of links between a pattern's numbers ("front + back + underarms = body"), read off its instructions, and counts the ones a stamped pattern breaks. Every link is first checked against the printed pattern in every size it's for. The lists are in the private `evalData/links/`; the format is described at the top of the script.

## Which patterns each stage changes

```
npm run build && node scripts/rule_coverage.mjs
node scripts/rule_coverage.mjs --patterns
```
Switches the calculator's stages off one at a time and counts the saved patterns, and the numbers in them, that come out differently. A stage that only ever changes one pattern is probably fitted to it. It doesn't say whether a change was right.

## The general solver (not in use)

`src/rules/relationSolver.ts` solves size lists tied together as one group.
Nothing calls it when stamping. To see its answers and score them against the
stamp keys:

    npm run build && node scripts/solve_relations.mjs --from <saved parses>

`--show` prints every answer. On 2026-12-25, with the general rules it got 786
of 1788 keyed numbers right and 310 wrong, against 645 and 193 for the rules
alone, so it isn't good enough to stamp from.

## AI review of pull requests

[PR-Agent](https://github.com/The-PR-Agent/pr-agent) posts a Gemini review on pull requests (`.github/workflows/pr-review.yml`). A PR from a branch of this repo gets one when it's opened. A PR from a fork gets one when the owner or a collaborator comments `/review`, because GitHub doesn't give secrets to fork PRs. Collaborators can also comment `/ask "..."` with a question about the PR. The review rules are in `.pr_agent.toml`, which PR-Agent reads from main only. The key is the `REVIEW_GEMINI_API_KEY` repo secret: a free Google AI Studio key from its own Google project, so reviews never use up the app's quota.

## Testing against sample patterns

The scripts below run real pattern PDFs through the pipeline outside the UI. The PDFs aren't in this repo: they're published by their designers (most are free to download), and the copyright is theirs. Keep your own copies in a folder named `gaugeCalcPatterns/` beside the main checkout (every worktree finds that one), or name another folder with `SAMPLE_PATTERNS_DIR=...` in `.env`: a full path, one starting with `~`, or one relative to the repo root. The scripts read it through `scripts/sampleDir.mjs`. If it's missing, the scripts that run every pattern (batch, validate, test:patterns, stamp-key, eval:dataset) stop with a message; `npm run score` warns and scores the parses without the stamps, and `inspect_output.mjs` skips each PDF it can't find. The scripts that run every pattern use only the PDFs at the top of the folder (the original sample patterns); `npm run score` also finds an answer key's PDF in a subfolder, such as `unbuilt/`. Outputs go to `output/` and `diagnostics/` (both gitignored).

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
npm run test:patterns -- --files "Example Mittens,Example_Sock" --sts 20 --row 28 --preferredSize 3 --repeat 3
npm run test:patterns -- --config myOtherConfig.json
npm run test:patterns -- --clean
```
Runs one or more specific patterns (matched by exact or partial filename) with your own gauge/size/offset, `--repeat N` times each. Reads `test.config.json` at the repo root by default (edit it directly instead of typing flags every time — see below), or point at a different file with `--config`; any CLI flag passed overrides the config for that run. When `repeat` is greater than 1, it also diffs each section's original/rescaled numbers across runs and flags any that differ — since `prompting()` hits Gemini fresh every call (see "Parsing isn't deterministic" in the README's [Known limitations](../README.md#known-limitations)), this is how to check whether a given pattern parses consistently before trusting a one-off result.

`test.config.json` is gitignored (so your own local tweaks — testing one file at a time, adjusting repeat counts, etc. — never show up as diffs). Copy `test.config.example.json` to `test.config.json` to get started; the example file tracks the full sample-pattern set and is what should get updated if the actual defaults need to change.

Each invocation writes to its own folder, `testRuns/<date>-<run number>/`, so successive test runs build up a history instead of overwriting each other. The first run on 2026-07-26 is `testRuns/2026-07-26-01/`, the next that day is `-02`, and so on. Every file tested in that invocation shares the folder.

- **Per file.** Each file gets its own subfolder with `run-N-parse.json` (the LLM's parse) and `run-N-diagnostics.json` for each repeat, and `run-1-stamped.pdf` for the first run. Pass `stampEveryRun: true` to write a stamped PDF for every repeat.
- **Replaying a run.** The diagnostics and stamped PDF for a run both come from that one saved parse. Pass it back as the `parsed` argument of `extractStampDiagnostics`/`extractAndStamp` to replay the run without calling the LLM again.
- **Overviews.** `summary.json` gives the full per-file overview for that invocation. `inconsistencies.txt` is a flat, quick-scan list of every inconsistency found across every file tested: skip straight to it instead of digging through each file's own summary.
- **Clearing.** `--clean` wipes the whole `testRuns/` folder (and resets the run number back to 01). `testRuns/` is gitignored.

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
"files": ["Example Mittens", "Example_Sock"],
"overrides": {
  "Example_Sock": { "sts": 22, "row": 30, "repeat": 5 }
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
npm run score -- --files "Hat,Sock"   # only these patterns (exact or partial name)
npm run score -- --from scoreRuns/2026-11-24-01   # re-score saved parses, no LLM calls
```

Each parse is scored on a list of checks, one point each: the three gauge fields; for every section in the answer key, whether it was found plus its `stitch_count`, `row_count`, `repeat_multiple` and `row_repeat_multiple` (a missed section loses all five); and one lost point for every extra section the answer key doesn't have. Sections are paired by name, so "Sleeves" and "Sleeves (make 2)" still match. Row counts follow the app's row-count rule (below) on both sides before they're compared, so a total that's never printed, or a 0 against a 1, isn't counted as a mistake. The report gives overall accuracy plus three numbers that separate the kinds of failure: sections found, extra sections, and numbers right within the sections it found. Shaping phases aren't scored, because the answer key predates them.

Live runs save each parse to `scoreRuns/<date>-<run number>/` (gitignored) with `score.txt`, `mistakes.txt` (every wrong answer, by file) and `report.json`. `--from` also accepts a `testRuns/` folder, skipping any file that was parsed at a different size than the answer key's, and writes `rescore-score.txt` and `rescore-mistakes.txt` beside the parses.

**Stamps.** A parse can score well and still leave numbers unstamped, so the report also has a separate "Stamps right" figure for what ends up on the PDF. It stamps each pattern that has a key in `evalData/stamps/` at the key's size and gauge, then compares every changed number and note: right, wrong, missing, or extra (changed when it should have stayed; costs a point). A number that differs from the key but fits the pattern's own sums is counted separately and listed, not called wrong. If the key's size isn't the answer key's, live runs make extra parses at that size. The stamp figure isn't part of overall accuracy, so older scores stay comparable.

To make a key, draft it from a saved parse and check it by hand:

```
npm run stamp-key -- --file Sock --size S --sts 20 --row 28 --from testRuns/2026-12-12-06
```

It lists every number that changes. Work out what each should be from the pattern, not from the draft, fix any that are wrong, add any that are missing, and set `"approved": true`. If a number shouldn't change, don't delete it: set `to` to the number it already is (or a note's `text` to `""`) and approve it, so the score counts it as wrong when the app changes it. Only approved entries are scored. Running it again only adds to the key: nothing already in it is changed or removed, and the old file is copied to `evalData/stamps/backups/` first. If the pattern's text has shifted since, entries follow their numbers, and any that can't be found are kept under `lost` to check again. The folder has to hold a parse made at that size.

**Checking a change moves no stamps.** Before merging a change to the pipeline, stamp saved parses with the old and new code and compare every number drawn:

```
npm run compare -- main                # this checkout against main (about 6 minutes)
npm run compare -- main --set new      # only the newer patterns (about 30 seconds)
npm run compare -- main my-branch      # two git refs, or a checkout folder in place of either
```

To check against your own patterns (no private repo needed), save parses with `npm run test:patterns` and point `--parses` at the run folder:

```
npm run compare -- main --parses testRuns/2026-12-19-01
```

Each `run-N-parse.json` is stamped at the gauge it was run with, at the pattern's own gauge x1.1 and at 20x28, and the PDF is found by name in `SAMPLE_PATTERNS_DIR`. Pass one pattern's folder inside the run folder to check just that pattern.

Otherwise it uses two sets of saved parses, so it makes no LLM calls and gives the same answer every time. `sample` is 78 parses of the 26 sample patterns, each stamped at 16x22, 20x28, 24x32 and 28x40 (312 runs). `new` is one parse each of 23 newer patterns, stamped at the pattern's gauge x1.1 and at 20x28 (46 runs). For every run that differs it lists stamps lost, added or moved, notes that changed, and numbers newly missed or no longer missed, then totals for each set. It exits with 1 when anything differs. A git ref is built once into the system temp folder and reused.

`evalData/` (answer keys, stamp keys, and the compare parses in `evalData/compare/`) is a separate private repo, since the files quote the patterns. It's gitignored here.

**The row-count rule.** A section's `row_count` is the row or round number printed in that section's own text that sets how long it is ("work 24 rounds", "until you have worked 78 rows"), and 0 when there isn't one: the length is a measurement, only a total you'd have to work out from repeats, or a repeat count ("work rounds 1-2 a total of 10 times"). Stamping can only replace a number printed on the page, so `keepOnlyPrintedRowCounts()` in `src/pipeline/parse.ts` zeroes any row count that isn't printed in the knitter's size slot within its section. It runs on every parse, including the answer key and saved parses when scoring, so all of them follow the same rule. The stamped PDF doesn't change.
