// Does a stamped pattern still add up where its instructions say it must?
// Checks a hand-made list of links between a pattern's numbers, before and
// after stamping. Unlike score_relations.mjs, which looks for sums that happen
// to hold, every link here was read off the instructions. No LLM calls.
//
//   npm run build && node scripts/score_links.mjs
//   node scripts/score_links.mjs --files "a,b"     names containing these
//   node scripts/score_links.mjs --no-readers      with the garment readers off
//   node scripts/score_links.mjs --broken          show each broken link
//   node scripts/score_links.mjs --check           only check the lists themselves
//
// Uses the first run of each pattern in evalData/compare/new/, at the pattern's
// gauge x1.2. The lists are in evalData/links/, one file per pattern:
//
//   { "file": "x.pdf", "reviewed": false, "links": [
//     { "why": "cast-on + 8 a round = yoke",
//       "total": "total of 128", "parts": [["CO 58"], ["4-5, 3", 14]], "fixed": 28 } ] }
//
// total = each part x its number (1 if left out) + fixed. Fixed stitches are
// ones the page adds without a number that could change, like "CO 3 new sts" in
// a written-out row. A number is named by words from the pattern that end with
// it, and that appear once. "words@2" is the second place they appear. A link
// for only some sizes gives them, counting from 1: "sizes": "5-9". A pattern
// whose sizes the app can't read gives "size": { "position": 3, "of": 3 }.
// "=words" is one number for every size, for a number printed in a list that
// isn't a size list, like marker positions "(15, 27, 49, 61)".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSamplePdf } from "./sampleDir.mjs";
import { extractPatternText, readerSwitch, stampPattern } from "../dist/pipeline/extractStampText.js";
import { buildMatchContext } from "../dist/pipeline/parse.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const names = args.includes("--files") ? args[args.indexOf("--files") + 1].split(",") : undefined;
readerSwitch.off = args.includes("--no-readers");

const linksDir = path.join(root, "evalData", "links");
const parsesDir = path.join(root, "evalData", "compare", "new");
const parses = new Map(fs.readdirSync(parsesDir).filter(n => n.endsWith(".json")).map(n => {
    const saved = JSON.parse(fs.readFileSync(path.join(parsesDir, n), "utf8"));
    return [saved.file, saved];
}));

// "5-9" or "5" as the first and last size a link is for, or every size.
function sizeRange(sizes, of) {
    const [first, last = first] = sizes ? sizes.split("-").map(Number) : [1, of];
    return { first, last };
}

// Where a number named by the words before it is, and its value in each size
// (null where the pattern prints a dash). A plain number is the same in all.
function locate(context, name, range, { position, of }) {
    const { patternText: text, slots } = context;
    const [, plain, words, nth] = /^(=?)(.*?)(?:@(\d+))?$/.exec(name);
    const digits = /\d+$/.exec(words);
    if (!digits) throw new Error(`"${name}" should end with a number`);
    const places = [];
    for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
        if (!/\d/.test(text[at + words.length] ?? "") && !/\d/.test(text[at + digits.index - 1] ?? "")) places.push(at);
    }
    if (nth ? places.length < nth : places.length !== 1) throw new Error(`"${name}" is in the text ${places.length} times`);
    const offset = places[(nth ?? 1) - 1] + digits.index;
    const slot = plain ? undefined : slots.get(offset);
    if (!slot) return { at: () => Number(digits[0]), value: Number(digits[0]), own: offset };
    // A list for only some of the sizes starts at the first of them.
    const skipped = slot.length === of ? 0 : range.first - 1;
    if (slot.length !== of && slot.length !== range.last - range.first + 1) throw new Error(`"${name}" starts a list of ${slot.length} numbers, not ${of}`);
    const offsets = new Map([...slots].filter(([, s]) => s.listStart === slot.listStart).map(([at, s]) => [s.slot + skipped, at]));
    const at = size => offsets.has(size) ? Number(/^\d+/.exec(text.slice(offsets.get(size)))[0]) : null;
    return { at, value: at(position), own: offsets.get(position) };
}

const totals = { patterns: 0, consistent: 0, links: 0, broken: 0, untouched: 0 };
let badLists = 0;
for (const name of fs.readdirSync(linksDir).filter(n => n.endsWith(".json")).sort()) {
    const key = JSON.parse(fs.readFileSync(path.join(linksDir, name), "utf8"));
    if (names && !names.some(n => key.file.includes(n))) continue;
    const saved = parses.get(key.file);
    const pdfPath = await findSamplePdf(key.file);
    if (!saved || !pdfPath) {
        console.log(`skipped: ${key.file} (no ${saved ? "PDF" : "saved parse"})`);
        continue;
    }
    const { size, parse } = saved;
    const pdf = fs.readFileSync(pdfPath);
    const context = buildMatchContext((await extractPatternText(pdf)).patternText, size || "3");

    // The list itself has to be right first: every link holds in every size.
    const own = key.size ?? { position: context.resolved.position, of: context.resolved.totalSizes };
    const links = [];
    for (const { why, total, parts, fixed = 0, sizes } of key.links) {
        try {
            const range = sizeRange(sizes, own.of);
            const end = locate(context, total, range, own);
            const terms = parts.map(([part, times = 1]) => ({ ...locate(context, part, range, own), times }));
            for (let size = range.first; size <= range.last; size++) {
                const missing = [end, ...terms].some(count => count.at(size) === null);
                if (missing) throw new Error(`size ${size} has no number: give the sizes this is for`);
                const sum = terms.reduce((n, t) => n + t.times * t.at(size), fixed);
                if (sum !== end.at(size)) throw new Error(`size ${size}: the parts make ${sum}, not ${end.at(size)}`);
            }
            if (own.position < range.first || own.position > range.last) throw new Error("isn't for the size in the saved parse");
            links.push({ why, end, terms, fixed });
        } catch (error) {
            badLists++;
            console.log(`BAD LINK: ${name} | ${why}: ${error.message}`);
        }
    }
    if (args.includes("--check")) {
        console.log(`${key.file.slice(0, 42).padEnd(42)} | ${links.length} of ${key.links.length} links hold in every size${key.reviewed ? "" : " (not reviewed)"}`);
        continue;
    }

    const gauge = [parse.stitches_per_4in, parse.rows_per_4in].map(n => Math.round(Number(n) * 1.2));
    const { stamps } = await stampPattern(pdf, gauge[0], gauge[1], 0, size || "3", structuredClone(parse));
    const stamped = new Map(stamps.map(s => [s.numberOffset, s.rescaledNumber]));
    const now = count => stamped.get(count.own) ?? count.value;
    const broken = links.filter(({ end, terms, fixed }) => terms.reduce((n, t) => n + t.times * now(t), fixed) !== now(end));
    const untouched = links.filter(({ end, terms }) => [end, ...terms].every(count => now(count) === count.value)).length;
    totals.patterns++;
    totals.consistent += broken.length ? 0 : 1;
    totals.links += links.length;
    totals.broken += broken.length;
    totals.untouched += untouched;
    console.log(`${key.file.slice(0, 42).padEnd(42)} | links ${links.length} | broken ${broken.length} | nothing changed ${untouched}${key.reviewed ? "" : " (not reviewed)"}`);
    if (args.includes("--broken")) for (const { why, end, terms, fixed } of broken) {
        console.log(`    ${why}: ${terms.map(t => `${t.times === 1 ? "" : `${t.times} x `}${now(t)}`).join(" + ")}${fixed ? ` ${fixed < 0 ? "-" : "+"} ${Math.abs(fixed)}` : ""} is not ${now(end)}`);
    }
}
if (!args.includes("--check")) console.log(`TOTAL: ${totals.consistent} of ${totals.patterns} patterns add up; ${totals.broken} of ${totals.links} links broken, ${totals.untouched} with nothing changed`);
if (badLists) process.exitCode = 1;
