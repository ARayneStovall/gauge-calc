// What would the general solver (src/rules/relationSolver.ts) answer? It stamps
// nothing: it prints its answers and scores them against the stamp keys in
// evalData/stamps/, with the garment readers off. No LLM calls.
//
//   npm run build && node scripts/solve_relations.mjs --from <saved parses>[,<more>]
//   ... --files "a,b"   names containing these
//   ... --show          print every answer
//   ... --mistakes      print what the key says is wrong or missing
//
// Three scores, each over every keyed number and every saved run: the general
// rules alone, the solver alone, and the general rules with the solver filling
// in what they left, having been told what they stamped. Saved parses are
// looked for in each --from folder in order. It also counts why keyed numbers
// are still not right with both.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSamplePdf } from "./sampleDir.mjs";
import { extractPatternText, readerSwitch, stampPattern } from "../dist/pipeline/extractStampText.js";
import { buildMatchContext, prepareParse } from "../dist/pipeline/parse.js";
import { ROW_UNIT_REGEX } from "../dist/rules/matchRules.js";
import { findRelations } from "../dist/rules/relations.js";
import { solveRelations } from "../dist/rules/relationSolver.js";
import { runsAtSize, savedSizes } from "../dist/scoring/savedParses.js";
import { parseStampKey, scoreStamps, staleEntries } from "../dist/scoring/stampScore.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const from = value("--from")?.split(",").map(d => path.resolve(d));
if (!from) {
    console.error("Say where the saved parses are: --from <folder>[,<folder>]");
    process.exit(1);
}
const names = value("--files")?.split(",");
readerSwitch.off = true;

const folders = await Promise.all(from.map(async dir => ({ dir, sizes: await savedSizes(dir) })));
async function savedParses(file, size) {
    for (const { dir, sizes } of folders) {
        const runs = (await runsAtSize(dir, file, size, sizes)).filter(r => r.parse);
        if (runs.length) return runs.map(r => r.parse);
    }
    return [];
}

const ROWS = ["rules alone", "solver alone", "rules + solver"];
const totals = new Map(ROWS.map(row => [row, { expected: 0, right: 0, wrong: 0, missing: 0, extra: 0 }]));
// Why a keyed number isn't right, roughly: what kind of number it is and
// whether any tie reaches it.
const misses = new Map();
function countMisses(key, stamped, patternText, context) {
    const drawn = new Map(stamped.stamps.map(s => [s.numberOffset, s.rescaledNumber]));
    const tied = new Map(findRelations(context).flatMap(r => r.terms.flatMap(t => t.list.offsets.map(o => [o, true]))));
    for (const { offset, from, to, approved } of key.stamps) {
        if (!approved || (drawn.get(offset) ?? from) === to) continue;
        const after = patternText.slice(context.slots.get(offset)?.listEnd ?? offset + String(from).length).slice(0, 25);
        const why = drawn.has(offset) ? "stamped wrong"
            : ROW_UNIT_REGEX.test(after) ? "rows, not the solver's job"
            : tied.has(offset) ? "tied, but not answered"
            : context.slots.has(offset) ? "size list with no tie" : "plain number";
        misses.set(why, (misses.get(why) ?? 0) + 1);
    }
}
const stampDir = path.join(root, "evalData", "stamps");
for (const name of fs.readdirSync(stampDir).filter(n => n.endsWith(".json")).sort()) {
    const key = parseStampKey(fs.readFileSync(path.join(stampDir, name), "utf8"));
    if (names && !names.some(n => key.file.includes(n))) continue;
    const pdfPath = await findSamplePdf(key.file);
    const parses = await savedParses(key.file, key.size);
    if (!pdfPath || !parses.length) {
        console.log(`${key.file}: skipped, no ${pdfPath ? "saved parse" : "PDF"}`);
        continue;
    }
    const pdf = fs.readFileSync(pdfPath);
    const { patternText } = await extractPatternText(pdf);
    if (staleEntries(key, patternText).length) {
        console.log(`${key.file}: skipped, its key's numbers have moved`);
        continue;
    }
    for (const parse of parses) {
    const { sts, rows } = key.knitter;
    const rules = await stampPattern(pdf, sts, rows, 0, key.size, parse);

    const prepared = prepareParse(structuredClone(parse), patternText, key.size);
    // The repeat of the section that has this count, if one does.
    const multipleOf = count => Number(prepared.sections.sections.find(s => Number(s.stitch_count) === count)?.repeat_multiple) || 1;
    const context = buildMatchContext(patternText, key.size);
    const ratio = sts / Number(prepared.stitches_per_4in);
    const solution = solveRelations(context, ratio, multipleOf);
    const fitted = solveRelations(context, ratio, multipleOf, new Map(rules.stamps.map(s => [s.numberOffset, s.rescaledNumber])));

    // A number's page is only used to report it.
    const page = offset => key.stamps.find(s => s.offset === offset)?.page ?? 0;
    const asStamps = list => list.map(a => ({ page: page(a.offset), numberOffset: a.offset, originalNumber: String(a.from), rescaledNumber: a.to, text: patternText.slice(Math.max(0, a.offset - 30), a.offset + 20) }));
    const answers = asStamps(solution.answers);
    const has = new Set(rules.stamps.map(s => s.numberOffset));
    const gaps = asStamps(fitted.answers).filter(a => !has.has(a.numberOffset));
    const stamped = {
        "rules alone": rules,
        "solver alone": { stamps: answers, notes: [] },
        "rules + solver": { stamps: [...rules.stamps, ...gaps], notes: rules.notes },
    };
    const line = [];
    for (const row of ROWS) {
        const score = scoreStamps(key, stamped[row]);
        const total = totals.get(row);
        for (const field of Object.keys(total)) total[field] += score[field];
        line.push(`${row} ${score.right}/${score.expected} wrong ${score.wrong + score.extra}`);
        if (row === "rules + solver") countMisses(key, stamped[row], patternText, context);
        if (row === "rules + solver" && args.includes("--mistakes")) for (const m of score.mistakes) console.log(`    ${m}`);
    }
    console.log(`${key.file.slice(0, 36).padEnd(36)} | ${line.join(" | ")} | groups ${solution.groups}, unsolved numbers ${solution.unsolved.length}`);
    if (args.includes("--show")) {
        const near = offset => patternText.slice(Math.max(0, offset - 40), offset + 25).replace(/\s+/g, " ");
        for (const a of solution.answers) console.log(`    ${a.from} -> ${a.to} (${a.kind}) "${near(a.offset)}"`);
    }
    }
}
console.log("");
console.log(`Not right with both: ${[...misses].map(([why, n]) => `${why} ${n}`).join(", ")}`);
for (const [row, t] of totals) console.log(`${row.padEnd(15)} right ${t.right} of ${t.expected}, wrong ${t.wrong}, missing ${t.missing}, extra ${t.extra}`);
