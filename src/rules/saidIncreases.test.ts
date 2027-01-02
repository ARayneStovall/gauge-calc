import { test } from "node:test";
import assert from "node:assert/strict";
import { saidIncreaseFixes } from "./saidIncreases.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented throughout, size L of 4. 8 rounds of 4 stitches: the front, the back
// and each sleeve gain 8.
const BEFORE = "Sizes: S (M, L, XL) Now: left front 20 (22, 24, 26) sts, sleeve 30 (31, 32, 33) sts, back 42 (46, 50, 54) sts, sleeve 30 (31, 32, 33) sts, right front 20 (22, 24, 26) sts. ";
const ROUNDS = "Round 1: M1R, knit sleeve, M1L. 4 sts increased. Round 2: Knit, M1R, knit back. 4 sts increased. Repeat the last 2 rounds until 8 rounds have been worked. ";
const AFTER = "Now: front 48 (52, 56, 60) sts, sleeve 38 (39, 40, 41) sts, back 50 (54, 58, 62) sts, sleeve 38 (39, 40, 41) sts. ";

const PARTS = /(front|sleeve|back) (\d+) \(\d+, (\d+), \d+\) sts/dg;

// Each change as "printed>new", in order, with the first list's counts as `left`.
function changes(text: string, left: number[] = [27, 36, 57, 36, 27], ratio = { sts: 8 / 7, rows: 1.5 }, settled?: Set<number>) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const numbers = [...text.matchAll(PARTS)].map(m => ({ at: m.index, end: m.index + m[0].length, offset: m.indices![3]![0], value: Number(m[3]), parts: [m[1]!], weight: 1, fixed: false }));
    const second = text.indexOf("Now:", text.indexOf("Now:") + 1);
    const run = (own: typeof numbers) => ({ start: own[0]!.at, end: own.at(-1)!.end, numbers: own });
    const runs = [run(numbers.filter(n => n.at < second)), run(numbers.filter(n => n.at > second).slice(0, 4))];
    const stamped = new Map(runs[0]!.numbers.map((n, i) => [n.offset, left[i]!]));
    return [...saidIncreaseFixes(context, runs, stamped, new Map(), ratio, settled)].filter(([o]) => o > runs[0]!.end).sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

test("the rounds are as many as bring the parts to their new size, in whole repeats", () => {
    // 1.5 times the rounds would be 12. The gauge asks for 64, 46 and 66:
    // 10 rounds make 64, 46 and 67.
    assert.deepEqual(changes(BEFORE + ROUNDS + AFTER), ["8>10", "56>64", "40>46", "58>67", "40>46"]);
});

test("the count follows what was there before, not the gauge", () => {
    assert.deepEqual(changes(BEFORE + ROUNDS + AFTER, [26, 36, 57, 36, 27]), ["8>10", "56>63", "40>46", "58>67", "40>46"]);
});

test("the same count given again follows", () => {
    assert.equal(changes(BEFORE + ROUNDS + AFTER + "Move 38 (39, 40, 41) sts to the needles.").at(-1), "40>46");
    assert.equal(changes(BEFORE + ROUNDS + AFTER + "Move 38 (39, 40, 41) sts to the needles.").length, 6);
    assert.equal(changes(BEFORE + ROUNDS + AFTER + "Move 38 (39, 40, 41) sleeve stitches to the needles.").length, 6);
    assert.equal(changes(BEFORE + ROUNDS + AFTER + "Work 38 (39, 40, 41) rounds.").length, 5);
});

test("nothing moves when the rounds don't make what's printed", () => {
    for (const [from, to] of [
        ["back 50 (54, 58, 62)", "back 50 (54, 58, 63)"],
        ["until 8 rounds", "until 10 rounds"],
        ["knit back. 4 sts", "knit back. 2 sts"],
        ["4 sts increased. Round 2", "4 sts decreased. Round 2"],
    ] as const) assert.deepEqual(changes((BEFORE + ROUNDS + AFTER).replace(from, to)), [], to);
});

test("nothing moves without the repeat, or with two counts of rounds", () => {
    assert.deepEqual(changes((BEFORE + ROUNDS + AFTER).replace("Repeat the last 2 rounds", "Work")), []);
    assert.deepEqual(changes(BEFORE + ROUNDS + "Knit until 3 rounds have been worked. " + AFTER), []);
});

test("never fewer rounds than are written out", () => {
    assert.equal(changes(BEFORE + ROUNDS + AFTER, [30, 44, 66, 44, 30])[0], "8>2");
});

test("at the pattern's gauge nothing changes", () => {
    assert.deepEqual(changes(BEFORE + ROUNDS + AFTER, [24, 32, 50, 32, 24], { sts: 1, rows: 1 }), []);
});

test("a pattern with no row gauge changes nothing, and ends", () => {
    assert.deepEqual(changes(BEFORE + ROUNDS + AFTER, [27, 36, 57, 36, 27], { sts: 8 / 7, rows: Infinity }), []);
});

test("numbers that are right as printed are still settled", () => {
    const settled = new Set<number>();
    assert.deepEqual(changes(BEFORE + ROUNDS + AFTER, [24, 32, 50, 32, 24], { sts: 1, rows: 1.3 }, settled), []);
    assert.ok(settled.has((BEFORE + ROUNDS).lastIndexOf("8 rounds")));
});

test("a count given again follows the part it names, when two parts are printed the same", () => {
    // The front and back gain 8 from 30, the sleeves 4 from 34: both end on 46
    // in size L, and here on 55 and 54.
    const text = "Sizes: S (M, L, XL) Now: front 30 (34, 38, 42) sts, sleeve 34 (38, 42, 46) sts, back 30 (34, 38, 42) sts, sleeve 34 (38, 42, 46) sts. "
        + "Round 1: M1R. 6 sts increased. Round 2: M1R. 6 sts increased. Repeat the last 2 rounds until 4 rounds have been worked. "
        + "Now: front 38 (42, 46, 50) sts, sleeve 38 (42, 46, 50) sts, back 38 (42, 46, 50) sts, sleeve 38 (42, 46, 50) sts. ";
    const later = (words: string) => changes(text + words, [47, 50, 47, 50], { sts: 1.2, rows: 1.2 }).slice(4);
    assert.deepEqual(later(""), []);
    assert.deepEqual(later("Hold 38 (42, 46, 50) sleeve stitches. Work 38 (42, 46, 50) front stitches."), ["46>54", "46>55"]);
    // No part named: it could be either.
    assert.deepEqual(later("Work 38 (42, 46, 50) sts."), []);
});
