import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { runsAtSize, savedSizes } from "../savedParses.js";
import { draftStampKey, followMovedEntries, parseStampKey } from "../stampScore.js";

// Drafts a stamp key: every number that gets changed on one pattern's PDF, for
// one size and gauge, for you to check. npm run score compares stamps with it.
//
//   npm run stamp-key -- --file Petty --size S --sts 20 --row 28 --from testRuns/2026-12-12-06
//
// It stamps from a saved parse made at that size, so there are no LLM calls.
// Nothing counts until its "approved" is set to true, and approved entries are
// never overwritten. If the pattern's text has shifted since, they follow their
// numbers, and any that can't be found are listed to check again.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const sampleDir = path.join(repoRoot, "samplePatterns");
const keyDir = path.join(repoRoot, "finetuneData", "stamps");

function parseArgs() {
  const argv = process.argv.slice(2);
  const opts = { run: 1 };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, "");
    if (!["file", "size", "sts", "row", "from", "run"].includes(name) || argv[i + 1] === undefined) {
      console.error(`Unknown or incomplete argument: ${argv[i]}`);
      process.exit(1);
    }
    opts[name] = ["sts", "row", "run"].includes(name) ? Number(argv[i + 1]) : argv[i + 1];
  }
  if (!opts.file || !opts.size || !opts.from || !(opts.sts > 0) || !(opts.row > 0) || !(opts.run > 0)) {
    console.error("Needs --file, --size, --sts, --row and --from (a testRuns/ or scoreRuns/ folder).");
    process.exit(1);
  }
  return opts;
}

async function main() {
  const opts = parseArgs();
  const matches = (await fs.readdir(sampleDir)).filter(n => n.endsWith(".pdf") && n.toLowerCase().includes(opts.file.toLowerCase()));
  if (matches.length !== 1) {
    console.error(matches.length ? `--file matches more than one pattern: ${matches.join(", ")}` : `No pattern in samplePatterns/ matches "${opts.file}".`);
    process.exit(1);
  }
  const [file] = matches;
  const base = file.replace(/\.pdf$/i, "");
  const { checkPreferredSize, extractPatternText, stampPattern } = await import("../extractStampText.js");

  const pdf = await fs.readFile(path.join(sampleDir, file));
  await checkPreferredSize(pdf, opts.size);
  const from = path.resolve(opts.from);
  const runs = await runsAtSize(from, file, opts.size, await savedSizes(from));
  const parse = runs.find(r => r.run === opts.run)?.parse;
  if (!parse) {
    const found = runs.length ? `only runs ${runs.map(r => r.run).join(", ")}` : "none";
    console.error(`No run ${opts.run} of ${file} parsed at size "${opts.size}" in ${opts.from} (${found} at that size).`);
    process.exit(1);
  }
  const { patternText } = await extractPatternText(pdf);
  const stamped = await stampPattern(pdf, opts.sts, opts.row, 0, opts.size, parse);

  const keyPath = path.join(keyDir, `${base}--${opts.size.replace(/[^\w.-]+/g, "_")}--${opts.sts}x${opts.row}.json`);
  let existing;
  try {
    existing = parseStampKey(await fs.readFile(keyPath, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  let lost = [];
  if (existing) ({ key: existing, lost } = followMovedEntries(existing, patternText));
  const key = draftStampKey({ file, size: opts.size, knitter: { sts: opts.sts, rows: opts.row } }, stamped, patternText, existing);
  await fs.mkdir(keyDir, { recursive: true });
  await fs.writeFile(keyPath, JSON.stringify(key, null, 2) + "\n");

  for (const { page, from, to, near, approved } of key.stamps) console.log(`${approved ? "approved" : "check   "}  p${page}  ${from} -> ${to}  ${near}`);
  for (const { page, text, approved } of key.notes) console.log(`${approved ? "approved" : "check   "}  p${page}  note: ${text}`);
  const lostApproved = lost.filter(e => e.approved);
  if (lostApproved.length) {
    console.log("\nApproved before, but not found in the pattern's text any more. Check these again:");
    for (const e of lostApproved) console.log(`  p${e.page}  ${e.text === undefined ? `${e.from} -> ${e.to}  ${e.near}` : `note: ${e.text}`}`);
  }
  const unchecked = [...key.stamps, ...key.notes].filter(e => !e.approved).length;
  console.log(`\n${path.relative(repoRoot, keyPath)}: ${unchecked} to check. Set "approved" to true on each one that's right, and fix "to" first on any that isn't.`);
}

await main();
