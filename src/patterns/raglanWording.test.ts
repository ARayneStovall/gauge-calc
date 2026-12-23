// Raglan yoke wording and arithmetic, in invented text. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { findYoke } from "./yoke.js";
import { raglanProblems, readRepeats, type RaglanFacts } from "./raglanModel.js";
import { INCREASE_REPEATS, ON_NEEDLES, readSlot, SHORT_ROW_REPEATS, SPLIT_PARTS, START_TOTAL, UNDERARM } from "./raglanWording.js";

// Three sizes of an invented yoke. Each increase round adds 8, and each section
// grows by 2 a round. Start 80, 88, 96; 10, 11, 12 rounds.
const SIZES = [
    { start: 80, units: 10, total: 160, frontBack: 48, sleeve: 32, frontBackStart: 28, sleeveStart: 12, underarm: 6, onNeedles: 108 },
    { start: 88, units: 11, total: 176, frontBack: 52, sleeve: 36, frontBackStart: 30, sleeveStart: 14, underarm: 8, onNeedles: 120 },
    { start: 96, units: 12, total: 192, frontBack: 56, sleeve: 40, frontBackStart: 32, sleeveStart: 16, underarm: 8, onNeedles: 128 },
];

function at(text: string, position: number): MatchContext {
    return { patternText: text, slots: findSizeListSlots(text), resolved: { position, totalSizes: 3, labels: [], matchedLabel: null } };
}
const facts = (n: number): RaglanFacts => ({ perUnit: 8, seam: 0, ...SIZES[n]! });

test("the invented sizes add up", () => {
    for (let n = 0; n < 3; n++) assert.deepEqual(raglanProblems(facts(n)), []);
});

test("a misprinted total or a wrong underarm is named", () => {
    assert.deepEqual(raglanProblems({ ...facts(1), total: 178 }), [
        "start plus the increases is not the total", "the parts are not the total", "the body after the split is not the body plus underarms",
    ]);
    assert.deepEqual(raglanProblems({ ...facts(1), underarm: 10 }), ["the body after the split is not the body plus underarms"]);
    assert.deepEqual(raglanProblems({ ...facts(1), sleeveStart: 16 }), ["the sleeves don't grow by the increases"]);
});

test("the same increase repeat is read from four ways of saying it", () => {
    const sayings = [
        "Repeat Raglan Rounds 1 & 2 8 (9, 10) more times.",
        "Repeat rounds 1 and 2 another 8 (9, 10) times.",
        "Work rounds 1 and 2 a total of 8 (9, 10) times.",
        "Repeat these two rounds 8 (9, 10) more times.",
        "Rep last 2 rnds 8 (9, 10) more times, ending with Rnd 2.",
    ];
    for (const text of sayings) {
        const found = readSlot(at(text, 2), INCREASE_REPEATS);
        assert.equal(found.length, 1, text);
        assert.equal(found[0]!.matches[0]!.times.value, 9, text);
    }
});

test("short-row repeats are read separately from the increase rounds", () => {
    const text = "Repeat Short Rows 3 & 4 another 2 (3, 3) more times. Repeat Raglan Rounds 1 & 2 8 (9, 10) more times.";
    assert.equal(readSlot(at(text, 2), SHORT_ROW_REPEATS)[0]!.matches[0]!.times.value, 3);
    assert.equal(readSlot(at(text, 2), INCREASE_REPEATS)[0]!.matches[0]!.times.value, 9);
});

test("the round at the split is read in either order of its parts", () => {
    const a = "160 (176, 192) sts: 48 (52, 56) sts for each front and back; 32 (36, 40) sts for each sleeve.";
    const b = "160 (176, 192) total sts, 32 (36, 40) sts at each sleeve, 48 (52, 56) sts at each front and back.";
    const c = "160 (176, 192) sts; 48 (52, 56) sts each Back and Front; 32 (36, 40) sts each Sleeve.";
    for (const text of [a, b, c]) {
        const [found] = readSlot(at(text, 2), SPLIT_PARTS);
        const m = found!.matches[0]!;
        assert.deepEqual([m.total.value, m.frontBack.value, m.sleeve.value], [176, 52, 36], text);
    }
});

test("the start, the underarm and the body are read from their own words", () => {
    const text = "[80 (88, 96) sts]. CO 6 (8, 8) sts for underarm, join. 108 (120, 128) sts on the needles.";
    assert.equal(readSlot(at(text, 2), START_TOTAL)[0]!.matches[0]!.start.value, 88);
    assert.equal(readSlot(at(text, 2), UNDERARM)[0]!.matches[0]!.underarm.value, 8);
    assert.equal(readSlot(at(text, 2), ON_NEEDLES)[0]!.matches[0]!.onNeedles.value, 120);
    assert.equal(readSlot(at("Work across the back - 108 (120, 128) sts remain for Body.", 2), ON_NEEDLES)[0]!.matches[0]!.onNeedles.value, 120);
    const other = "Cast on 6 (8, 8) underarm stitches. You should now have 108 (120, 128) stitches.";
    assert.equal(readSlot(at(other, 2), UNDERARM)[0]!.matches[0]!.underarm.value, 8);
    assert.equal(readSlot(at(other, 2), ON_NEEDLES)[0]!.matches[0]!.onNeedles.value, 120);
});

test("a phrase that isn't there finds nothing", () => {
    assert.deepEqual(readSlot(at("Knit every round.", 2), INCREASE_REPEATS), []);
});

test("repeats are read as more times or in all by what makes the totals add up", () => {
    // 3 written out, then 3 more of one and 8 more of the other: 14 in all.
    assert.deepEqual(readRepeats([3, 8], 3, 14), [3, 8]);
    // Counting the one written out inside each: 2 and 8 printed, 3 + 9 = 12.
    assert.deepEqual(readRepeats([2, 8], 0, 12), [3, 9]);
    // Two readings fit equally: neither is chosen.
    assert.equal(readRepeats([3, 8], 2, 14), null);
    // None fits.
    assert.equal(readRepeats([3, 8], 3, 20), null);
});

// The reader in findYoke, on invented text. Each increase round adds 8.
const PLAIN =
    "Cast on 70 (76, 82) sts. [80 (88, 96) sts] Raglan Round 1: knit and increase. (8 sts increased). Raglan Round 2: Knit. " +
    "Repeat Raglan Rounds 1 & 2 9 (10, 11) more times. 160 (176, 192) sts: 48 (52, 56) sts for each front and back; 32 (36, 40) sts for each sleeve. " +
    "Put the sleeves on hold, CO 6 (8, 8) sts for underarm. 108 (120, 128) sts on the needles.";
// Two pairs of short rows are written out, then the third and fourth repeated.
const SHORT =
    "Cast on 70 (76, 82) sts. [80 (88, 96) sts] Short Row 1: knit. Short Row 2: purl. Short Row 3: knit. Short Row 4: purl. " +
    "Repeat Short Rows 3 & 4 another 3 (4, 5) more times. Raglan Round 1: knit and increase. (8 sts increased). Raglan Round 2: Knit. " +
    "Repeat Raglan Rounds 1 & 2 another 4 (4, 4) times. 160 (176, 192) sts: 48 (52, 56) sts for each front and back; 32 (36, 40) sts for each sleeve. " +
    "Put the sleeves on hold, CO 6 (8, 8) sts for underarm. 108 (120, 128) sts on the needles.";

function yoke(text: string, pattern: Gauge, knitter: Gauge) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 2, totalSizes: 3, labels: [], matchedLabel: null } };
    return findYoke(context, [], pattern, knitter);
}
const PATTERN_GAUGE = { sts: 20, rows: 28 };
// What a printed number became, found by the words just before its list.
const to = (found: ReturnType<typeof yoke>, text: string, before: string) => {
    const placed = found!.placed.find(p => text.slice(0, p.offset).endsWith(`${before} (`));
    assert.ok(placed, before);
    return placed.to;
};

test("a raglan worded by meaning is rescaled so its parts add up", () => {
    const found = yoke(PLAIN, PATTERN_GAUGE, { sts: 24, rows: 34 });
    assert.ok(found);
    const start = to(found, PLAIN, "[80");
    const total = to(found, PLAIN, "160");
    const front = to(found, PLAIN, "48");
    const sleeve = to(found, PLAIN, "32");
    const again = to(found, PLAIN, "9");
    const underarm = to(found, PLAIN, "6");
    const body = to(found, PLAIN, "108");
    // The round 1 written out, and the repeats, make the increases.
    assert.equal(start + 8 * (again + 1), total);
    assert.equal(2 * front + 2 * sleeve, total);
    assert.equal(body, total - 2 * sleeve + 2 * underarm);
    assert.ok(start > 88 && total > 176);
});

test("at its own gauge the numbers stay as they are", () => {
    const found = yoke(PLAIN, PATTERN_GAUGE, PATTERN_GAUGE)!;
    assert.ok(found);
    for (const p of found.placed) assert.equal(p.to, p.from);
});

test("short rows and raglan rounds share the rounds the stitches call for", () => {
    const found = yoke(SHORT, PATTERN_GAUGE, { sts: 24, rows: 34 })!;
    assert.ok(found);
    const start = to(found, SHORT, "[80");
    const total = to(found, SHORT, "160");
    const short = to(found, SHORT, "another 3");
    const raglan = to(found, SHORT, "another 4");
    // Two pairs and a round 1 are written out.
    assert.equal(start + 8 * (3 + short + raglan), total);
    // Both keep a share: neither takes the lot.
    assert.ok(short >= 1 && raglan >= 1);
});

test("numbers that don't add up leave the yoke to the general rules", () => {
    const wrongParts = PLAIN.replace("32 (36, 40) sts for each sleeve", "32 (38, 40) sts for each sleeve");
    assert.equal(yoke(wrongParts, PATTERN_GAUGE, { sts: 24, rows: 34 }), null);
    const wrongRepeat = PLAIN.replace("9 (10, 11) more times", "9 (12, 11) more times");
    assert.equal(yoke(wrongRepeat, PATTERN_GAUGE, { sts: 24, rows: 34 }), null);
});

// Two ways of writing the same sleeve: half the underarm picked up each side,
// or all of it at once; the decreases with or without how often.
const SLEEVE_HALVES =
    " Place 32 (36, 40) sts of one sleeve on needles. Pick up and knit 3 (4, 4) sts in underarm, work across, then pick up and knit 3 (4, 4) more sts in underarm - 38 (44, 48) sts. " +
    "Rep Dec rnd every 6 (5, 5) rnds 6 (8, 9) more times - 24 (26, 28) sts remain.";
const SLEEVE_WHOLE =
    " Put 32 (36, 40) held sleeve sts back on needles. Pick up and knit 6 (8, 8) sts from the cast on edge under the arm. 38 (44, 48) sts total. " +
    "Repeat last six rounds 6 (8, 9) more times. 24 (26, 28) sts remain.";

test("a sleeve is rescaled with its yoke whichever way it is written", () => {
    const cases: Array<[string, number[]]> = [
        // Held, each half, each half, arm, every, repeats, end.
        [SLEEVE_HALVES, [36, 4, 4, 44, 5, 8, 26]],
        // Held, all picked up, arm, repeats, end.
        [SLEEVE_WHOLE, [36, 8, 44, 8, 26]],
    ];
    for (const [sleeveText, froms] of cases) {
        const text = PLAIN + sleeveText;
        const found = yoke(text, PATTERN_GAUGE, { sts: 24, rows: 34 });
        assert.ok(found, sleeveText);
        const inSleeve = found.placed.filter(p => p.offset > PLAIN.length).sort((a, b) => a.offset - b.offset);
        assert.deepEqual(inSleeve.map(p => p.from), froms);
        const yokeSleeve = to(found, text, "32");
        const yokeUnderarm = to(found, text, "6");
        const held = inSleeve[0]!.to;
        const arm = inSleeve[froms.indexOf(44)]!.to;
        const repeats = inSleeve.at(-2)!.to;
        const end = inSleeve.at(-1)!.to;
        assert.equal(held, yokeSleeve);
        assert.equal(arm, held + yokeUnderarm);
        // The decrease written out and its repeats take two each off the arm.
        assert.equal(end, arm - 2 * (repeats + 1));
    }
});

test("a sleeve whose decreases don't reach its end is left alone", () => {
    const text = PLAIN + SLEEVE_WHOLE.replace("24 (26, 28) sts remain", "24 (30, 28) sts remain");
    const found = yoke(text, PATTERN_GAUGE, { sts: 24, rows: 34 })!;
    assert.ok(found);
    assert.ok(!found.placed.some(p => text.slice(p.offset - 6, p.offset).includes("(26,")));
    assert.ok(!found.placed.some(p => p.offset > text.indexOf("Repeat last") && text.slice(p.offset, p.offset + 2) === "30"));
});

// The start marked out, written three ways. Start 80, 88, 96 from fronts and
// backs of 28, 30, 32 and sleeves of 12, 14, 16.
const MARKED_WORDINGS = [
    " K 28 (30, 32), pm, K 12 (14, 16), pm, repeat from * once more.",
    " Knit 28 (30, 32), place marker, knit 12 (14, 16), place marker, repeat once more.",
];
const MARKED_FROM_BACK = " K 14 (15, 16), pm, K 12 (14, 16), pm, K 28 (30, 32), pm, K 12 (14, 16), pm, K to end of round.";

test("the parts the round starts from are rescaled with it, however they are marked out", () => {
    for (const marked of MARKED_WORDINGS) {
        const text = PLAIN + marked;
        const found = yoke(text, PATTERN_GAUGE, { sts: 24, rows: 34 });
        assert.ok(found, marked);
        const start = to(found, text, "[80");
        const front = to(found, text, marked.includes("Knit") ? "Knit 28" : "K 28");
        const sleeve = to(found, text, marked.includes("Knit") ? "knit 12" : "K 12");
        assert.equal(2 * (front + sleeve), start);
        assert.ok(front > 30 && sleeve > 14);
    }
});

test("marked out from the middle of the back, half the back comes first", () => {
    const text = PLAIN + MARKED_FROM_BACK;
    const found = yoke(text, PATTERN_GAUGE, { sts: 24, rows: 34 })!;
    assert.ok(found);
    const front = to(found, text, "K 28");
    const half = to(found, text, "K 14");
    assert.equal(half, Math.floor(front / 2));
    assert.equal(2 * (front + to(found, text, "K 12")), to(found, text, "[80"));
    // A half that isn't half the back isn't read.
    const wrong = PLAIN + MARKED_FROM_BACK.replace("K 14 (15, 16)", "K 14 (19, 16)");
    assert.ok(!yoke(wrong, PATTERN_GAUGE, { sts: 24, rows: 34 })!.placed.some(p => wrong.slice(p.offset - 8, p.offset) === "K 14 (19"));
});

// The increases spread round the cast-on to make the start (a dash is a size
// with none to make).
const EVEN_WORDINGS = [
    "K -- (6, 5), m1L, rep from * -- (12, 14) times, K -- (4, 12) to end of round. ",
    "knit -- (6, 5), inc 1, repeat from * -- (12, 14) times, knit -- (4, 12) to end of round. ",
];

test("increases spread round the cast-on keep the cast-on and the start adding up", () => {
    for (const even of EVEN_WORDINGS) {
        const text = PLAIN.replace("[80", even + "[80");
        const found = yoke(text, PATTERN_GAUGE, { sts: 22, rows: 30 })!;
        assert.ok(found, even);
        const castOn = to(found, text, "Cast on 70");
        const start = to(found, text, "[80");
        const times = found.placed.find(p => p.from === 12)!.to;
        const rest = found.placed.find(p => p.from === 4)!;
        const gap = found.placed.find(p => p.from === 6)!.to;
        assert.equal(castOn + times, start);
        assert.equal(gap * times + rest.to, castOn);
        assert.ok(rest.to >= 0 && rest.to <= gap);
    }
});

test("increases whose last stretch is longer than the rest stay as printed at the pattern's own gauge", () => {
    // Cast on 76 as five, increase, twelve times, then 16: the last stretch is longer than the gaps.
    const text = PLAIN.replace("[80", "K 5 (5, 5), m1L, rep from * 10 (12, 14) times, K 20 (16, 12) to end of round. [80");
    const found = yoke(text, PATTERN_GAUGE, PATTERN_GAUGE)!;
    assert.ok(found);
    assert.deepEqual(found.placed.filter(p => p.to !== p.from && [5, 12, 16].includes(p.from) && text.slice(0, p.offset).includes("K 5")).map(p => [p.from, p.to]), []);
});

test("when the increases move, the gap stays as near the printed one as the stitches allow", () => {
    // Cast on 84 is a gap of 18 four times, then 12 to end: 88 stitches to start. At
    // other gauges the cast-on changes, and several gaps may fit it.
    const text = PLAIN.replace("Cast on 70 (76,", "Cast on 70 (84,").replace("[80", "K -- (18, 18), m1L, rep from * -- (4, 4) times, K -- (12, 12) to end of round. [80");
    const before = text.indexOf("[80");
    let several = 0;
    for (const sts of [16, 17, 18, 19, 20, 21, 22, 24, 26, 28, 30]) {
        const found = yoke(text, PATTERN_GAUGE, { sts, rows: 28 });
        if (!found) continue;
        const early = found.placed.filter(p => p.offset < before);
        const castOn = early.find(p => p.from === 84)?.to;
        const gap = early.find(p => p.from === 18)?.to;
        const times = early.find(p => p.from === 4)?.to;
        if (castOn === undefined || gap === undefined || times === undefined) continue;
        const fits = Array.from({ length: castOn }, (_, i) => i + 1).filter(g => castOn - g * times >= 0 && castOn - g * times <= g);
        if (fits.length > 1) several++;
        assert.ok(fits.includes(gap), `gauge ${sts}: gap ${gap} not in ${fits}`);
        assert.equal(Math.abs(gap - 18), Math.min(...fits.map(g => Math.abs(g - 18))), `gauge ${sts}: gap ${gap} of ${fits}`);
    }
    assert.ok(several > 0, "no gauge had more than one gap that fits");
});

test("the increases add up to the start at every gauge, even when no neat gap fits", () => {
    const text = PLAIN.replace("[80", EVEN_WORDINGS[0]! + "[80");
    const before = text.indexOf("[80");
    for (let sts = 14; sts <= 34; sts++) {
        const found = yoke(text, PATTERN_GAUGE, { sts, rows: 28 });
        if (!found) continue;
        const early = found.placed.filter(p => p.offset < before);
        const castOn = early.find(p => p.from === 76)?.to;
        const gap = early.find(p => p.from === 6)?.to;
        const times = early.find(p => p.from === 12)?.to;
        const rest = early.find(p => p.from === 4)?.to;
        const start = to(found, text, "[80");
        assert.ok(castOn !== undefined && gap !== undefined && times !== undefined && rest !== undefined, `gauge ${sts}: the increase line was left as printed beside a start of ${start}`);
        assert.equal(castOn + times, start, `gauge ${sts}`);
        assert.equal(gap * times + rest, castOn, `gauge ${sts}`);
        assert.ok(rest >= 0, `gauge ${sts}`);
        // With no neat gap, the gap is the largest that fits, so the least is left over.
        assert.ok(rest <= gap || rest < times, `gauge ${sts}: gap ${gap} leaves ${rest} after ${times} increases`);
    }
});

test("increases that don't make the start from the cast-on are left alone", () => {
    const text = PLAIN.replace("[80", EVEN_WORDINGS[0]!.replace("(12, 14)", "(13, 14)") + "[80");
    const found = yoke(text, PATTERN_GAUGE, { sts: 22, rows: 30 })!;
    assert.ok(!found.placed.some(p => p.from === 13));
});

test("the eight stitches each round adds stay eight at any gauge", () => {
    const found = yoke(PLAIN, PATTERN_GAUGE, { sts: 24, rows: 34 })!;
    const placed = found.placed.find(p => PLAIN.slice(p.offset, p.offset + 14) === "8 sts increase");
    assert.ok(placed);
    assert.equal(placed.to, 8);
});

test("rounds that don't divide evenly between a sleeve's decreases are shared by two spacings", () => {
    const text = PLAIN + SLEEVE_HALVES;
    const found = yoke(text, PATTERN_GAUGE, { sts: 24, rows: 34 })!;
    assert.ok(found);
    const note = found.notes.find(n => n.text.includes("mixed evenly"));
    assert.ok(note, JSON.stringify(found.notes));
    // "After the first decrease, decrease every 5th round 4 times and every 4th round 4 times".
    const counts = [...note.text.matchAll(/every (\d+)\w\w round (\d+) times?/g)].map(m => [Number(m[1]), Number(m[2])] as const);
    assert.equal(counts.length, 2);
    const [long, short] = counts as [readonly [number, number], readonly [number, number]];
    assert.equal(long[0], short[0] + 1);
    const repeats = found.placed.find(p => p.from === 8 && p.offset > PLAIN.length)!.to;
    assert.equal(long[1] + short[1], repeats);
    // The spacing on the page is the one used most.
    const every = found.placed.find(p => p.from === 5 && p.offset > PLAIN.length)!.to;
    assert.equal(every, long[1] >= short[1] ? long[0] : short[0]);
});

test("a sleeve that divides evenly gets no spacing note", () => {
    const found = yoke(PLAIN + SLEEVE_HALVES, PATTERN_GAUGE, PATTERN_GAUGE)!;
    assert.ok(!found.notes.some(n => n.text.includes("mixed evenly")));
});
