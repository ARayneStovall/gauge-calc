// Experiment: can an LLM point out how a pattern's numbers depend on each
// other? Each number in the text is marked with an id, and Gemini answers only
// with ids and how many times each counts. It supplies no new number: a link is
// accepted only where the numbers make the same leftover in every size.
//
//   npm run build && node scripts/llm_links.mjs            ask (once) and score
//   node scripts/llm_links.mjs --files "a,b" --show        print every link
//   node scripts/llm_links.mjs --model <name>              another Gemini model
//
// Replies are saved in evalData/linkReplies/, and a pattern that has one isn't
// asked again. Scored against the hand-made lists in evalData/links/ (see
// score_links.mjs): an accepted link is confirmed where it follows from them,
// and otherwise has to be judged by hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import "../dist/llm/loadEnv.js";
import { findSamplePdf } from "./sampleDir.mjs";
import { extractPatternText, stampPattern } from "../dist/pipeline/extractStampText.js";
import { buildMatchContext } from "../dist/pipeline/parse.js";
import { isKnittersSlot } from "../dist/rules/matchRules.js";
import { FEWEST_SIZES } from "../dist/rules/links.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const names = args.includes("--files") ? args[args.indexOf("--files") + 1].split(",") : undefined;
const MODEL = args.includes("--model") ? args[args.indexOf("--model") + 1] : "gemini-3.5-flash-lite";
const linksDir = path.join(root, "evalData", "links");
const parsesDir = path.join(root, "evalData", "compare", "new");
const repliesDir = path.join(root, "evalData", "linkReplies", MODEL);

const INSTRUCTION = `This is a knitting pattern. Numbers are followed by a mark like ⟦7⟧, which gives the number just before it an id. Where the number is a list of sizes, the mark follows the whole list and stands for the value of one size.

A knitter is going to work the pattern at a different gauge, so stitch counts will change, and every place where the pattern's counts depend on each other has to stay true. List those links. Each link says that one marked number equals the sum of other marked numbers, each multiplied by a whole number, plus possibly some stitches that have no mark. For example:
- the parts of a round or row make its total (a part worked on both sides counts 2 times);
- a count at the start, changed by some stitches each time, a marked number of times, gives a count at the end (the number of times counts as many times as the stitches it changes each time, negative for decreases);
- stitches held, joined, picked up or cast on make the count that follows;
- the same stitches printed again (one part, counting 1 time).

Rules:
- Give ids only. Never give a number of your own, except how many times each part counts.
- Only link numbers the instructions really tie together, not numbers that happen to add up.
- Make each link small: what one or two sentences state. Link a total to the count before it rather than all the way back to the cast-on.
- Cover every stitch count in the pattern that you can, including ones repeated later.`;

const LinksSchema = z.object({
    links: z.array(z.object({
        why: z.string(),
        total: z.number(),
        parts: z.array(z.object({ id: z.number(), times: z.number() })),
    })),
});

// Every number: a size list's values by size (marked once, at the knitter's
// own value), and each number outside a list.
function markNumbers(context, isOwn) {
    const { patternText, slots } = context;
    const lists = new Map();
    for (const [offset, slot] of slots) {
        let list = lists.get(slot.listStart);
        if (!list) lists.set(slot.listStart, list = { listStart: slot.listStart, listEnd: slot.listEnd, values: Array(slot.length).fill(null) });
        const printed = /^\d+(?:\.\d+)?/.exec(patternText.slice(offset))[0];
        list.values[slot.slot - 1] = Number(printed);
        if (isOwn(slot)) Object.assign(list, { offset, value: Number(printed), index: slot.slot - 1 });
    }
    const marks = [];
    for (const list of lists.values()) {
        if (list.offset === undefined) continue;
        const closing = /^[\])]*/.exec(patternText.slice(list.listEnd, list.listEnd + 3))[0].length;
        marks.push({ offset: list.offset, value: list.value, values: list.values, index: list.index, end: list.listEnd + closing });
    }
    for (const match of patternText.matchAll(/(?<![\w.,])\d+(?![\w]|[.,]\d)/g)) {
        const at = match.index;
        if ([...lists.values()].some(l => at >= l.listStart && at < l.listEnd)) continue;
        marks.push({ offset: at, value: Number(match[0]), values: null, end: at + match[0].length });
    }
    marks.sort((a, b) => a.end - b.end);
    let text = "", done = 0;
    marks.forEach(({ end }, n) => {
        text += `${patternText.slice(done, end)}⟦${n}⟧`;
        done = end;
    });
    return { text: text + patternText.slice(done), marks };
}

async function ask(text) {
    const client = new GoogleGenAI({});
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await client.models.generateContent({
                model: MODEL,
                contents: [{ role: "user", parts: [{ text }] }],
                config: {
                    temperature: 0,
                    maxOutputTokens: 60000,
                    systemInstruction: INSTRUCTION,
                    responseMimeType: "application/json",
                    responseJsonSchema: z.toJSONSchema(LinksSchema),
                },
            });
            return LinksSchema.parse(JSON.parse(response.text ?? "")).links;
        } catch (error) {
            if (attempt >= 4) throw error;
            console.error(`retrying: ${String(error?.message ?? error).slice(0, 200)}`);
            await new Promise(resolve => setTimeout(resolve, attempt * 15_000));
        }
    }
}

// The leftover (stitches without a mark) a link makes, if it's the same in
// every size. A list shorter than the pattern's sizes is for some of them: the
// place of the knitter's number in it (`own` is their size) says which.
function accept(link, marks, of, own) {
    const terms = [{ id: link.total, times: -1 }, ...link.parts];
    if (terms.some(t => !marks[t.id] || !Number.isInteger(t.times) || t.times === 0)) return { why: "unknown id" };
    if (link.parts.some(p => p.id === link.total) || !link.parts.length) return { why: "no link" };
    const total = marks[link.total];
    if (!total.values) return { why: "total isn't a size list" };
    const short = terms.map(t => marks[t.id]).filter(m => m.values && m.values.length < of);
    const firsts = new Set(short.map(m => own - 1 - m.index));
    if (firsts.size > 1 || new Set(short.map(m => m.values.length)).size > 1) return { why: "lists are for different sizes" };
    const [first = 0] = firsts;
    const length = short[0]?.values.length ?? of;
    const leftovers = [];
    for (let size = first; size < first + length; size++) {
        const at = terms.map(({ id }) => {
            const { values, value } = marks[id];
            if (!values) return value;
            return values[values.length < of ? size - first : size] ?? null;
        });
        if (at.includes(null) || at.includes(undefined)) continue;
        leftovers.push(at[0] - terms.slice(1).reduce((n, t, i) => n + t.times * at[i + 1], 0));
    }
    if (leftovers.length >= FEWEST_SIZES && new Set(leftovers).size === 1) return { fixed: leftovers[0] };
    return { why: "doesn't hold in every size" };
}

// A link as an equation: a coefficient for each number that changes with size,
// by offset, and the rest in `1`. A single number outside a list is its value.
function equation(total, parts, fixed) {
    const eq = new Map();
    const add = (key, n) => eq.set(key, (eq.get(key) ?? 0) + n);
    for (const { count, times } of [{ count: total, times: -1 }, ...parts]) {
        if (count.values) add(count.offset, times);
        else add("1", times * count.value);
    }
    add("1", fixed);
    return eq;
}

// Whether equations follow from others: Gaussian elimination, with the
// constant never used to eliminate.
function basisOf(equations) {
    const rows = [];
    const reduce = eq => {
        const left = new Map(eq);
        for (const { pivot, row } of rows) {
            const factor = (left.get(pivot) ?? 0) / row.get(pivot);
            if (factor) for (const [key, n] of row) left.set(key, (left.get(key) ?? 0) - factor * n);
        }
        return new Map([...left].filter(([, n]) => Math.abs(n) > 1e-9));
    };
    for (const eq of equations) {
        const row = reduce(eq);
        const pivot = [...row.keys()].find(key => key !== "1");
        if (pivot !== undefined) rows.push({ pivot, row });
    }
    return eq => reduce(eq).size === 0;
}

// A number in a hand-made list, as score_links.mjs names them.
function handCount(context, name, isOwn) {
    const { patternText: text, slots, resolved } = context;
    const [, plain, words, nth] = /^(=?)(.*?)(?:@(\d+))?$/.exec(name);
    const digits = /\d+$/.exec(words);
    const places = [];
    for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
        if (!/\d/.test(text[at + words.length] ?? "") && !/\d/.test(text[at + digits.index - 1] ?? "")) places.push(at);
    }
    const first = places[(nth ?? 1) - 1] + digits.index;
    const slot = plain ? undefined : slots.get(first);
    if (!slot) return { offset: first, value: Number(digits[0]), values: null };
    const own = [...slots].find(([, s]) => s.listStart === slot.listStart && isOwn(s))?.[0] ?? first;
    return { offset: own, value: Number(/^\d+/.exec(text.slice(own))[0]), values: true };
}

const parses = new Map(fs.readdirSync(parsesDir).filter(n => n.endsWith(".json")).map(n => {
    const saved = JSON.parse(fs.readFileSync(path.join(parsesDir, n), "utf8"));
    return [saved.file, saved];
}));
fs.mkdirSync(repliesDir, { recursive: true });
const sum = { accepted: 0, confirmed: 0, hand: 0, found: 0, broken: 0, brokenFound: 0, covered: 0, patterns: 0 };

for (const name of fs.readdirSync(linksDir).filter(n => n.endsWith(".json")).sort()) {
    const key = JSON.parse(fs.readFileSync(path.join(linksDir, name), "utf8"));
    if (names && !names.some(n => key.file.includes(n))) continue;
    const file = await findSamplePdf(key.file);
    if (!parses.has(key.file) || !file) {
        console.log(`${key.file}: skipped, no ${file ? "saved parse" : "PDF"}`);
        continue;
    }
    const { size, parse } = parses.get(key.file);
    const pdf = fs.readFileSync(file);
    const context = buildMatchContext((await extractPatternText(pdf)).patternText, size || "3");
    // A list may give the size itself, where the app can't read the sizes.
    const of = key.size?.of ?? context.resolved.totalSizes;
    const isOwn = key.size ? slot => slot.slot === key.size.position : slot => isKnittersSlot(context, slot);
    const { text, marks } = markNumbers(context, isOwn);

    const saved = path.join(repliesDir, name);
    if (!fs.existsSync(saved)) {
        const links = await ask(text);
        // With each mark's offset, so a reply still reads if the marking changes.
        fs.writeFileSync(saved, JSON.stringify({ file: key.file, model: MODEL, offsets: marks.map(m => m.offset), links }, null, 1));
    }
    const reply = JSON.parse(fs.readFileSync(saved, "utf8"));
    const byOffset = new Map(marks.map(m => [m.offset, m]));
    const asked = reply.offsets.map(offset => byOffset.get(offset));

    const hand = key.links.map(({ why, total, parts, fixed = 0 }) => ({
        why, total: handCount(context, total, isOwn), parts: parts.map(([part, times = 1]) => ({ count: handCount(context, part, isOwn), times })), fixed,
    })).map(l => ({ ...l, eq: equation(l.total, l.parts, l.fixed) }));
    const follows = basisOf(hand.map(l => l.eq));

    const judged = reply.links.map(link => {
        const result = accept(link, asked, of, key.size?.position ?? context.resolved.position);
        if (result.why) return { link, rejected: result.why };
        const eq = equation(asked[link.total], link.parts.map(p => ({ count: asked[p.id], times: p.times })), result.fixed);
        return { link, fixed: result.fixed, eq, confirmed: follows(eq) };
    });
    const accepted = judged.filter(j => !j.rejected);
    const fromAccepted = basisOf(accepted.map(j => j.eq));
    // A link whose numbers are all single ones has nothing to check them by
    // size, so it follows from no links at all: don't count it as found.
    const found = eq => [...eq].some(([key, n]) => key !== "1" && n) && fromAccepted(eq);

    const gauge = [parse.stitches_per_4in, parse.rows_per_4in].map(n => Math.round(Number(n) * 1.2));
    const { stamps } = await stampPattern(pdf, gauge[0], gauge[1], 0, size || "3", structuredClone(parse));
    const stamped = new Map(stamps.map(s => [s.numberOffset, s.rescaledNumber]));
    const now = count => stamped.get(count.offset) ?? count.value;
    const broken = hand.filter(l => l.parts.reduce((n, p) => n + p.times * now(p.count), l.fixed) !== now(l.total));

    const confirmed = accepted.filter(j => j.confirmed).length;
    const handFound = hand.filter(l => found(l.eq)).length;
    const brokenFound = broken.filter(l => found(l.eq)).length;
    sum.patterns++;
    sum.accepted += accepted.length;
    sum.confirmed += confirmed;
    sum.hand += hand.length;
    sum.found += handFound;
    sum.broken += broken.length;
    sum.brokenFound += brokenFound;
    sum.covered += brokenFound === broken.length ? 1 : 0;
    console.log(`${key.file.slice(0, 34).padEnd(34)} | replied ${reply.links.length} | accepted ${accepted.length} (confirmed ${confirmed}) | hand links found ${handFound}/${hand.length} | broken ones found ${brokenFound}/${broken.length}`);
    if (args.includes("--show")) for (const j of judged) {
        const say = id => asked[id] ? `${JSON.stringify(context.patternText.slice(Math.max(0, asked[id].offset - 30), asked[id].offset).replace(/\s+/g, " "))}${asked[id].value}` : `?${id}`;
        const verdict = j.rejected ? `rejected (${j.rejected})` : j.confirmed ? "confirmed" : "TO JUDGE";
        console.log(`  ${verdict} | ${j.link.why}: ${say(j.link.total)} = ${j.link.parts.map(p => `${p.times} x ${say(p.id)}`).join(" + ")}${j.fixed ? ` + ${j.fixed}` : ""}`);
    }
}
console.log(`TOTAL: ${sum.accepted} accepted, ${sum.confirmed} confirmed; hand links found ${sum.found}/${sum.hand}; broken ones found ${sum.brokenFound}/${sum.broken}; ${sum.covered} of ${sum.patterns} patterns have every broken link found`);
