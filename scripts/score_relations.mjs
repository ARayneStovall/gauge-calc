// Does a stamped pattern still add up? Finds the relations between its size
// lists that hold in every size (src/rules/relations.ts), stamps it, and counts
// how many still hold with the knitter's numbers. No hand-made key and no LLM
// calls, so it works on any saved parse. It shows that numbers agree with each
// other, not that they're the right ones.
//
//   npm run build && node scripts/score_relations.mjs
//   node scripts/score_relations.mjs --set new        only one set of parses
//   node scripts/score_relations.mjs --files "a,b"    names containing these
//   node scripts/score_relations.mjs --no-readers     with the garment readers off
//
// Uses the first run of each pattern in evalData/compare/, at the pattern's
// gauge x1.1. Patterns with too few sizes to cross-check are left out.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSamplePdf } from "./sampleDir.mjs";
import { extractPatternText, readerSwitch, stampPattern } from "../dist/pipeline/extractStampText.js";
import { buildMatchContext } from "../dist/pipeline/parse.js";
import { findRelations, scoreRelations } from "../dist/rules/relations.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const sets = value("--set") ? [value("--set")] : ["sample", "new"];
const names = value("--files")?.split(",");
readerSwitch.off = args.includes("--no-readers");

for (const set of sets) {
    const dir = path.join(root, "evalData", "compare", set);
    const seen = new Set();
    const total = { patterns: 0, held: 0, broken: 0, untouched: 0 };
    for (const name of fs.readdirSync(dir).filter(n => n.endsWith(".json")).sort()) {
        const { file, size, parse } = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        if (seen.has(file) || (names && !names.some(n => file.includes(n)))) continue;
        seen.add(file);
        const gauge = [parse.stitches_per_4in, parse.rows_per_4in].map(n => Math.round(Number(n) * 1.1));
        const pdfPath = await findSamplePdf(file);
        if (!pdfPath || !gauge.every(n => n > 0)) continue;
        const pdf = fs.readFileSync(pdfPath);
        const context = buildMatchContext((await extractPatternText(pdf)).patternText, size || "3");
        const relations = findRelations(context);
        if (!relations.length) continue;
        const { stamps } = await stampPattern(pdf, gauge[0], gauge[1], 0, size || "3", parse);
        const stamped = new Map(stamps.map(s => [s.numberOffset, s.rescaledNumber]));
        const score = scoreRelations(relations, context.resolved.position, gauge[0] / Number(parse.stitches_per_4in), offset => stamped.get(offset));
        total.patterns++;
        total.held += score.held;
        total.broken += score.broken.length;
        total.untouched += score.untouched;
        console.log(`${set} | ${file.slice(0, 42).padEnd(42)} | held ${score.held} | broken ${score.broken.length} | untouched ${score.untouched}`);
    }
    const checked = total.held + total.broken;
    console.log(`${set} TOTAL: ${total.patterns} patterns, ${total.held} of ${checked} relations with a changed number still hold${checked ? ` (${(100 * total.held / checked).toFixed(0)}%)` : ""}, ${total.untouched} untouched\n`);
}
