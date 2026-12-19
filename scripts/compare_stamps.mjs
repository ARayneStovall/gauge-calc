// Checks that a change moves no stamps it shouldn't: stamps saved parses with
// two builds and lists every difference. No LLM calls, so it's free and gives
// the same answer every time.
//
//   npm run compare -- main                 this checkout against main
//   npm run compare -- main my-branch       two git refs
//   npm run compare -- ../other-checkout    against another checkout's dist/
//   npm run compare -- main --set new       only one set of parses
//   npm run compare -- main --jobs 2        processes per build (default: half the CPUs)
//   npm run compare -- main --parses testRuns/2026-12-19-01
//                                           your own saved parses (see below)
//
// A git ref is built once into the system temp folder and reused. This
// checkout is rebuilt first. Exits 1 when anything differs.
//
// The parses live in the private evalData repo (evalData/compare/):
//   sample/  78 saved parses of the 26 sample patterns (3 runs each, from
//            scoreRuns/2026-12-12-04), each stamped at 16x22, 20x28, 24x32
//            and 28x40: 312 runs.
//   new/     one parse each of 23 patterns without a module (unbuilt/,
//            heldOut/, untested/), at the middle size, stamped at the
//            pattern's gauge x1.1 and at 20x28.
// PDFs come from the sample pattern folder (scripts/sampleDir.mjs).
//
// Without the private repo, use --parses with a folder that npm run test:patterns
// saved (testRuns/<date>-<n>/, or one pattern's folder inside it). Each
// run-N-parse.json in it is stamped at the gauge it was run with, at the
// pattern's own gauge x1.1 (as the "new" set does) and at 20x28, and the PDF is found by name in SAMPLE_PATTERNS_DIR. Make
// the parses once (they cost LLM calls), then compare as often as you like.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findSamplePdf, missingMessage, hasSampleDir } from "./sampleDir.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const parsesDir = path.join(repoRoot, "evalData", "compare");
const ENTRY = path.join("dist", "pipeline", "extractStampText.js");
const SETS = {
    sample: () => [[16, 22], [20, 28], [24, 32], [28, 40]],
    new: parse => {
        const scaled = [parse.stitches_per_4in, parse.rows_per_4in].map(n => Math.round(Number(n) * 1.1));
        return [...(scaled.every(n => n > 0) ? [scaled] : []), [20, 28]];
    }
};

// Saved parses from npm run test:patterns: a run folder holding one folder per
// pattern, or one pattern's folder. summary.json says which PDF and size.
function ownParses(folder) {
    const dirs = fs.readdirSync(folder).some(n => /^run-\d+-parse\.json$/.test(n))
        ? [folder]
        : fs.readdirSync(folder, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(folder, e.name)).sort();
    const items = [];
    for (const dir of dirs) {
        const summaryPath = path.join(dir, "summary.json");
        if (!fs.existsSync(summaryPath)) continue;
        const { file, spec } = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
        if (!file) continue;
        for (const name of fs.readdirSync(dir).sort()) {
            const run = /^run-(\d+)-parse\.json$/.exec(name)?.[1];
            if (!run) continue;
            const parse = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
            const gauges = [[spec?.sts, spec?.row], ...SETS.new(parse)]
                .map(g => g.map(Number))
                .filter((g, i, all) => g.every(n => n > 0) && all.findIndex(h => h[0] === g[0] && h[1] === g[1]) === i);
            items.push({ set: "own", file, size: spec?.preferredSize, run: Number(run), parse, gauges });
        }
    }
    return items;
}

// ---- collecting: one build, run in its own process ----

// Shard `shard` of `shards`: every shards-th parse file, so processes split the work.
async function collect(buildDir, setNames, outFile, shard, shards, ownFolder) {
    const { stampPattern } = await import(pathToFileURL(path.join(buildDir, ENTRY)).href);
    const items = ownFolder
        ? ownParses(ownFolder)
        : setNames.flatMap(set =>
            fs.readdirSync(path.join(parsesDir, set)).filter(n => n.endsWith(".json")).sort().map(name =>
                ({ set, ...JSON.parse(fs.readFileSync(path.join(parsesDir, set, name), "utf8")) })));
    const runs = [];
    for (const [index, { set, file, size, run, parse, gauges }] of items.entries()) {
        if (index % shards !== shard) continue;
        const pdfPath = await findSamplePdf(file);
        const pdf = pdfPath ? fs.readFileSync(pdfPath) : null;
        for (const [sts, rows] of gauges ?? SETS[set](parse)) {
            const key = [set, file, run ? `run ${run}` : null, `${sts}x${rows}`].filter(Boolean).join(" | ");
            if (!pdf) {
                runs.push({ key, missingPdf: true });
                continue;
            }
            try {
                const result = await stampPattern(pdf, sts, rows, 0, size || "3", structuredClone(parse));
                runs.push({
                    key,
                    stamps: result.stamps.map(s => ({ id: `p${s.page}:${s.originalNumber}>${s.rescaledNumber}`, x: Number(s.x.toFixed(2)) })),
                    notes: result.notes.map(n => `p${n.page}: ${n.text}`),
                    missed: (result.missed ?? []).map(m => `p${m.page}:${m.original}@${m.offset}`)
                });
            } catch (error) {
                runs.push({ key, error: String(error?.message ?? error) });
            }
        }
    }
    fs.writeFileSync(outFile, JSON.stringify(runs));
}

// ---- builds ----

function hasBuild(dir) {
    return fs.existsSync(path.join(dir, ENTRY));
}

function git(...args) {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
}

// This checkout (rebuilt), another checkout's dist/, or a git ref built into
// the temp folder (kept, so the next compare against it is instant).
function resolveBuild(spec) {
    if (spec === ".") {
        execFileSync(path.join(repoRoot, "node_modules", ".bin", "tsc"), ["-p", "tsconfig.json"], { cwd: repoRoot, stdio: "inherit" });
        return { dir: repoRoot, label: `this checkout (${git("rev-parse", "--short", "HEAD")}${git("status", "--porcelain", "--", "src") ? ", uncommitted changes" : ""})` };
    }
    const asDir = path.resolve(spec);
    if (fs.existsSync(asDir) && fs.statSync(asDir).isDirectory()) {
        if (!hasBuild(asDir)) throw new Error(`${asDir} has no ${ENTRY}. Run npm run build there first.`);
        return { dir: asDir, label: asDir };
    }
    let sha;
    try {
        sha = git("rev-parse", "--verify", `${spec}^{commit}`);
    } catch {
        throw new Error(`"${spec}" is neither a folder nor a git ref`);
    }
    const dir = path.join(os.tmpdir(), `gaugecalc-build-${sha.slice(0, 12)}`);
    if (!hasBuild(dir)) {
        console.error(`Building ${spec} (${sha.slice(0, 7)}) in ${dir} ...`);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        execFileSync("sh", ["-c", `git archive ${sha} | tar -x -C "${dir}"`], { cwd: repoRoot });
        fs.symlinkSync(path.join(repoRoot, "node_modules"), path.join(dir, "node_modules"));
        execFileSync(path.join(repoRoot, "node_modules", ".bin", "tsc"), ["-p", "tsconfig.json"], { cwd: dir, stdio: "inherit" });
    }
    return { dir, label: `${spec} (${sha.slice(0, 7)})` };
}

function runShard(buildDir, setNames, outFile, shard, shards, ownFolder) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--collect", buildDir, setNames.join(","), outFile, String(shard), String(shards), ownFolder ?? ""], { stdio: ["ignore", "ignore", "pipe"] });
        // pdf.js warns about fonts it can't fully read ("Warning: TT: ..."); keep the rest.
        let errors = "";
        child.stderr.on("data", chunk => { errors += chunk; });
        child.on("exit", code => {
            const kept = errors.split("\n").filter(line => line && !line.startsWith("Warning: ")).join("\n");
            if (kept) console.error(kept);
            code === 0 ? resolve() : reject(new Error(`stamping with ${buildDir} failed (exit ${code})`));
        });
    });
}

// Every run for one build, in the same order whatever the number of shards.
async function collectAll(buildDir, setNames, tmp, label, shards, ownFolder) {
    const outs = Array.from({ length: shards }, (_, shard) => path.join(tmp, `${label}-${shard}.json`));
    await Promise.all(outs.map((out, shard) => runShard(buildDir, setNames, out, shard, shards, ownFolder)));
    return outs.flatMap(out => JSON.parse(fs.readFileSync(out, "utf8")));
}

// ---- comparing ----

function countBy(items) {
    const counts = new Map();
    for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
    return counts;
}

// What's in `a` and not `b`, counting repeats.
function minus(a, b) {
    const left = countBy(b);
    return a.filter(item => {
        const n = left.get(item) ?? 0;
        if (n === 0) return true;
        left.set(item, n - 1);
        return false;
    });
}

function describeDifference(before, after) {
    const lines = [];
    if (before.error || after.error) {
        if (before.error !== after.error) lines.push(`error: ${before.error ?? "none"} -> ${after.error ?? "none"}`);
        return lines;
    }
    const ids = run => run.stamps.map(s => s.id);
    for (const id of minus(ids(before), ids(after))) lines.push(`lost   ${id}`);
    for (const id of minus(ids(after), ids(before))) lines.push(`added  ${id}`);
    // Same stamp, drawn somewhere else.
    const xsOf = run => {
        const xs = new Map();
        for (const s of run.stamps) xs.set(s.id, [...(xs.get(s.id) ?? []), s.x]);
        return xs;
    };
    const afterXs = xsOf(after);
    for (const [id, xs] of xsOf(before)) {
        const other = afterXs.get(id) ?? [];
        xs.forEach((x, i) => {
            if (i < other.length && Math.abs(x - other[i]) > 0.01) lines.push(`moved  ${id} (x ${x} -> ${other[i]})`);
        });
    }
    for (const note of minus(before.notes, after.notes)) lines.push(`note gone   ${note}`);
    for (const note of minus(after.notes, before.notes)) lines.push(`note added  ${note}`);
    const lostMissed = minus(before.missed, after.missed), newMissed = minus(after.missed, before.missed);
    if (lostMissed.length || newMissed.length) {
        lines.push(`missed ${before.missed.length} -> ${after.missed.length}` +
            (lostMissed.length ? `, no longer missed ${lostMissed.join(" ")}` : "") +
            (newMissed.length ? `, newly missed ${newMissed.join(" ")}` : ""));
    }
    return lines;
}

function compare(beforeRuns, afterRuns, labels) {
    const afterByKey = new Map(afterRuns.map(run => [run.key, run]));
    const totals = {};
    let differing = 0;
    const missingPdfs = new Set();
    for (const before of [...beforeRuns].sort((a, b) => a.key.localeCompare(b.key))) {
        const set = before.key.split(" | ")[0];
        const t = (totals[set] ??= { runs: 0, differing: 0, stampsBefore: 0, stampsAfter: 0, missedBefore: 0, missedAfter: 0, errorsBefore: 0, errorsAfter: 0 });
        const after = afterByKey.get(before.key);
        if (before.missingPdf) {
            missingPdfs.add(before.key.split(" | ")[1]);
            continue;
        }
        t.runs++;
        t.stampsBefore += before.stamps?.length ?? 0;
        t.stampsAfter += after.stamps?.length ?? 0;
        t.missedBefore += before.missed?.length ?? 0;
        t.missedAfter += after.missed?.length ?? 0;
        t.errorsBefore += before.error ? 1 : 0;
        t.errorsAfter += after.error ? 1 : 0;
        const lines = describeDifference(before, after);
        if (lines.length) {
            t.differing++;
            differing++;
            console.log(before.key);
            for (const line of lines) console.log(`  ${line}`);
        }
    }
    console.log(`\n${labels[0]} -> ${labels[1]}`);
    for (const [set, t] of Object.entries(totals)) {
        console.log(`${set}: ${t.runs} runs, ${t.differing} differ; stamps ${t.stampsBefore} -> ${t.stampsAfter}, missed ${t.missedBefore} -> ${t.missedAfter}, errors ${t.errorsBefore} -> ${t.errorsAfter}`);
    }
    if (missingPdfs.size) console.log(`Skipped, PDF not found: ${[...missingPdfs].join(", ")}`);
    console.log(differing ? `${differing} runs differ.` : "No differences.");
    return differing;
}

// ---- command line ----

async function main() {
    const argv = process.argv.slice(2);
    if (argv[0] === "--collect") {
        await collect(argv[1], argv[2].split(","), argv[3], Number(argv[4]), Number(argv[5]), argv[6]);
        return;
    }
    const specs = [];
    let setNames = Object.keys(SETS);
    let ownFolder = null;
    let jobs = Math.max(1, Math.floor(os.availableParallelism() / 2));
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--set" && argv[i + 1]) setNames = argv[++i].split(",");
        else if (argv[i] === "--parses" && argv[i + 1]) ownFolder = path.resolve(argv[++i]);
        else if (argv[i] === "--jobs" && Number(argv[i + 1]) >= 1) jobs = Math.floor(Number(argv[++i]));
        else if (argv[i].startsWith("--")) throw new Error(`Unknown option ${argv[i]}`);
        else specs.push(argv[i]);
    }
    if (specs.length < 1 || specs.length > 2) throw new Error("Usage: npm run compare -- <base> [<head>]   (a git ref or a checkout folder; head defaults to this checkout)");
    if (ownFolder) {
        if (!fs.existsSync(ownFolder)) throw new Error(`No folder at ${ownFolder}`);
        if (!ownParses(ownFolder).length) throw new Error(`No run-N-parse.json files with a summary.json in ${ownFolder}. Make them with npm run test:patterns.`);
        setNames = ["own"];
    }
    for (const set of ownFolder ? [] : setNames) {
        if (!SETS[set]) throw new Error(`Unknown set "${set}" (sets: ${Object.keys(SETS).join(", ")})`);
        if (!fs.existsSync(path.join(parsesDir, set))) throw new Error(`No parses at ${path.join(parsesDir, set)}. Clone the private gauge-calc-evaldata repo into evalData/.`);
    }
    if (!hasSampleDir()) throw new Error(missingMessage);

    const [base, head] = [resolveBuild(specs[0]), resolveBuild(specs[1] ?? ".")];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gaugecalc-compare-"));
    const started = Date.now();
    let beforeRuns, afterRuns;
    try {
        [beforeRuns, afterRuns] = await Promise.all([collectAll(base.dir, setNames, tmp, "base", jobs, ownFolder), collectAll(head.dir, setNames, tmp, "head", jobs, ownFolder)]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    const differing = compare(beforeRuns, afterRuns, [base.label, head.label]);
    console.log(`(${Math.round((Date.now() - started) / 1000)} s)`);
    process.exitCode = differing ? 1 : 0;
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 2;
});
