// Plants one wrong number at a time in each pattern (the number plus 1) and
// reports how many the checker catches.
//   npm run build && node scripts/sim_inject.mjs [--per-pattern] <pdf or folder>...
// "Checked area" means a row that has a confirmed count, or for a printed
// count, that the count itself was confirmed.
import fs from "node:fs";
import path from "node:path";
import { extractPatternText } from "../dist/pipeline/extractStampText.js";
import { checkPattern } from "../dist/sim/check.js";
import { findRows } from "../dist/sim/findRows.js";

const args = process.argv.slice(2);
const perPattern = args.includes("--per-pattern");
const files = args.filter(a => a !== "--per-pattern").flatMap(a =>
    fs.statSync(a).isDirectory() ? fs.readdirSync(a).filter(f => f.endsWith(".pdf")).map(f => path.join(a, f)) : [a]);

const LIST = String.raw`\d+(?:\s*[([{]\s*(?:\d+|[-–])(?:\s*[,/]\s*(?:\d+|[-–]))*\s*[)\]}](?:\s*,?\s*\d+(?=\s*[([{]))?)*`;
const spans = (text, source, from = 0) => [...text.matchAll(new RegExp(source, "gi"))].map(m => [from + m.index, from + m.index + m[0].length]);
const inside = (spanList, at) => spanList.some(([start, end]) => at >= start && at < end);
// Numbers that are part of a name, not a quantity.
const NAMES = String.raw`\b\w*\d*tog\b|\bm1\w*|\bs2kp\b|\bsk2p\b|\b(?:rows?|rounds?|rnds?|sizes?)\s*\d+(?:\s*(?:-|–|&|and|to)\s*\d+)?`;

// Every number worth getting wrong, with what kind of number it is.
function targets(text, counts, rows) {
    const printed = counts.map(c => {
        const found = new RegExp(LIST).exec(text.slice(c.offset, c.offset + 200));
        return found ? [c.offset + found.index, c.offset + found.index + found[0].length, c.verdict] : null;
    }).filter(Boolean);
    const names = spans(text, NAMES);
    const repeats = spans(text, String.raw`${LIST}\s*(?:more\s+)?(?:times?\b|time\(s\))`);
    const castOns = spans(text, String.raw`\b(?:cast[- ]?on|CO)\b\s*(?:loosely\s+)?${LIST}`);
    const bodies = rows.map((row, i) => {
        const start = text.indexOf(row.text, row.offset);
        return { start, end: start + row.text.length, from: row.offset, to: rows[i + 1]?.offset ?? text.length };
    });
    return [...text.matchAll(/\d+/g)].flatMap(m => {
        const at = m.index;
        if (inside(names, at)) return [];
        const count = printed.find(([start, end]) => at >= start && at < end);
        const row = bodies.find(b => at >= b.from && at < b.to);
        const checkedRow = !!row && counts.some(c => c.verdict === "confirmed" && c.offset >= row.from && c.offset < row.to);
        if (count) return [{ at, value: m[0], kind: "printed count", covered: count[2] === "confirmed" }];
        if (inside(repeats, at)) return [{ at, value: m[0], kind: "repeat count", covered: checkedRow }];
        if (inside(castOns, at)) return [{ at, value: m[0], kind: "cast on", covered: checkedRow }];
        if (row && at >= row.start && at < row.end) return [{ at, value: m[0], kind: "number in a row", covered: checkedRow }];
        return [];
    });
}

const wrong = checked => ({
    counts: checked.counts.filter(c => c.verdict === "failed").length,
    rows: new Set(checked.rowFailures.map(f => f.offset)).size,
});

const tally = {};
let skipped = 0;
for (const file of files) {
    let text;
    try { text = (await extractPatternText(fs.readFileSync(file))).patternText; } catch { skipped++; continue; }
    const original = checkPattern(text);
    const before = wrong(original);
    let planted = 0, caught = 0;
    for (const target of targets(text, original.counts, findRows(text))) {
        const changed = text.slice(0, target.at) + (Number(target.value) + 1) + text.slice(target.at + target.value.length);
        const after = wrong(checkPattern(changed));
        const byCount = after.counts > before.counts;
        const byRow = after.rows > before.rows;
        const t = (tally[target.kind] ??= { planted: 0, byCount: 0, byRow: 0, caught: 0, covered: 0, coveredCaught: 0 });
        t.planted++;
        planted++;
        if (byCount) t.byCount++;
        if (byRow) t.byRow++;
        if (byCount || byRow) { t.caught++; caught++; }
        if (target.covered) { t.covered++; if (byCount || byRow) t.coveredCaught++; }
    }
    if (perPattern) console.log(`${path.basename(file).slice(0, 40).padEnd(40)} caught ${caught} of ${planted}`);
}

const share = (a, b) => `${a}/${b}${b ? ` (${Math.round(100 * a / b)}%)` : ""}`;
const sum = (kinds, key) => kinds.reduce((n, k) => n + (tally[k]?.[key] ?? 0), 0);
for (const [kind, t] of Object.entries(tally)) console.log(`${kind.padEnd(16)} caught ${share(t.caught, t.planted)}; in checked area ${share(t.coveredCaught, t.covered)}; by a count ${t.byCount}, by a row not fitting ${t.byRow}`);
const instructions = ["number in a row", "repeat count", "cast on"];
console.log(`INSTRUCTIONS     caught ${share(sum(instructions, "caught"), sum(instructions, "planted"))}; in checked area ${share(sum(instructions, "coveredCaught"), sum(instructions, "covered"))}`);
if (skipped) console.log(`${skipped} files not read`);
