// Which patterns does each stage of the calculator change? Switches the stages
// off one at a time and counts the saved patterns, and the numbers in them,
// that come out differently. A stage that only ever changes one pattern is
// probably fitted to it. It shows that a stage did something, not that what it
// did was right (npm run score does that). No LLM calls.
//
//   npm run build && node scripts/rule_coverage.mjs
//   node scripts/rule_coverage.mjs --set new          only one set of parses
//   node scripts/rule_coverage.mjs --files "a,b"      names containing these
//   node scripts/rule_coverage.mjs --readers          leave the garment readers on
//   node scripts/rule_coverage.mjs --jobs 2           patterns at a time (default 3)
//   node scripts/rule_coverage.mjs --patterns         name the patterns under each stage
//
// Uses the first run of each pattern in evalData/compare/, at the pattern's
// gauge x1.2. The garment readers are off unless asked for: they settle numbers
// first, which hides the stages after them.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSamplePdf } from "./sampleDir.mjs";

const self = fileURLToPath(import.meta.url);
const root = path.join(path.dirname(self), "..");
const args = process.argv.slice(2);
const value = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;

// Each stage's functions, by built file, and what each returns when it finds
// nothing to do.
const sectionsAsTheyAre = sections => sections;
const none = () => [];
const STAGES = {
    castOnSplit: { "rules/castOnSplit.js": { readCastOnSplit: () => ({ placed: [], kept: [], notes: [] }) } },
    spelledRepeats: { "rules/rowRepeats.js": { findSpelledRepeats: none } },
    countRuns: { "rules/countRuns.js": { findSplits: none } },
    loneTotals: { "pipeline/loneTotals.js": { alignLoneTotals: () => ({ placed: [], leftAsPrinted: [] }) } },
    repeatSteps: { "pipeline/repeatSteps.js": { findRepeatSteps: none } },
    partCounts: { "rules/partCounts.js": { settlePartTotals: none, findPartLists: none, rescalePartCounts: () => ({ placed: [], taken: [] }) } },
    underarm: { "rules/underarm.js": { alignUnderarms: () => ({ placed: [], taken: [], shared: [] }), underarmEndMultiples: () => new Map() } },
    shaping: { "pipeline/shaping.js": { alignShaping: sectionsAsTheyAre, alignShapingEnds: sections => ({ sections, notes: [] }) } },
    sockTargets: { "pipeline/sockTargets.js": { alignSock: sectionsAsTheyAre, buildHeelTargets: none, buildToeTargets: none } },
    ribbedEdges: { "pipeline/ribbedEdges.js": { alignRibbedEdges: sectionsAsTheyAre } },
    cuffPanel: { "rules/techniques/cuffPanel.js": { readCuffPanels: none } },
    openings: { "rules/techniques/openings.js": { buildArmHoleTargets: none } },
};

// ---- one pattern, in its own process so that memory doesn't build up ----

// Puts a switch in front of each stage's functions as they're loaded, so the
// app needs no code for this.
function addSwitches() {
    const state = { off: null, used: new Set() };
    const same = (a, b) => a instanceof Map ? a.size === b.size : JSON.stringify(a) === JSON.stringify(b);
    globalThis.ruleCoverage = (stage, file, name, run, given) => {
        const nothing = STAGES[stage][file][name];
        if (state.off === stage) return nothing(...given);
        // Some stages change the sections they're given and return little else.
        const lists = given.filter(Array.isArray);
        const before = JSON.stringify(lists);
        const result = run(...given);
        if (JSON.stringify(lists) !== before || !same(result, nothing(...given))) state.used.add(stage);
        return result;
    };
    registerHooks({
        load(url, context, next) {
            const loaded = next(url, context);
            for (const [stage, files] of Object.entries(STAGES)) {
                for (const [file, functions] of Object.entries(files)) {
                    if (!url.endsWith(`/dist/${file}`)) continue;
                    let source = String(loaded.source);
                    for (const name of Object.keys(functions)) {
                        const opening = `function ${name}(`;
                        // A renamed function would otherwise look like a stage that never fires.
                        if (source.split(opening).length !== 2) throw new Error(`${file} should define ${name} once: update STAGES in rule_coverage.mjs`);
                        source = source.replace(opening, `function ${name}(...given) { return globalThis.ruleCoverage(${JSON.stringify(stage)}, ${JSON.stringify(file)}, ${JSON.stringify(name)}, ${name}WithoutSwitch, given); }\nfunction ${name}WithoutSwitch(`);
                    }
                    return { ...loaded, source };
                }
            }
            return loaded;
        }
    });
    return state;
}

async function measure(parsePath) {
    const { file, size, parse } = JSON.parse(fs.readFileSync(parsePath, "utf8"));
    const gauge = [parse.stitches_per_4in, parse.rows_per_4in].map(n => Math.round(Number(n) * 1.2));
    const pdfPath = await findSamplePdf(file);
    if (!pdfPath) return { skipped: "no PDF" };
    if (!gauge.every(n => n > 0)) return { skipped: "no gauge" };
    const pdf = fs.readFileSync(pdfPath);
    const state = addSwitches();
    const { readerSwitch, stampPattern } = await import("../dist/pipeline/extractStampText.js");
    readerSwitch.off = !args.includes("--readers");
    const stampsWithout = async stage => {
        state.off = stage;
        const { stamps } = await stampPattern(pdf, gauge[0], gauge[1], 0, size || "3", structuredClone(parse));
        return new Map(stamps.map(s => [s.numberOffset, s.rescaledNumber]));
    };
    const all = await stampsWithout(null);
    const changed = {};
    // A stage that found nothing to do can't change anything.
    for (const stage of [...state.used]) {
        const without = await stampsWithout(stage);
        const count = [...new Set([...all.keys(), ...without.keys()])].filter(offset => all.get(offset) !== without.get(offset)).length;
        if (count) changed[stage] = count;
    }
    return { stamps: all.size, changed };
}

// ---- every pattern ----

async function main() {
    const sets = value("--set") ? [value("--set")] : ["sample", "new"];
    const names = value("--files")?.split(",");
    const jobs = Math.max(1, Number(value("--jobs")) || 3);
    const queue = [];
    for (const set of sets) {
        const dir = path.join(root, "evalData", "compare", set);
        const seen = new Set();
        for (const name of fs.readdirSync(dir).filter(n => n.endsWith(".json")).sort()) {
            const { file } = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
            if (seen.has(file) || (names && !names.some(n => file.includes(n)))) continue;
            seen.add(file);
            queue.push({ set, file, parsePath: path.join(dir, name) });
        }
    }
    const results = [];
    const passedOn = args.includes("--readers") ? ["--readers"] : [];
    const work = async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
            const { set, file, parsePath } = item;
            const result = await new Promise(done => execFile(process.execPath, [self, "--measure", parsePath, ...passedOn], { maxBuffer: 1e8 }, (error, stdout) => {
                const line = stdout.split("\n").find(l => l.startsWith("RESULT "));
                done(line && !error ? JSON.parse(line.slice(7)) : { failed: String(error?.message ?? "no result").split("\n").slice(0, 3).join(" ") });
            }));
            results.push({ set, file, ...result });
        }
    };
    await Promise.all(Array.from({ length: jobs }, work));

    for (const r of results.filter(r => r.skipped || r.failed)) console.log(`${r.failed ? "FAILED" : "skipped"}: ${r.set} | ${r.file}: ${r.failed ?? r.skipped}`);
    const measured = results.filter(r => r.changed).sort((a, b) => a.file.localeCompare(b.file));
    const tally = (set, stage) => {
        const hits = measured.filter(r => r.set === set && r.changed[stage]);
        return `${String(hits.length).padStart(2)} patterns, ${String(hits.reduce((sum, r) => sum + r.changed[stage], 0)).padStart(3)} numbers`;
    };
    for (const set of sets) {
        const own = measured.filter(r => r.set === set);
        console.log(`${set}: ${own.length} patterns, ${own.reduce((sum, r) => sum + r.stamps, 0)} numbers stamped`);
    }
    console.log(`\n${"stage".padEnd(15)}| ${sets.map(set => set.padEnd(24)).join("| ")}`);
    for (const stage of Object.keys(STAGES)) {
        console.log(`${stage.padEnd(15)}| ${sets.map(set => tally(set, stage).padEnd(24)).join("| ")}`);
        if (args.includes("--patterns")) for (const r of measured.filter(r => r.changed[stage])) console.log(`    ${r.set} | ${r.file}: ${r.changed[stage]}`);
    }
    if (results.some(r => r.failed)) process.exitCode = 1;
}

if (args[0] === "--measure") {
    const result = await measure(args[1]);
    console.log(`RESULT ${JSON.stringify(result)}`);
} else await main();
