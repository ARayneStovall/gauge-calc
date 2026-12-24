// Shows what the meaning-based raglan solver (src/patterns/raglanSolver.ts)
// finds in saved parses' PDFs, with no wording tables involved. Free: no LLM
// calls. Needs the private evalData repo and the sample PDFs.
//
//   npm run build && node scripts/probe_raglan_solver.mjs            every pattern
//   node scripts/probe_raglan_solver.mjs Southwood TLK               names containing these
//   node scripts/probe_raglan_solver.mjs --words                     print the words before each number
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSamplePdf } from "./sampleDir.mjs";
import { extractPatternText } from "../dist/pipeline/pdfText.js";
import { buildMatchContext } from "../dist/pipeline/parse.js";
import { solveRaglan } from "../dist/patterns/raglanSolver.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const words = args.includes("--words");
const names = args.filter(a => !a.startsWith("--"));

const sectionCounts = parse => (parse?.sections?.sections ?? []).map(s => Number(s.stitch_count)).filter(n => n > 0);
const noParse = args.includes("--no-parse");

// One parse per pattern: the first run of each.
const items = new Map();
for (const set of ["sample", "new"]) {
    const dir = path.join(root, "evalData", "compare", set);
    for (const name of fs.readdirSync(dir).sort()) {
        const { file, size, parse } = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        if (file && !items.has(file)) items.set(file, { file, size: size || "", set, counts: sectionCounts(parse) });
    }
}

const show = (tuple, text) => {
    const at = tuple.lists[0]?.offsets.find(o => o !== null) ?? tuple.plain[0];
    const before = words && at !== undefined ? ` «${text.slice(Math.max(0, at - 28), at).replace(/\s+/g, " ")}»` : "";
    const values = tuple.values.every(v => v === tuple.values[0]) ? `${tuple.values[0]} (every size)` : `[${tuple.values.slice(0, 5).join(",")}${tuple.values.length > 5 ? ",…" : ""}]`;
    return `${values} x${tuple.lists.length + tuple.plain.length}${before}`;
};

for (const { file, size, counts } of items.values()) {
    if (names.length && !names.some(n => file.includes(n))) continue;
    const pdf = await findSamplePdf(file);
    if (!pdf) { console.log(`${file}: PDF not found`); continue; }
    const { patternText } = await extractPatternText(fs.readFileSync(pdf));
    const context = buildMatchContext(patternText, size);
    const report = solveRaglan(context, noParse ? [] : counts);
    console.log(`\n${file} (size "${size}", position ${context.resolved?.position}, ${report.sizes} sizes): ${report.candidates} candidates, ${report.found} found vs ${report.chance} by chance, ${report.solutions.length} solutions, ${report.solutions.filter(s => s.underarm).length} with underarm`);
    for (const s of report.solutions.slice(0, 4)) {
        console.log(`  total ${s.total.slice(0, 5).join(",")}… ${s.totalPrinted ? "printed " + show(s.totalPrinted, patternText) : "not printed"}  seam ${s.seam}`);
        console.log(`  sleeve ${show(s.sleeve, patternText)}  frontBack ${show(s.frontBack, patternText)}`);
        console.log(`  start ${show(s.start, patternText)}  units ${s.units.slice(0, 5).join(",")}  repeats ${s.repeats.map(r => `${r.written} written, ${r.perUnit}/unit + ${show(r.tuple, patternText)}`).join(" | ")}`);
        console.log(s.underarm ? `  underarm ${show(s.underarm, patternText)}  onNeedles ${show(s.onNeedles, patternText)}` : "  no underarm found: which part is the sleeve is a guess");
        if (s.parse) console.log(`  parse agrees at size ${s.parse.size + 1}: ${s.parse.roles.join(", ")}`);
        if (s.startParts.length) console.log(`  start parts printed: ${s.startParts.map(t => show(t, patternText)).join(" ")}`);
    }
}
