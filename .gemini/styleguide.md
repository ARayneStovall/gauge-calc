# How to review gaugeCalc pull requests

gaugeCalc rescales a knitting pattern PDF to the knitter's gauge and stamps the new numbers onto the original pages. The backend is TypeScript (Express) in `src/`; the front end is React and Vite in `frontend/`. Many contributors don't knit, so explain knitting consequences in plain words.

Focus on bugs a knitter or a maintainer would actually hit. Skip pure style preferences that the linter and TypeScript already enforce.

## Numbers a knitter will follow

- **Shaping must add up.** Start count plus or minus each increase or decrease, times its repeats, must equal the stamped end count. Flag any change where a stamped count no longer follows from the numbers around it.
- **Keep the pattern's shape.** When rescaling forces a change, spread it evenly through the shaping rather than bunching it at one end, and keep the slope.
- **Never correct the designer.** At the pattern's own gauge, every printed number stays as printed. A misprint is carried through, or left unstamped and listed as missed. Flag code that "fixes" a pattern's numbers.
- **Changed counts need a note.** If the code changes a stitch count or adds a stitch the pattern doesn't use, the knitter must get a note saying so.
- **Every result is a whole number of stitches and rows**, and it fits the stitch pattern's repeat (multiple).

## Privacy promises

The site tells knitters that their PDF isn't saved and that its text goes only to Gemini. Flag:

- Writing an uploaded PDF or its text to disk, a database or a third party.
- Logging pattern content in production. Debug output must be gated on `process.env.DEBUG === "1"`, as in `src/llm/promptingGemini.ts`.
- Any committed knitting pattern PDF, or text copied from one. Sample PDFs are copyrighted and stay out of the repo.
- Committed secrets or `.env` contents.

## Tests

- New logic in `src/` should come with a `*.test.ts` next to it (Node's built-in test runner). A test should fail without the change.
- Front-end changes should pass `npm run lint`, `npm test` and `npm run build` in `frontend/`.
- Tests must not call Gemini or Claude or need API keys; CI has none.

## Front end

- The built bundle already needs Safari 15.4 or newer. Don't suggest fallbacks for APIs missing only in older browsers.
- The page has light and dark themes; new colors must work in both.
- Copy is short, plain and addressed to the knitter.

## Out of scope for review comments

- Lockfile churn.
- Renaming or restructuring code the pull request doesn't touch.
