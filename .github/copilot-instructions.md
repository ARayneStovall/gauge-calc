# gaugeCalc: notes for GitHub Copilot

## What it is
- gaugeCalc takes a knitting pattern PDF and the knitter's gauge (sts and rows per 4 in / 10 cm) and returns the same PDF with the numbers recalculated, stamped in red over the old ones. A results page lists what changed and which size-list numbers were left at the pattern's gauge ("missed").
- Frontend on Vercel, backend on Render (free tier).
- Backend: Node 24 (`.node-version`), TypeScript, Express 5, pdfjs-dist (reading), pdf-lib (stamping), `@google/genai` with Zod structured output. Model `gemini-3.5-flash-lite` at temperature 0, free tier. Claude is an alternative parser (`LLM_PROVIDER=claude`).
- Frontend: React + TypeScript + Vite in `frontend/`, linted with oxlint.
- `docs/development.md` explains every file in `src/`; read it first. `CONTRIBUTING.md` has the contributor rules.

## How a run flows
- `POST /api/sizes` lists the pattern's sizes as soon as a file is picked. `POST /api/rescale` returns the stamped PDF. With `withResults=1` it sends a multipart reply: the PDF plus a JSON summary (changes in the pattern's own words, notes, missed numbers). Refusals answer 422 with a message for the knitter.
- `src/pipeline/patternCheck.ts` refuses crochet patterns and scanned PDFs (under 200 characters of text). A knitting pattern with a crochet edging still goes through.
- `src/pipeline/parse.ts` sends the text to the LLM (`src/llm/`) and keeps only row counts printed in the pattern (`keepOnlyPrintedRowCounts`).
- `src/pipeline/extractStampText.ts` is the core. `alignSections` runs each stage, then `stampPattern` draws the numbers and returns the PDF, the stamps and the missed list.
- Order of precedence: whole-garment modules in `src/patterns/` (`findYoke` in `yoke.ts` tries each), then sock rules, then the general rules in `src/rules/` (rescale, part lists, underarms, row repeats, lone totals, repeat steps). Each module checks the pattern's own arithmetic first and hands back to the general rules if it doesn't add up.
- `src/db/runs.ts` records each run in Postgres after the response is sent, only if `DATABASE_URL` is set. It stores no IP and no file name, and the PDF only as a sha256. Pattern sentences are purged after 90 days; numbers are kept. The privacy note in `frontend/index.html` says this too; change one, change the other.

## Rules for the stitch math (the maintainer's decisions)
- Round rescaled counts to the NEAREST valid count. A valid count fits the stitch pattern's multiple and keeps the original leftover (a 4n+2 count stays 4n+2). If the multiple clashes with shaping, the stitch pattern wins and the shaping adjusts.
- A section's multiple is what its stitch pattern needs, edge stitches excluded, and it must keep every part working after the round is split. Example: a sock leg in 4-st rib whose instep must stay in rib gets 8.
- Numbers that depend on each other (start, repeat count, total) are recomputed together, never rescaled and rounded one at a time. "N more times" means N + 1 repeats, so start + step × (more + 1) = end must hold.
- Keep the pattern's slope and shape: spread forced changes evenly, don't bunch them at one end. Every changed stitch count or new stitch gets a note for the knitter.
- Never correct a designer's misprint. Carry it through by the same amount, or leave the clashing number unstamped and list it as missed, with no "should be" note.
- When the code is unsure, leave the number as printed and list it as missed. Hand back a partly changed PDF rather than refuse (the only refusals are crochet and scanned PDFs).
- `row_count` is the row number printed in the section's own text that sets its length; otherwise 0.
- Don't add new modules for single patterns. Fix only causes that affect a group of patterns.

## Privacy and copyright (the site's privacy note promises these)
- Never log pattern text or LLM output in production. Debug prints go behind `process.env.DEBUG === "1"`.
- Don't store anything new about a run without asking; the privacy note would have to change.
- Never commit a pattern PDF. Sample PDFs live outside the repo in `../gaugeCalcPatterns` (or `SAMPLE_PATTERNS_DIR`), read through `scripts/sampleDir.mjs`. Contributors use their own PDFs. Never name the maintainer's sample files in public comments.
- `evalData/` (answer keys, stamp keys, compare parses) is a separate private repo, gitignored here, because the files quote the patterns.
- If billing is turned on for Gemini, the LLM provider changes, or the feedback link (`frontend/src/feedback.ts`) sends more fields, the privacy note needs rewriting.

## Checking a change
- Same checks as CI: `npm test` (builds, then runs `node --test` on `dist/**/*.test.js`); in `frontend/`: `npm run lint`, `npm test`, `npm run build`. Backend tests sit beside their file (`foo.test.ts`); frontend tests are in `frontend/test/`. Unit tests make no LLM calls.
- `npm run compare -- main` stamps saved parses with the old and new code and lists every stamp that moved. Changes to output in `src/llm`, `src/pipeline`, `src/rules` or `src/patterns` need the maintainer's compare check before merge. Tests, comments, types and same-output refactors don't need asking first.
- `npm run score` scores parses against answer keys and stamps against stamp keys. `--from <folder>` rescores saved parses with no LLM calls.
- Saved parses are almost all for size S. Before claiming what another size gets, swap that size's numbers into the parse or check on the live site.
- A new test for a bug fix should fail on the old code.

## Infra and gotchas
- CI (`.github/workflows/ci.yml`): backend tests with a throwaway Postgres 17 service, plus frontend lint, tests and build. Both checks are required on main.
- PR-Agent (`.github/workflows/pr-review.yml`; `.pr_agent.toml` is read from main only) posts a Gemini review with its own free key, `REVIEW_GEMINI_API_KEY`. On fork PRs it runs when the owner or a member comments `/review`. Fork PRs need CI approval, and Vercel shows "Authorization required" on them; that's expected.
- An uptime monitor checks that the backend's `/` route returns "hello" every 5 minutes, which keeps Render awake. If `/` changes, the monitor's keyword must change too. Don't add a health check that calls Gemini or the database.
- Scripts take a `.env` value only if the variable isn't already set in the shell. If Gemini answers 401, check for a key exported in the shell.
- Use a non-production `DATABASE_URL` locally, or none.
- The built frontend already needs Safari 15.4+, so don't add fallbacks for older browsers.
- The server's error logs are kept on purpose, to debug beta reports. Don't propose removing them, but no log may print pattern text or LLM output outside `DEBUG=1`.
- Page colors are CSS variables in `frontend/src/index.css` (the dark block appears twice). The page background is in 4 places: `index.css`, the theme-color tags and pre-paint script in `index.html`, and `BAR_COLORS` in `ThemeSwitch.tsx`.

## Working with the maintainer
- Work one item at a time: explain in plain (knitting) terms, recommend, and edit only after approval.
- Ask before committing, opening a PR or merging. The maintainer merges.
- Before proposing a fix, reproduce the bug on current main and read the current README and docs; it may already be done.
