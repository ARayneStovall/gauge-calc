# Contributing to gaugeCalc

Thanks for helping. gaugeCalc takes a knitting pattern PDF and a knitter's gauge, and returns the same PDF with its numbers recalculated. You don't need to knit to work on it: the issues labeled [`good first issue`](https://github.com/ARayneStovall/gauge-calc/labels/good%20first%20issue) say what to change and how to check it.

## Before you start

- **Comment on the issue first**, so two people don't build the same thing. If someone has already said they're on it, pick another one.
- **One issue per pull request.** Small PRs get reviewed faster.
- **Changes to what's read from a pattern or how its numbers are recalculated need the maintainer's check before they merge.** That's the prompts in `src/llm/` and the code in `src/pipeline/`, `src/rules/` and `src/patterns/`. Those changes are checked against a private set of sample patterns that can't be shared, because the designers own the copyright, so the maintainer runs that check. Open an issue or comment first, so you don't build something that can't be merged.
- **In those folders, some changes don't need asking first:** new tests, comments, type fixes, and refactors that leave every output exactly the same. Say in the pull request that the output doesn't change.

## Setting up

Follow [Running locally](README.md#running-locally) in the README to run the app in your browser. The short version:

- **Node 24**, the version in `.node-version`.
- **A Gemini API key** to recalculate a pattern. Get one from [Google AI Studio](https://aistudio.google.com/app/apikey) and put `GEMINI_API_KEY=...` in a `.env` file at the repository root. The unit tests don't need it.
- **A knitting pattern PDF** to try the site. Many designers post free ones. Use one you downloaded yourself, and **never commit a pattern PDF**: they belong to their designers. `.env`, `output/` and `diagnostics/` are already gitignored.

You don't need a database to run the app or tests. Without `DATABASE_URL`, nothing is recorded. To run just the backend tests, use `npm test` from the repository root; the full frontend and backend checks are below. [docs/development.md](docs/development.md) explains what each file in `src/` does.

## Before you open a pull request

Run the same checks as CI:

```
npm test                 # backend: builds, then runs the unit tests
cd frontend
npm run lint
npm test
npm run build
```

Then check the change yourself in the browser or on the command line, the way the issue's "Done when" describes.

## Opening the pull request

- Write `Closes #N` in the description, so the issue closes when it merges.
- Say what you changed and **how you checked it**: the commands you ran and what you saw.
- AI-assisted changes are welcome, as long as you've read the code, run it and checked it yourself. Say in the description that you used AI.
- On your first PR, CI waits until the maintainer approves it. That's GitHub's rule for new contributors, not a problem with your change.
- The **Vercel** check fails on PRs from forks with "Authorization required to deploy". That's expected. It doesn't block review.

## Rules for changing numbers

These apply to anything that decides which number a knitter sees. A change that breaks one fixes one pattern and breaks others, so the maintainer checks them on the private set.

- **Shaping adds up.** Increases and decreases must land on the stitch count the pattern says they reach. If the stitches change, the end count moves to the nearest count the shaping can reach that also fits the stitch pattern, and later sections that start from that count follow it.
- **"Every row" and "every other row" stay as printed.** Only longer spacings ("every 6th row") are rescaled with the row gauge, to one spacing that fits the length. If one spacing can't, the note gives a mix, for example "every 6th row 18 times and every 5th row 8 times, mixed evenly".
- **The stitch pattern wins.** When a repeat doesn't fit the new count, change the repeat count, then recalculate every count after it together, so the parts still add up to the total.
- **Misprints are carried through, not corrected.** If a printed number is wrong, the output keeps the same mistake at the new size. A number the tool can't work out is listed as missed, not guessed.
- **Spread forced changes evenly.** When something has to change, spread it across the piece rather than putting it all in one place, and keep the pattern's slope and shape. Say in a note on the PDF when a stitch was added to make that work.
- **Fixed counts stay fixed.** A number that isn't a measurement, such as the stitches of an i-cord, shouldn't be rescaled. [#140](https://github.com/ARayneStovall/gauge-calc/issues/140) is about the cases that still are.

## Checking a change moves nothing it shouldn't

The maintainer's sample patterns and saved parses are private, so you check with your own:

1. Run `npm run build` first. Both scripts use the built code in `dist/`, and a fresh clone doesn't have it (`npm test` also builds it). Build again after you change code, before `test:patterns`; `compare` rebuilds your checkout itself. Put your pattern PDFs in a folder and point `SAMPLE_PATTERNS_DIR` at it, in `.env` or your shell. Both scripts need it.
2. Run `npm run test:patterns` on your pattern PDFs. This needs your Gemini key and saves each parse to `testRuns/<date>-<n>/`.
3. Run `npm run compare -- main --parses testRuns/<date>-<n>`. It stamps the same saved parses with `main` and with your checkout, with no LLM calls, and lists every number that was lost, added or moved, every changed note, and every number newly missed. For a change that shouldn't move anything, it must say "No differences".
4. For a change that is meant to move numbers, put the lines it printed in the pull request and say why each one is right.

[docs/development.md](docs/development.md#running-the-scores) has the details.

## Rules that protect knitters

The site's privacy note makes promises the code has to keep:

- **Never log a knitter's pattern text in production.** Debug output that shows pattern text or what the LLM read goes behind `process.env.DEBUG === "1"`, like the existing ones.
- **Don't store anything new about a run** without asking first. The privacy note says what's kept, and it would have to change too.

## Style

- Comments explain why, in plain words. Match the code around you.
- Backend tests go beside the file they test (`foo.ts`, `foo.test.ts`). Frontend tests go in `frontend/test/`.

By contributing, you agree that your work is licensed under the project's [ISC license](LICENSE).
