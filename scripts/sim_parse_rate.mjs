// How many of each pattern's headed rows the row parser understands in full.
//   npm run build && node scripts/sim_parse_rate.mjs [--blocked] <pdf or folder>...
import fs from "node:fs";
import path from "node:path";
import { extractPatternText } from "../dist/pipeline/extractStampText.js";
import { findRows } from "../dist/sim/findRows.js";
import { parseRow } from "../dist/sim/parseRow.js";

const args = process.argv.slice(2);
const showBlocked = args.includes("--blocked");
const files = args.filter(a => a !== "--blocked").flatMap(a =>
    fs.statSync(a).isDirectory() ? fs.readdirSync(a).filter(f => f.endsWith(".pdf")).map(f => path.join(a, f)) : [a]);

let rows = 0, parsed = 0, assumed = 0;
const blockers = new Map();
for (const file of files) {
    let text;
    try { text = (await extractPatternText(fs.readFileSync(file))).patternText; } catch { continue; }
    const found = findRows(text);
    let good = 0;
    for (const row of found) {
        const result = parseRow(row.text);
        if (result.ok) { good++; if (result.assumed) assumed++; continue; }
        const word = result.blockedAt.match(/^[a-z’']+|^\S/i)?.[0].toLowerCase() ?? "(nothing read)";
        const entry = blockers.get(word) ?? { count: 0, files: new Set(), example: result.blockedAt.slice(0, 70) };
        entry.count++;
        entry.files.add(file);
        blockers.set(word, entry);
    }
    rows += found.length;
    parsed += good;
    console.log(`${path.basename(file).slice(0, 44).padEnd(44)} ${good}/${found.length}`);
}
console.log(`TOTAL: ${parsed}/${rows} rows parsed (${rows ? Math.round(100 * parsed / rows) : 0}%), ${assumed} of them assumed`);
if (showBlocked) {
    for (const [word, e] of [...blockers].sort((a, b) => b[1].files.size - a[1].files.size || b[1].count - a[1].count).slice(0, 30))
        console.log(`${word.padEnd(14)} ${String(e.count).padStart(3)} rows, ${String(e.files.size).padStart(2)} patterns | ${e.example.replace(/\s+/g, " ")}`);
}
