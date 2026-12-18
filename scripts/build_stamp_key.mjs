import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { runsAtSize, savedSizes } from "../dist/scoring/savedParses.js";
import { differencesFrom, draftStampKey, followMovedEntries, parseStampKey, shortError } from "../dist/scoring/stampScore.js";
import { listSamplePdfs, sampleDir } from "./sampleDir.mjs";

// Drafts a stamp key: every number that gets changed on one pattern's PDF, for
// one size and gauge, for you to check. npm run score compares stamps with it.
//
//   npm run stamp-key -- --file Petty --size S --sts 20 --row 28 --from testRuns/2026-12-12-06
//
// It stamps from a saved parse made at that size, so there are no LLM calls.
// Nothing counts until its "approved" is set to true. Running it again only adds
// to the key: entries already there are never changed or removed, and the old
// file is copied to evalData/stamps/backups/ first. If the pattern's text has
// shifted since, entries follow their numbers, and any that can't be found go in
// the key's "lost" list to check again.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const keyDir = path.join(repoRoot, "evalData", "stamps");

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
  const wanted = opts.file.toLowerCase();
  const pdfs = await listSamplePdfs();
  // A whole name wins, since it can be part of another one.
  const exact = pdfs.filter(p => {
    const n = path.basename(p).toLowerCase();
    return n === wanted || n.replace(/\.pdf$/, "") === wanted;
  });
  const matches = exact.length ? exact : pdfs.filter(p => path.basename(p).toLowerCase().includes(wanted));
  if (matches.length !== 1) {
    console.error(matches.length ? `--file matches more than one pattern: ${matches.join(", ")}` : `No pattern in ${sampleDir} matches "${opts.file}".`);
    process.exit(1);
  }
  const [relativePdf] = matches;
  const file = path.basename(relativePdf);
  const base = file.replace(/\.pdf$/i, "");
  const { checkPreferredSize, extractPatternText, stampPattern } = await import("../dist/pipeline/extractStampText.js");

  const pdf = await fs.readFile(path.join(sampleDir, relativePdf));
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
  let before;
  let existing;
  try {
    before = await fs.readFile(keyPath, "utf8");
    existing = followMovedEntries(parseStampKey(before), patternText);
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.error(`${path.relative(repoRoot, keyPath)} can't be read, so it was left alone: ${shortError(err)}`);
      process.exit(1);
    }
  }
  const key = draftStampKey({ file, size: opts.size, knitter: { sts: opts.sts, rows: opts.row } }, stamped, patternText, existing);
  const after = JSON.stringify(key, null, 2) + "\n";
  await fs.mkdir(keyDir, { recursive: true });
  if (before !== undefined && before !== after) {
    const backup = path.join(keyDir, "backups", `${path.basename(keyPath, ".json")}--${new Date().toISOString().replaceAll(":", "-")}.json`);
    await fs.mkdir(path.dirname(backup), { recursive: true });
    await fs.writeFile(backup, before);
    console.log(`The key as it was: ${path.relative(repoRoot, backup)}\n`);
  }
  await fs.writeFile(keyPath, after);

  const differences = differencesFrom(key, stamped);
  for (const { page, offset, from, to, near, approved } of key.stamps) {
    const now = differences.has(offset) ? `   (the app has ${differences.get(offset)})` : "";
    console.log(`${approved ? "approved" : "check   "}  p${page}  ${from} -> ${to}  ${near}${now}`);
  }
  for (const { page, text, approved } of key.notes) console.log(`${approved ? "approved" : "check   "}  p${page}  note: ${text}`);
  if (key.lost) {
    console.log('\nNot found in the pattern\'s text any more. They\'re kept under "lost" and aren\'t scored. Check each one again, then delete it from there:');
    for (const e of key.lost) console.log(`  p${e.page}  ${e.text === undefined ? `${e.from} -> ${e.to}` : `note: ${e.text}`}  ${e.near}`);
  }
  const unchecked = [...key.stamps, ...key.notes].filter(e => !e.approved).length;
  console.log(`\n${path.relative(repoRoot, keyPath)}: ${unchecked} to check. Set "approved" to true on each one that's right, and fix "to" first on any that isn't. Don't delete one that shouldn't change: set its "to" to the number it already is (or a note's "text" to "") and approve it, so the score catches it.`);
}

await main();
