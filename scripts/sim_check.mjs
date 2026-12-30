// Checks each pattern's printed stitch counts by following its headed rows.
//   npm run build && node scripts/sim_check.mjs [--failed] <pdf or folder>...
// "After rows" counts are those printed within 300 characters of a headed row.
import fs from "node:fs";
import path from "node:path";
import { extractPatternText } from "../dist/pipeline/extractStampText.js";
import { checkPattern } from "../dist/sim/check.js";
import { findRows } from "../dist/sim/findRows.js";

const args = process.argv.slice(2);
const showFailed = args.includes("--failed");
const files = args.filter(a => a !== "--failed").flatMap(a =>
    fs.statSync(a).isDirectory() ? fs.readdirSync(a).filter(f => f.endsWith(".pdf")).map(f => path.join(a, f)) : [a]);

const byKind = {};
const total = { confirmed: 0, failed: 0, unchecked: 0, rowFailures: 0 };
for (const file of files) {
    let text;
    try { text = (await extractPatternText(fs.readFileSync(file))).patternText; } catch { continue; }
    const rows = findRows(text);
    const near = offset => rows.some(r => offset >= r.offset && offset <= text.indexOf(r.text, r.offset) + r.text.length + 300);
    const { counts, rowFailures } = checkPattern(text);
    const mine = { confirmed: 0, failed: 0, unchecked: 0 };
    for (const c of counts.filter(c => near(c.offset))) {
        mine[c.verdict]++;
        const kind = (byKind[c.kind] ??= { confirmed: 0, failed: 0, unchecked: 0 });
        kind[c.verdict]++;
    }
    for (const k of Object.keys(mine)) total[k] += mine[k];
    const failedRows = [...new Map(rowFailures.map(f => [f.offset, f])).values()];
    total.rowFailures += failedRows.length;
    console.log(`${path.basename(file).slice(0, 40).padEnd(40)} confirmed ${mine.confirmed}, failed ${mine.failed}, unchecked ${mine.unchecked}${failedRows.length ? `, rows failed ${failedRows.length}` : ""}`);
    if (!showFailed) continue;
    const around = offset => text.slice(Math.max(0, offset - 220), offset + 90).replace(/\s+/g, " ");
    for (const c of counts.filter(c => c.verdict === "failed" && near(c.offset))) console.log(`  [${c.kind}] ${c.detail.slice(0, 120)}\n      …${around(c.offset)}…`);
    for (const f of failedRows) console.log(`  [row] ${f.reason}\n      …${around(f.offset + 200)}…`);
}
const all = total.confirmed + total.failed + total.unchecked;
console.log(`TOTAL after rows: ${total.confirmed} confirmed, ${total.failed} failed, ${total.unchecked} unchecked; checked ${all ? Math.round(100 * (total.confirmed + total.failed) / all) : 0}%. Rows that failed: ${total.rowFailures}`);
for (const [kind, v] of Object.entries(byKind)) console.log(`  ${kind}: ${v.confirmed} confirmed, ${v.failed} failed, ${v.unchecked} unchecked`);
