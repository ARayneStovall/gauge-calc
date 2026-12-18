# gaugeCalc frontend

The React page for [gaugeCalc](../README.md): pick a pattern PDF, enter your gauge and size, and get back the recalculated PDF with a results page listing what changed and what was left as printed. Built with Vite and React (TypeScript). The API is the Express server in the repo root.

```
npm install
npm run dev
```

Runs on `http://localhost:5173` and talks to the backend on `http://localhost:3001`, so start that too (see "Running locally" in the root README). To point at another backend, set `VITE_API_URL`. Vite bakes it in at build time, so change it and rebuild.

| Command | What it does |
|---|---|
| `npm run dev` | dev server with hot reload |
| `npm run build` | type-checks, then builds to `dist/` |
| `npm run lint` | Oxlint |
| `npm test` | type-checks the tests, then runs `test/*.test.ts` with Node's test runner |
| `npm run preview` | serves the built `dist/` |

CI runs lint, tests and build on every pull request. It needs Node 22.18 or later (`engines` in `package.json`).

## What's in `src/`

- `App.tsx`: the form, the waiting messages, and the page that wraps everything.
- `Results.tsx`: the results page and the table of numbers left as printed.
- `resultsText.ts`: the shape of the results the server sends, and the tidying of the pattern's own words before they're shown.
- `feedback.ts`: the Google Form behind "Tell us". Set `FEEDBACK_FORM` to `null` to take the link off the results screens.
- `ThemeSwitch.tsx`: light and dark. The page colors live in `index.css`, `App.css` and `index.html`, plus the browser bar colors in `ThemeSwitch.tsx`.
- `main.tsx`: mounts the app.

The "How it works" and privacy text is in `index.html`, not in React.
