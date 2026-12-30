# Row simulator: can a program check a knitting pattern's arithmetic?

gaugeCalc rewrites the numbers in a knitting pattern. When one of those numbers is wrong, the knitter may not find out until hours into the work. The app's existing sum checks compare totals across a pattern, and on 10 patterns outside the development set they flagged 1 of 33 broken totals.

The row simulator is an experiment in a stronger check: follow the pattern row by row, as a knitter would, and see whether the stitch counts work out. It lives in [src/sim/](../src/sim/). It only checks. The app doesn't use it, it changes nothing on a PDF, and it makes no LLM calls.

**Result: it works where it knows how many stitches are on the needle, and in real patterns it usually doesn't.**

## What it does

Given rows like these (invented for this example):

> Cast on 40 sts.
> Row 1 (RS): K2, m1L, knit to last 2 sts, m1R, k2. (2 sts increased)
> Row 2: Purl.

it:

1. finds the headed rows and the sentences that repeat them ("Repeat rows 1-2 a total of 5 times");
2. parses each row into operations, such as knit, increase, slip a marker or "repeat to the last 2 sts";
3. works the row on a model of the needle, for every size;
4. compares what it gets with each count the pattern prints.

Each printed count ends up confirmed, failed or unchecked. **Unchecked is never counted as a pass.** When the simulator meets something it can't follow, such as an unknown phrase, it treats the stitch count as unknown until the pattern prints it again.

## Results

Measured on 45 patterns used during development. A second set of 10 was not used to tune the row wording.

| | Development (45) | Other set (10) |
|---|---|---|
| Headed rows parsed | 358 of 693 (52%) | 72 of 134 (54%) |
| Printed counts checked | 62 of 137 (45%) | 2 of 8 (25%) |
| False failures | 0 | 0 |

- "Printed counts" are those within 300 characters after a headed row.
- Parsed rows include 19 (7 in the other set) where "work in pattern" is assumed to leave the count unchanged.
- The zero false failures on the development set came after fixing failures found on those same patterns.
- The two kinds of count differ a lot. On the development set, a single row's "2 sts increased" was confirmed 60 times out of 90, but a running stitch total only 2 times out of 47.

The other set is small, and its patterns had been opened for earlier work on the app, so it is not a clean held-out test.

## Does it catch wrong numbers?

To find out, [scripts/sim_inject.mjs](../scripts/sim_inject.mjs) adds 1 to one number in a pattern, reruns the check and sees whether a new failure appears. It does this for one number at a time, across every pattern.

| Where the wrong number was (development set) | Caught in all | Caught in the checked area |
|---|---|---|
| A number in a row | 194 of 4,603 (4%) | 194 of 485 (40%) |
| A repeat count | 33 of 1,200 (3%) | 33 of 265 (12%) |
| A cast-on | 9 of 692 (1%) | 0 of 21 |
| **All of the above** | **236 of 6,495 (4%)** | **227 of 771 (29%)** |

"Checked area" means a row with a confirmed count. Wrong numbers in the printed counts themselves are left out of the totals, since catching one is nearly automatic once that count is checked (76 of 76).

On the other set it caught 7 of 578 (1%), and none of the 335 wrong numbers in rows.

## Why so few

The deciding factor is whether the stitch count is known when a row is worked. On the development set:

| Numbers in a row | Errors caught |
|---|---|
| Row worked with a known stitch count | 192 of 325 (59%) |
| Any other row | 2 of 4,278 |

Only 41 of the 693 rows are worked with a known count. A running total needs everything before it to be understood: the cast-on, every row, and every sentence between rows that binds off, picks up or shapes. One gap loses the count.

There is rarely just one gap. Of 47 unchecked totals, the median had four different kinds of thing in the way. The most common were rows that didn't parse, shaping described in prose and instructions for only some sizes.

Following "size 2 only" blocks was built next. It raised the share of counts checked from 38% to 45%, almost all from single-row counts.

**An idea that was measured and dropped:** work backwards from a printed total, so that nothing before the section has to be understood. It would have added only 5 rows to the 41, or 16 with looser rules, because the same gaps sit just before the totals.

## What this says

- Running rows is a workable way to find arithmetic errors. With a known count it caught more than half of the planted ones.
- Getting that known count from free-form pattern text is the hard part, and adding one wording at a time moves it slowly.
- It is not ready to check gaugeCalc's output.

## Reproducing it

The patterns are their designers' copyright and are not in the repository, so use your own PDFs. Test rows in the code are invented.

```
npm run build
node scripts/sim_parse_rate.mjs path/to/patterns
node scripts/sim_check.mjs --failed path/to/patterns
node scripts/sim_inject.mjs path/to/patterns
```

The known-count split and the working-backwards figures came from temporary instrumentation that isn't in the repository.

## Limits

- Only headed rows are run. Charts, lengths and shaping written only as prose are not.
- Planted errors are all "one more than printed". Other mistakes may be caught more or less often.
- A clean, previously unopened set of patterns has not been run yet.
