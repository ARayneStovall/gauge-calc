# Checking Regauge's accuracy

This guide is for anyone who wants to check how accurate Regauge is, on knitting patterns of their own choosing. You don't need to knit: each check comes down to finding a number in a PDF and doing some arithmetic.

You'll build two kinds of hand-checked key for each pattern, then score the app against them:

- an **answer key** for the parse: what Gemini should read from the pattern (gauge, and each section's counts);
- a **stamp key** for the output: what every number on the recalculated PDF should become.

The scripts draft both keys for you. The real work is checking each draft against the PDF.

## What the two scores claim, and what they don't

| Score | What it measures | What it doesn't |
|---|---|---|
| Parse accuracy | Share of checks where Gemini read the pattern the same way as your answer key: the gauge, each section's stitch count, row count and repeat sizes, sections found, sections invented | Whether the PDF the knitter downloads is right. The general rules read numbers from the PDF's own text, so a wrong parse is often corrected before stamping, and a right parse can still be stamped wrongly. |
| Stamps right | Every number and note your stamp key lists, compared with what the app drew on the PDF: right, wrong, missing, or extra (changed when it should have stayed) | Numbers your key doesn't list. A key only covers the numbers that changed when it was drafted, plus any you add by hand. |

Two things change what a score means:

- **Which patterns you choose.** The general rules were tuned on the sample patterns, so those score closer to their best. The honest test is patterns the project hasn't seen. If you're not sure whether it has seen a pattern, ask the maintainer, or choose patterns published recently. Report the two groups separately.
- **Gemini isn't deterministic.** The same pattern can score 60% on one run and 75% on the next. Parse each pattern at least 3 times, and look at the spread across runs before you read anything into a difference of a few points.

## 1. Set up (about 10 minutes)

You need Node 24 (the version in `.node-version`), a Gemini API key (the free tier is enough), and some knitting pattern PDFs.

```
git clone https://github.com/ARayneStovall/gauge-calc.git
cd gauge-calc
npm install
npm run build
```

Put `GEMINI_API_KEY=...` in a `.env` file at the repo root.

Choose your patterns:

- Knitting only. The app refuses crochet.
- The PDF must have selectable text. Scanned pages won't work.
- Garments with several sizes printed as a list, like `56 (64, 72, 84) sts`, test the most. Patterns from different designers and of different kinds (hats, socks, sweaters) tell you more than many from one designer.
- Five patterns is enough to learn the method. You'll want 10 or more before quoting a figure.

Put the PDFs together at the top level of one folder, and point the scripts at it in `.env`:

```
SAMPLE_PATTERNS_DIR=~/my-test-patterns
```

The keys and results go in `evalData/` and `scoreRuns/` inside the repo. Both are gitignored, because answer keys quote the patterns and the designers hold the copyright. Don't commit them to a public repo.

## 2. Draft and check the answer keys

For each pattern, pick one size and copy its label exactly as the pattern prints it, e.g. `Adult Small/Medium` or `3`. Then draft a key and make its review sheet:

```
npm run eval:dataset -- --files "Example Hat" --sizes "Adult Small/Medium"
npm run eval:review
```

`--files` matches part of a file name. The first command asks Gemini for a parse and saves it to `evalData/raw/<pattern>--size-<size>.json` with `"reviewed": false`. The second writes a readable sheet for each key to `evalData/review/`. A ⚠️ on a section means its quote doesn't appear word for word in the PDF's text, so check that one first.

Now check the sheet against the PDF. The draft is a starting point, and it is often wrong: in our own test, a draft read a hat's crown as 12 stitches where the PDF says 20 for that size. Don't let the draft decide for you. Work each number out from the PDF, then compare.

**Gauge.** Find the gauge line, usually near the top: "18 stitches and 24 rounds = 4 inches". `stitches_per_4in` is the stitch number and `rows_per_4in` the row or round number, both for 4 inches (10 cm). If the pattern gives more than one gauge (one for ribbing and one for stockinette is common), use the one for the main fabric, usually stockinette. If the pattern gives gauge over another width, scale it to 4 inches. The third gauge field, `stitch_count` at the top of the key (not inside a section), is the first cast-on count for your size.

**Sections.** A section is a heading in the pattern that stands on its own line: "Cuff", "Body", "Crown", "Turn Heel". Check that:

- every real heading for a part of the finished piece is in the list, named exactly as printed;
- nothing in the list is invented. The pattern's title repeated on each page isn't a section, and neither is the gauge swatch or a single labelled row ("Round 1:").

**Each section's numbers.** Read each number for your size only. In `56 (64, 72, 84, 96)`, the first number is the first size, the bracketed numbers the next sizes in the order the pattern lists them.

- `stitch_count`: the stitches on the needles at the end of that section. If a section decreases from 84 to 20, it's 20.
- `row_count`: the number of rows or rounds that the section's own text prints for its length ("work 24 rounds"). It's 0 when the length is a measurement ("until piece measures 8 inches") or no number is printed. Don't add up rows yourself.
- `repeat_multiple`: how many stitches one repeat of the stitch pattern uses. Plain knitting (stockinette, garter) is 1, "[k1, p1] around" is 2, "[k2, p2]" is 4, a 12-stitch lace chart is 12. Edge stitches outside the repeat don't count.
- `row_repeat_multiple`: the same for rows. 1 when every round is worked the same, 4 for a 4-round cable, 8 for an 8-row chart.

Correct anything that's wrong in the `"output"` part of the `.json` file (not the review sheet, which is only for reading), then set `"reviewed": true`. Only reviewed keys are scored.

## 3. Score the parses

```
npm run score -- --repeat 3
npm run score -- --repeat 3 --files "Example Hat,Example Sweater"
```

This parses every reviewed pattern 3 times and saves the parses and results to `scoreRuns/<date>-<run number>/`:

- `score.txt`: overall accuracy, then each pattern with its 3 runs side by side. Read the spread across runs before comparing patterns.
- `mistakes.txt`: every wrong answer, e.g. `"CROWN" stitch_count: expected 20, got 12` or `missed section "Cuff"`.
- `report.json`: the same results for a script to read.

Overall accuracy is the share of all checks passed: three for the gauge, five for each section in your key (found, plus its four numbers; a missed section loses all five), and one lost for each section Gemini invented. `score.txt` also splits it three ways, so you can see which kind of failure it is: sections found, extra sections, and numbers right in the sections found.

Before you blame the app for a mistake, open the PDF and check your key. A mistake in the key is common, especially for `repeat_multiple`.

## 4. Draft and check the stamp keys

A stamp key lists what every changed number on the stamped PDF should be, for one pattern, one size and one knitter's gauge. Choose a knitter's gauge that differs from the pattern's by about 10% (for a pattern at 18 stitches, try 20), then draft the key from one of the parses you just saved:

```
npm run stamp-key -- --file "Example Hat" --size "Adult Small/Medium" --sts 20 --row 28 --from scoreRuns/2026-12-18-01
```

`--sts` and `--row` are the knitter's stitches and rows per 4 inches. It makes no Gemini calls. It prints every number it changed, with the text around it:

```
check     p9  84 -> 76  r circular needles, cast on 56 (64, 72, [84], 96) stitches. We used an Ita
check     p10  12 -> 10  cast-on edge. /13 CROWN NOTE: If using [12]- or 16-inch circular needles,
check     p10  20 -> 18  r (5, 6, 7, 9) more times. [16 (16, 16, [20], 16) stitches remain] Repeat
```

It saves them to `evalData/stamps/<pattern>--<size>--<sts>x<row>.json`. For each entry, find the number in the PDF (search for the `near` text) and decide what it should be.

**A stitch or row count** becomes the number that knits to the same width or length at the knitter's gauge, rounded so the stitch pattern still fits:

1. Scale it: printed count × knitter's gauge ÷ pattern's gauge. Use stitch gauges for stitches and row gauges for rows.
2. Round to the nearest count that keeps the pattern's repeat. A count in a [k2, p2] rib (repeat 4) must stay a multiple of 4. If the printed count has extra edge stitches beyond whole repeats, keep the same extra: 90 in a 4-stitch rib is 4 × 22 + 2, so the new count must also be 4 × something + 2.

Example: a pattern at 18 stitches per 4 inches casts on 84 in a 2-stitch rib, and the knitter gets 20. 84 × 20 ÷ 18 = 93.3. The nearest multiple of 2 is 94. A draft that says 76 is wrong. Here it was wrong because the pattern gives two gauges, 22 in ribbing and 18 in stockinette, and that parse took 22.

**Shaping** ("decrease every 6th round, 8 times") is worked out together, so check that it adds up rather than recomputing it exactly. The new start count minus the stitches changed each time × the new number of times should equal the new end count, and the rows between shaping rows × the number of times should come close to the section's new length.

**Some numbers should never change**, and a draft can change them anyway: needle sizes and lengths (the `12` in "12- or 16-inch circular needles" above), measurements in inches or centimetres, page and chart numbers, and other sizes' numbers. Don't delete an entry like that. Set its `"to"` to the number it already is and approve it, so the score counts it as wrong whenever the app changes it.

**Notes** the app adds (in `"notes"`) explain a change to the knitter. Check that each one is true and makes sense. To say that a note shouldn't appear, set its `"text"` to `""`.

**Numbers the draft missed.** Read through the pages for your size. If a count that should change wasn't changed, add an entry for it. The score finds each number by its `offset`, its character position in the pattern's text, so you need that first. Take a few words that come just before the number and appear only once in the pattern, and look them up in the text saved in your answer key:

```
node -e 'const t=require("./evalData/raw/<pattern>--size-<size>.json").patternText; const s="cast on 56 (64, 72, "; const i=t.indexOf(s), o=i+s.length, n=(t.slice(o).match(/^[\d.]+/)||[""])[0]; console.log(i<0 ? "not found" : t.indexOf(s,i+1)>=0 ? "found more than once: add more words" : o+"  "+t.slice(o-40,o)+"["+n+"]"+t.slice(o+n.length,o+n.length+30))'
```

It prints the offset of the number right after your words, then the text around it with that number in brackets. With the words `Cast on 56 (` in a sock pattern:

```
1329  www.example.com EXAMPLE SOCK  Cast on 56 ([64], 72) stitches. Arrange stitch
```

Check that the bracketed number is the one you meant: in `56 (64, 72)` the right number depends on your size. If it says "not found" or "found more than once", change your words. Then copy an existing entry and set its `page`, `offset`, `from`, `to` and `near` (any words to help you find it again), and delete its `copy` and `copies`.

If the number at an offset isn't the entry's `from`, `npm run score` skips that stamp key and says its numbers have moved. It can't tell two copies of the same number apart, though: an offset on another size's `16` in `16 (16, 16, 20)` passes without a warning. That's why the bracketed number is worth checking.

When an entry is right, or you've corrected its `"to"`, set `"approved": true`. Only approved entries are scored. Running `stamp-key` again only adds new entries: it never changes or removes yours, and it backs up the old file to `evalData/stamps/backups/` first.

## 5. Score the stamps

```
npm run score -- --from scoreRuns/2026-12-18-01
```

`--from` scores the saved parses again without calling Gemini, so it costs nothing and gives the same answer every time. It writes `rescore-score.txt` beside the parses (your live run's `score.txt` is left as it was). With stamp keys in place, `rescore-score.txt` ends with "Stamps right", and each pattern's wrong, missing and extra numbers appear in `rescore-mistakes.txt`, e.g.:

```
extra: page 7, 54 should stay, got 60 ("[k8, k2tog] around [54 sts]")
```

**When the stamp isn't what your key says.** More than one number can be knittable, and a key can be wrong. So a number that differs from the key is accepted if it fits the pattern's own sums: sums the scorer finds in the printed text that hold in every size, such as front + back + sleeves = total. It has to make at least one, break none, and be about the right size for the gauge. These are counted apart from "Stamps right", and listed for you to check:

```
fits the sums: page 3, 90, key says 107, got 106 ("for each sleeve, [90] for both")
```

Fitting isn't proof. The sums don't cover every step, so a total can match its parts and still be one the increases before it can't reach. Patterns with fewer than 5 sizes have too little to check a sum against, so there a difference always counts as wrong.

A live run (`npm run score -- --repeat 3`, without `--from`) scores stamps too, on fresh parses.

## 6. Report what you found

Give enough for someone else to judge the figure:

- the number of patterns, and how many the project had seen before;
- parse accuracy with its range across runs, not just the average;
- stamps right as "N of M", for each group of patterns;
- the mistakes that matter to a knitter (a wrong cast-on matters more than a missed heading), with examples from `mistakes.txt`.

## Checking the project's published figures

The figures in the README were measured with the maintainer's own keys. Those quote the patterns, so they aren't public, and the saved parses behind each figure are kept with them, in `evalData/scoreRuns/`. With access to that data, re-score them with no Gemini calls:

```
npm run score -- --from evalData/scoreRuns/2026-12-17-01
```

This should give the same parse figure as the README. The stamp figure can move when a later change to the code stamps those parses differently, and any difference shows up in `rescore-mistakes.txt`.
