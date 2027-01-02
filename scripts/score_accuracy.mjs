import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { readRuns, runsAtSize, savedSizes, stampPrefix } from "../dist/scoring/savedParses.js";
import { formatStampMistakes, formatStampReport, parseStampKey, scoreStampRuns, shortError, stampPercent, staleEntries, summarizeStamps } from "../dist/scoring/stampScore.js";
import { checkSums, findSums } from "../dist/scoring/sumCheck.js";
import { buildMatchContext } from "../dist/pipeline/parse.js";
import { findSamplePdf, hasSampleDir, missingMessage, sampleDir } from "./sampleDir.mjs";

// Scores the parser against the hand-reviewed answer key in
// evalData/raw/ (every file with "reviewed": true). Unlike
// test:patterns, which only checks whether repeat runs agree with each
// other, this checks whether a parse is actually *right*, so prompt,
// model or retrieval changes can be compared by one number.
//
//   npm run score                         parse every reviewed pattern once and score it
//   npm run score -- --repeat 3           parse each 3 times (the LLM isn't deterministic)
//   npm run score -- --files "Hat,Sock"  only these patterns (exact or partial name)
//   npm run score -- --from scoreRuns/2026-11-24-01
//                                         re-score saved parses without calling the LLM
//                                         (a testRuns/ folder works too)
//   npm run score -- --aggregate          print only totals and how many patterns are fully,
//                                         partly and not handled. No per-pattern lines and no
//                                         mistakes file, for scoring a held-out set the person
//                                         fixing the code must not see failures from.
//
// It also stamps each pattern that has a stamp key in evalData/stamps/ (see
// build_stamp_key.mjs) and scores the numbers on the PDF. That's reported
// separately: a parse can be mostly right and still leave numbers unstamped.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");
const answerKeyDir = path.join(repoRoot, "evalData", "raw");
const stampKeyDir = path.join(repoRoot, "evalData", "stamps");
const scoreRunsDir = path.join(repoRoot, "scoreRuns");

// What gets compared. Shaping phases aren't scored: the answer key was
// written before shaping_phases existed in the schema, so it has none.
// Row counts are compared only after keepOnlyPrintedRowCounts() has been
// applied to both sides, so a total that's never printed (and so never
// stamped), or a 0 against a 1, doesn't count as a difference.
const GAUGE_FIELDS = ["stitches_per_4in", "rows_per_4in", "stitch_count"];
const SECTION_FIELDS = ["stitch_count", "row_count", "repeat_multiple", "row_repeat_multiple"];

function parseArgs() {
  const argv = process.argv.slice(2);
  const opts = { repeat: 1, files: null, from: null, aggregate: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repeat" && argv[i + 1]) opts.repeat = Math.max(1, Number(argv[++i]));
    else if (a === "--files" && argv[i + 1]) opts.files = argv[++i].split(",").map(s => s.trim()).filter(Boolean);
    else if (a === "--from" && argv[i + 1]) opts.from = path.resolve(argv[++i]);
    else if (a === "--aggregate") opts.aggregate = true;
    else {
      console.error(`Unknown or incomplete argument: ${a}`);
      process.exit(1);
    }
  }
  return opts;
}

// promptingGemini.js builds its client when it's first imported, so the key
// has to be in process.env before then (same approach as
// build_eval_dataset.mjs).
async function loadDotEnv() {
  let raw;
  try {
    raw = await fs.readFile(path.join(repoRoot, ".env"), "utf8");
  } catch {
    return;
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}

const matchesFilters = (file, fileFilters) => !fileFilters || fileFilters.some(want => file.toLowerCase().includes(want.toLowerCase()));

async function loadAnswerKey() {
  const names = (await fs.readdir(answerKeyDir)).filter(n => n.endsWith(".json")).sort();
  const entries = [];
  for (const name of names) {
    const raw = JSON.parse(await fs.readFile(path.join(answerKeyDir, name), "utf8"));
    if (raw.reviewed !== true) continue;
    entries.push({ file: raw.file, base: raw.file.replace(/\.pdf$/i, ""), preferredSizeLabel: raw.preferredSizeLabel, patternText: raw.patternText, expected: raw.output });
  }
  return entries;
}

// --- Section matching -----------------------------------------------------

function normalizeName(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// 1 for the same heading, 0.9 when one name contains the other ("Sleeves"
// vs "Sleeves (make 2)"), otherwise the share of words they have in common.
function nameSimilarity(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  const shared = [...ta].filter(t => tb.has(t)).length;
  return (2 * shared) / (ta.size + tb.size);
}

const MIN_NAME_SIMILARITY = 0.5;

// Pairs each expected section with at most one predicted section, best name
// match first. When two candidates are named equally well (e.g. a pattern
// with two "Sleeve" sections), the one with the same stitch count wins, then
// the one in the same position in the list.
function matchSections(expectedSections, predictedSections) {
  const candidates = [];
  expectedSections.forEach((exp, ei) => {
    predictedSections.forEach((pred, pi) => {
      const sim = nameSimilarity(exp.name, pred.name);
      if (sim < MIN_NAME_SIMILARITY) return;
      const sameCount = exp.stitch_count === pred.stitch_count ? 0.01 : 0;
      const positionPenalty = Math.abs(ei - pi) * 0.0001;
      candidates.push({ ei, pi, score: sim + sameCount - positionPenalty });
    });
  });
  candidates.sort((a, b) => b.score - a.score);

  const usedExpected = new Set();
  const usedPredicted = new Set();
  const pairs = [];
  for (const c of candidates) {
    if (usedExpected.has(c.ei) || usedPredicted.has(c.pi)) continue;
    usedExpected.add(c.ei);
    usedPredicted.add(c.pi);
    pairs.push(c);
  }
  return {
    pairs: pairs.sort((a, b) => a.ei - b.ei),
    missed: expectedSections.map((_, i) => i).filter(i => !usedExpected.has(i)),
    extra: predictedSections.map((_, i) => i).filter(i => !usedPredicted.has(i)),
  };
}

// --- Scoring --------------------------------------------------------------

function sectionsOf(parse) {
  return parse?.sections?.sections ?? [];
}

// Every check is worth one point:
//   - each of the 3 gauge fields
//   - each expected section: 1 for finding it, plus 1 per field in
//     SECTION_FIELDS (a missed section loses all of these)
//   - each extra section the answer key doesn't have: 1 lost point
//     (it would get stamped somewhere it shouldn't)
function scoreParse(expected, predicted) {
  const mistakes = [];
  let correct = 0;
  let total = 0;

  for (const field of GAUGE_FIELDS) {
    total++;
    if (expected[field] === predicted[field]) correct++;
    else mistakes.push(`gauge ${field}: expected ${expected[field]}, got ${predicted[field]}`);
  }

  const expSections = sectionsOf(expected);
  const predSections = sectionsOf(predicted);
  const { pairs, missed, extra } = matchSections(expSections, predSections);

  let fieldsRight = 0;
  for (const { ei, pi } of pairs) {
    const exp = expSections[ei];
    const pred = predSections[pi];
    correct++;
    total++;
    const label = normalizeName(exp.name) === normalizeName(pred.name) ? `"${exp.name}"` : `"${exp.name}" (found as "${pred.name}")`;
    for (const field of SECTION_FIELDS) {
      total++;
      if (exp[field] === pred[field]) {
        correct++;
        fieldsRight++;
      } else {
        mistakes.push(`${label} ${field}: expected ${exp[field]}, got ${pred[field]}`);
      }
    }
  }
  for (const ei of missed) {
    total += 1 + SECTION_FIELDS.length;
    mistakes.push(`missed section "${expSections[ei].name}"`);
  }
  for (const pi of extra) {
    total++;
    mistakes.push(`extra section "${predSections[pi].name}"`);
  }

  return {
    correct,
    total,
    accuracy: total ? correct / total : 0,
    sectionsExpected: expSections.length,
    sectionsFound: pairs.length,
    sectionsExtra: extra.length,
    fieldsChecked: pairs.length * SECTION_FIELDS.length,
    fieldsRight,
    mistakes,
  };
}

// --- Where parses come from -----------------------------------------------

async function nextRunFolderName() {
  const date = new Date().toISOString().slice(0, 10);
  let existing = [];
  try {
    existing = await fs.readdir(scoreRunsDir);
  } catch {
    // scoreRuns/ doesn't exist yet
  }
  const pattern = new RegExp(`^${date}-(\\d+)$`);
  const used = existing.map(name => Number(pattern.exec(name)?.[1] ?? 0));
  return `${date}-${String(Math.max(0, ...used) + 1).padStart(2, "0")}`;
}

// Parses made at a different size than the answer key's can't be compared, so
// they're skipped.
async function loadSavedParses(dir, entry, sizes) {
  const savedSize = sizes.get(entry.file);
  if (savedSize !== undefined && savedSize !== String(entry.preferredSizeLabel)) {
    return { skipped: `parsed at size "${savedSize}", answer key is size "${entry.preferredSizeLabel}"` };
  }
  const runs = await readRuns(path.join(dir, entry.base));
  if (!runs) return { skipped: "not in that folder" };
  return runs.length ? { runs } : { skipped: "no saved parses" };
}

async function parseLive(entry, size, prefix, repeat, runDir, parsePattern) {
  const pdfPath = await findSamplePdf(entry.file);
  if (!pdfPath) return { skipped: `${entry.file} isn't in ${sampleDir} or its subfolders` };
  let pdf;
  try {
    pdf = await fs.readFile(pdfPath);
  } catch (err) {
    return { skipped: `${entry.file} can't be read (${shortError(err)})` };
  }
  const fileDir = path.join(runDir, entry.base);
  await fs.mkdir(fileDir, { recursive: true });
  const runs = [];
  for (let i = 1; i <= repeat; i++) {
    try {
      const parse = await parsePattern(pdf, size);
      await fs.writeFile(path.join(fileDir, `${prefix}run-${i}-parse.json`), JSON.stringify(parse, null, 2));
      runs.push({ run: i, parse });
    } catch (err) {
      runs.push({ run: i, error: shortError(err) });
    }
  }
  return { runs };
}

// --- Stamps ---------------------------------------------------------------

// Every key, and the files that couldn't be read. These are edited by hand, so
// one bad file shouldn't stop the rest.
async function loadStampKeys() {
  let names;
  try {
    names = (await fs.readdir(stampKeyDir)).filter(n => n.endsWith(".json")).sort();
  } catch {
    return { keys: [], unreadable: [] };
  }
  const keys = [];
  const unreadable = [];
  for (const name of names) {
    try {
      keys.push(parseStampKey(await fs.readFile(path.join(stampKeyDir, name), "utf8")));
    } catch (err) {
      // Named after its pattern, which is how --files can tell whether to show it.
      unreadable.push({ file: `${name.split("--")[0]}.pdf`, label: name, runs: [], skipped: `the key can't be read (${shortError(err)})` });
    }
  }
  return { keys, unreadable };
}

// What every result says about its key. Entries nobody has approved aren't scored.
const describeKey = key => ({
  label: stampLabel(key),
  lost: key.lost?.length ?? 0,
  unchecked: [...key.stamps, ...key.notes].filter(e => !e.approved).length,
});
const stampLabel = key => `${key.file.replace(/\.pdf$/i, "")}, ${key.size} at ${key.knitter.sts}x${key.knitter.rows}`;

// --- Reporting ------------------------------------------------------------

const pct = x => `${(x * 100).toFixed(1)}%`;

function summarize(fileResults) {
  const scores = fileResults.flatMap(f => f.runs.filter(r => r.score).map(r => r.score));
  const sum = key => scores.reduce((acc, s) => acc + s[key], 0);
  const sectionsPredicted = sum("sectionsFound") + sum("sectionsExtra");
  return {
    runsScored: scores.length,
    runsFailed: fileResults.reduce((acc, f) => acc + f.runs.filter(r => r.error).length, 0),
    filesSkipped: fileResults.filter(f => f.skipped).length,
    accuracy: sum("total") ? sum("correct") / sum("total") : 0,
    sectionsFoundRate: sum("sectionsExpected") ? sum("sectionsFound") / sum("sectionsExpected") : 0,
    extraSectionRate: sectionsPredicted ? sum("sectionsExtra") / sectionsPredicted : 0,
    numbersRightRate: sum("fieldsChecked") ? sum("fieldsRight") / sum("fieldsChecked") : 0,
  };
}

// Below this share of checks passed, a pattern counts as not handled.
const NOT_HANDLED_BELOW = 0.5;

// Fully: every parse check and every stamp passed on every run, and no stamp
// key was skipped (an unchecked stamp isn't a passed one). Not handled:
// skipped, a failed run, or under NOT_HANDLED_BELOW of its checks passed.
// Partly: anything between.
function handledCounts(fileResults) {
  const counts = { fully: 0, partly: 0, notHandled: 0 };
  for (const f of fileResults) {
    const scored = f.runs.filter(r => r.score);
    const stampScores = f.stamps.flatMap(s => s.runs.filter(r => r.score).map(r => r.score));
    const mean = scored.length ? scored.reduce((acc, r) => acc + r.score.accuracy, 0) / scored.length : 0;
    const failedRun = f.runs.some(r => r.error) || f.stamps.some(s => s.runs.some(r => r.error));
    if (f.skipped || failedRun || mean < NOT_HANDLED_BELOW) counts.notHandled++;
    else if (scored.every(r => r.score.mistakes.length === 0) && !f.stamps.some(s => s.skipped) && stampScores.every(s => s.wrong + s.missing + s.extra === 0)) counts.fully++;
    else counts.partly++;
  }
  return counts;
}

function formatAggregateReport(fileResults, overall, source) {
  const { fully, partly, notHandled } = handledCounts(fileResults);
  const total = fully + partly + notHandled;
  const rate = n => (total ? pct(n / total) : "-");
  return [
    `Source: ${source}`,
    "",
    `Patterns: ${total}`,
    `Fully handled:     ${fully}  (${rate(fully)})`,
    `Partly handled:    ${partly}  (${rate(partly)})`,
    `Not handled:       ${notHandled}  (${rate(notHandled)})`,
    "",
    `Overall accuracy:  ${pct(overall.accuracy)}`,
    `Sections found:    ${pct(overall.sectionsFoundRate)}`,
    `Extra sections:    ${pct(overall.extraSectionRate)}`,
    `Numbers right:     ${pct(overall.numbersRightRate)}`,
    `Runs scored: ${overall.runsScored}, failed: ${overall.runsFailed}, files skipped: ${overall.filesSkipped}`,
    `Stamps right:      ${stampPercent(overall.stamps)}  (${overall.stamps.right} of ${overall.stamps.expected})`,
    `Stamps that differ from the key but fit the sums: ${overall.stamps.fits}`,
    `Stamps wrong: ${overall.stamps.wrong}, missing: ${overall.stamps.missing}, extra: ${overall.stamps.extra}`,
  ].join("\n");
}

function formatReport(fileResults, stampResults, overall, source) {
  const lines = [];
  lines.push(`Source: ${source}`);
  lines.push("");
  lines.push(`Overall accuracy:      ${pct(overall.accuracy)}   (share of all checks passed)`);
  lines.push(`Sections found:        ${pct(overall.sectionsFoundRate)}   (of the sections the answer key has)`);
  lines.push(`Extra sections:        ${pct(overall.extraSectionRate)}   (of the sections the parser returned)`);
  lines.push(`Numbers right:         ${pct(overall.numbersRightRate)}   (counts and repeats, in sections it did find)`);
  lines.push(`Runs scored: ${overall.runsScored}, failed: ${overall.runsFailed}, files skipped: ${overall.filesSkipped}`);
  lines.push("");

  const width = Math.max(...fileResults.map(f => f.file.length));
  lines.push("Parse accuracy by pattern:");
  for (const f of fileResults) {
    if (f.skipped) {
      lines.push(`${f.file.padEnd(width)}  skipped: ${f.skipped}`);
      continue;
    }
    const scored = f.runs.filter(r => r.score);
    const accs = scored.map(r => r.score.accuracy);
    const mean = accs.length ? accs.reduce((a, b) => a + b, 0) / accs.length : null;
    let cell = mean === null ? "  -   " : pct(mean).padStart(6);
    if (accs.length > 1) cell += `  (runs: ${accs.map(a => pct(a)).join(", ")})`;
    const failed = f.runs.filter(r => r.error).length;
    if (failed) cell += `  ${failed} run(s) failed`;
    lines.push(`${f.file.padEnd(width)}  ${cell}`);
  }
  return [...lines, "", ...formatStampReport(stampResults)].join("\n");
}

function formatMistakes(fileResults) {
  const lines = [];
  for (const f of fileResults) {
    const runLines = [];
    f.runs.forEach(r => {
      if (r.error) runLines.push(`  run ${r.run}: FAILED (${r.error})`);
      else if (r.score.mistakes.length) {
        runLines.push(`  run ${r.run}: ${r.score.correct}/${r.score.total}`);
        for (const m of r.score.mistakes) runLines.push(`    - ${m}`);
      }
    });
    runLines.push(...f.stamps.flatMap(formatStampMistakes));
    if (runLines.length) {
      lines.push(`${f.file} (size ${f.preferredSizeLabel})`);
      lines.push(...runLines, "");
    }
  }
  return lines.length ? lines.join("\n") : "No mistakes.\n";
}

// --- Main -----------------------------------------------------------------

async function main() {
  const opts = parseArgs();
  const answerKey = await loadAnswerKey();
  const entries = answerKey.filter(e => matchesFilters(e.file, opts.files));
  if (entries.length === 0) {
    console.error(`No reviewed answer-key files${opts.files ? " match --files" : ""} in ${path.relative(repoRoot, answerKeyDir)}/.`);
    process.exit(1);
  }

  await loadDotEnv();
  const { extractPatternText, parsePattern, keepOnlyPrintedRowCounts, stampPattern } = await import("../dist/pipeline/extractStampText.js");
  const { keys: stampKeys, unreadable } = await loadStampKeys();
  if (stampKeys.length && !hasSampleDir()) console.warn(`${missingMessage}\nScoring the parses only: every stamp key will be skipped.\n`);
  // Uses the answer key's saved pattern text for both sides, so the same
  // section ranges and size list decide what counts as printed.
  const applyRowRule = (entry, parse) => keepOnlyPrintedRowCounts(parse, entry.patternText, entry.preferredSizeLabel);

  let outDir;
  let source;
  let getRuns;
  // The same, for a stamp key's size when it isn't the answer key's.
  let getStampRuns;
  if (opts.from) {
    outDir = opts.from;
    source = `saved parses in ${path.relative(repoRoot, opts.from)}`;
    const sizes = await savedSizes(opts.from);
    getRuns = entry => loadSavedParses(opts.from, entry, sizes);
    getStampRuns = async (entry, size) => {
      const runs = await runsAtSize(opts.from, entry.file, size, sizes);
      return runs.length ? { runs } : { skipped: `no saved parses at size "${size}"` };
    };
  } else {
    outDir = path.join(scoreRunsDir, await nextRunFolderName());
    await fs.mkdir(outDir, { recursive: true });
    source = `live parses, ${opts.repeat} run(s) per pattern, saved to ${path.relative(repoRoot, outDir)}`;
    getRuns = entry => parseLive(entry, entry.preferredSizeLabel, "", opts.repeat, outDir, parsePattern);
    getStampRuns = (entry, size) => parseLive(entry, size, stampPrefix(size), opts.repeat, outDir, parsePattern);
  }

  async function scoreEntryStamps(entry, main) {
    const keys = stampKeys.filter(key => key.file === entry.file);
    if (keys.length === 0) return [];
    const skipAll = skipped => keys.map(key => ({ ...describeKey(key), runs: [], skipped }));
    const pdfPath = await findSamplePdf(entry.file);
    if (!pdfPath) return skipAll(`its PDF isn't in ${sampleDir} or its subfolders`);
    let pdf;
    let patternText;
    try {
      pdf = await fs.readFile(pdfPath);
      ({ patternText } = await extractPatternText(pdf));
    } catch (err) {
      return skipAll(`its PDF can't be read (${shortError(err)})`);
    }
    const bySize = new Map([[String(entry.preferredSizeLabel), main]]);
    const results = [];
    for (const key of keys) {
      const about = describeKey(key);
      if (![...key.stamps, ...key.notes].some(e => e.approved)) {
        results.push({ ...about, runs: [], skipped: "nothing in it is approved" });
        continue;
      }
      const stale = staleEntries(key, patternText);
      if (stale.length) {
        results.push({ ...about, runs: [], skipped: `${stale.length} of its numbers have moved in the pattern's text; run stamp-key on it again` });
        continue;
      }
      if (!bySize.has(key.size)) bySize.set(key.size, await getStampRuns(entry, key.size));
      const { runs, skipped } = bySize.get(key.size);
      if (skipped) {
        results.push({ ...about, runs: [], skipped });
        continue;
      }
      const { sts, rows } = key.knitter;
      const context = buildMatchContext(patternText, key.size);
      const sums = findSums(context);
      const checkFor = parse => {
        const ratios = { sts: sts / Number(parse.stitches_per_4in), rows: rows / Number(parse.rows_per_4in) };
        return (offset, newValue) => checkSums(sums, context.resolved?.position, ratios, offset, newValue);
      };
      results.push({ ...about, runs: await scoreStampRuns(key, runs, parse => stampPattern(pdf, sts, rows, 0, key.size, parse), checkFor) });
    }
    return results;
  }

  console.log(`Scoring ${entries.length} reviewed pattern(s): ${source}\n`);
  // In aggregate mode nothing per pattern is printed.
  const show = opts.aggregate ? () => {} : console.log;
  const fileResults = [];
  for (const entry of entries) {
    const main = await getRuns(entry);
    const { runs, skipped } = main;
    const result = { file: entry.file, preferredSizeLabel: entry.preferredSizeLabel };
    if (skipped) {
      result.skipped = skipped;
      result.runs = [];
      show(`[${entry.file}] skipped: ${skipped}`);
    } else {
      result.runs = runs.map(r => (r.error ? { run: r.run, error: r.error } : { run: r.run, score: scoreParse(applyRowRule(entry, entry.expected), applyRowRule(entry, r.parse)) }));
      const summary = result.runs.map(r => (r.error ? "failed" : pct(r.score.accuracy))).join(", ");
      show(`[${entry.file}] ${summary}`);
    }
    result.stamps = await scoreEntryStamps(entry, main);
    for (const s of result.stamps) show(`    stamps, ${s.label}: ${s.skipped ? "skipped" : s.runs.map(r => (r.score ? stampPercent(r.score) : "failed")).join(", ")}`);
    fileResults.push(result);
  }

  // Keys are scored with their pattern's parses, so one without a reviewed
  // answer key has nothing to go on.
  const noAnswerKey = stampKeys
    .filter(key => matchesFilters(key.file, opts.files) && !answerKey.some(e => e.file === key.file))
    .map(key => ({ ...describeKey(key), runs: [], skipped: "the pattern has no reviewed answer key" }));
  const stampResults = [...fileResults.flatMap(f => f.stamps), ...noAnswerKey, ...unreadable.filter(u => matchesFilters(u.file, opts.files))];
  const overall = { ...summarize(fileResults), stamps: summarizeStamps(stampResults) };

  if (opts.aggregate) {
    const report = formatAggregateReport(fileResults, overall, source);
    console.log(`\n${report}`);
    // Only the totals are written. report.json keeps just the sizes, which
    // --from needs to re-score these parses. The parses themselves are still
    // saved in the folder, so keep it away from whoever is fixing the code.
    await fs.writeFile(path.join(outDir, `${opts.from ? "rescore-" : ""}aggregate.txt`), report + "\n");
    if (!opts.from) {
      await fs.writeFile(path.join(outDir, "report.json"), JSON.stringify({ overall, files: fileResults.map(f => ({ file: f.file, preferredSizeLabel: f.preferredSizeLabel })) }, null, 2));
    }
    return;
  }

  const report = formatReport(fileResults, stampResults, overall, source);
  console.log(`\n${report}`);

  // Re-scoring a saved folder writes score files beside the parses and
  // leaves its report.json alone (it records the sizes those parses used).
  const prefix = `${opts.from ? "rescore-" : ""}`;
  await fs.writeFile(path.join(outDir, `${prefix}score.txt`), report + "\n");
  await fs.writeFile(path.join(outDir, `${prefix}mistakes.txt`), formatMistakes(fileResults));
  if (!opts.from) {
    await fs.writeFile(path.join(outDir, "report.json"), JSON.stringify({ overall, files: fileResults }, null, 2));
  }
  console.log(`\nEvery wrong answer is listed in ${path.relative(repoRoot, path.join(outDir, `${prefix}mistakes.txt`))}`);
}

await main();
