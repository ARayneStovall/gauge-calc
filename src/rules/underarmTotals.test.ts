import { test } from "node:test";
import assert from "node:assert/strict";
import { underarmTotalFixes } from "./underarmTotals.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented throughout, size L of 4. Front and back of 62, sleeves of 44.
const PARTS = "Sizes: S (M, L, XL) Now: front 54 (58, 62, 66) sts, sleeve 40 (42, 44, 46) sts, back 54 (58, 62, 66) sts, sleeve 40 (42, 44, 46) sts. ";
const BODY = "Put the sleeves on spare yarn and cast on 10 (12, 14, 16) sts under each sleeve. You now have a total of 128 (140, 152, 164) sts. ";
const SLEEVE = "Sleeve: pick up 10 (12, 14, 16) sts under the arm. You now have a total of 50 (54, 58, 62) sts. ";
const CUFF = "Next round: K1, k2tog, knit to 3 sts, ssk, k1. 2 sts decreased. You now have a total of 30 (30, 32, 34) sts. ";

const PART = /(front|sleeve|back) \d+ \(\d+, (\d+), \d+\) sts/dg;

// Each change as "printed>new", in order, with the parts as another rule left them.
function changes(text: string, parts: Array<number | null> = [71, 50, 71, 50], ratio = 8 / 7, settled?: Set<number>) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const numbers = [...text.matchAll(PART)].slice(0, 4).map(m => ({ offset: m.indices![2]![0], value: Number(m[2]), parts: [m[1]!], weight: 1, fixed: false }));
    const runs = [{ start: text.indexOf("Now:"), end: PARTS.length - 2, numbers }];
    return [...underarmTotalFixes(context, runs, new Map(numbers.flatMap((n, i): Array<[number, number]> => parts[i] === null ? [] : [[n.offset, parts[i]!]])), new Map(), { sts: ratio }, settled)]
        .sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

test("the body is the front, the back and two underarms, and the sleeve its stitches and one", () => {
    // 71 + 71 + 2 x 16 and 50 + 16. The cuff's 36.6 has to be even, as 66 is.
    assert.deepEqual(changes(PARTS + BODY + SLEEVE + CUFF), ["14>16", "152>174", "14>16", "58>66", "32>36"]);
});

test("the cuff is a whole number of decreases from the sleeve", () => {
    assert.deepEqual(changes(PARTS + BODY + SLEEVE + CUFF, [71, 51, 71, 51]), ["14>16", "152>174", "14>16", "58>67", "32>37"]);
});

test("an underarm that isn't even in every size can be odd", () => {
    const odd = (PARTS + BODY).replace("cast on 10 (12,", "cast on 11 (12,").replace("128 (140", "130 (140");
    // 15.4 by the gauge: 69 + 69 + 2 x 15, where the gauge asks for 167.
    assert.deepEqual(changes(odd, [69, 48, 69, 48], 1.1), ["14>15", "152>168"]);
});

test("the underarm picked up again follows when the foot of a page cuts its list in two", () => {
    const cut = SLEEVE.replace("14, 16) sts", "14) A Sweater | page 5 | example.com (16) sts");
    assert.deepEqual(changes(PARTS + BODY + cut).slice(2), ["14>16", "58>66"]);
    assert.deepEqual(changes(PARTS + BODY + SLEEVE.replace("pick up", "pick up the same")).slice(2), ["14>16", "58>66"]);
    // Not if what follows isn't the rest of it.
    assert.deepEqual(changes(PARTS + BODY + cut.replace("(16) sts", "(18) sts")).slice(2), ["58>66"]);
});

// The same with 2 raglan stitches after each part.
function raglanChanges(text: string, parts = [71, 50, 71, 50]) {
    const withRaglan = text.replace(PARTS, PARTS.replace(/(\d\)) sts/g, "$1 sts, 2 raglan sts"));
    const context = { patternText: withRaglan, slots: findSizeListSlots(withRaglan), resolved: resolveSizePosition(withRaglan, "L") };
    const own = [...withRaglan.matchAll(PART)].slice(0, 4).map(m => ({ offset: m.indices![2]![0], value: Number(m[2]), parts: [m[1]!], weight: 1, fixed: false }));
    const raglan = [...withRaglan.matchAll(/2 raglan/g)].map(m => ({ offset: m.index, value: 2, parts: ["raglan"], weight: 1, fixed: true }));
    const numbers = [...own, ...raglan].sort((a, b) => a.offset - b.offset);
    const runs = [{ start: withRaglan.indexOf("Now:"), end: raglan.at(-1)!.offset + 1, numbers }];
    return [...underarmTotalFixes(context, runs, new Map(own.map((n, i) => [n.offset, parts[i]!])), new Map(), { sts: 8 / 7 })]
        .sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(withRaglan.slice(o))![0]}>${to}`);
}

test("raglan stitches stay as they are, with the body or shared with the sleeves", () => {
    // 71 + 71 + 8 + 2 x 16, and 50 + 16.
    const all = BODY.replace("128 (140, 152, 164)", "136 (148, 160, 172)");
    assert.deepEqual(raglanChanges(PARTS + all + SLEEVE), ["14>16", "160>182", "14>16", "58>66"]);
    // 4 with the body, and 2 with each sleeve.
    const shared = BODY.replace("128 (140, 152, 164)", "132 (144, 156, 168)"), withTwo = SLEEVE.replace("50 (54, 58, 62)", "52 (56, 60, 64)");
    assert.deepEqual(raglanChanges(PARTS + shared + withTwo), ["14>16", "156>178", "14>16", "60>68"]);
    // 6 aren't the ones listed.
    assert.deepEqual(raglanChanges(PARTS + BODY.replace("128 (140, 152, 164)", "134 (146, 158, 170)") + SLEEVE), []);
});

test("parts that were missed aren't made up for under the arm", () => {
    assert.deepEqual(changes(PARTS + BODY + SLEEVE, [null, null, null, null]), []);
    assert.deepEqual(changes(PARTS + BODY + SLEEVE, [71, null, 71, null]), []);
    // As printed is right where the gauge hardly differs.
    assert.deepEqual(changes(PARTS + BODY + SLEEVE, [63, null, 63, null], 1.02), ["152>154"]);
});

test("an underarm that stays as printed is still settled", () => {
    const settled = new Set<number>();
    assert.deepEqual(changes(PARTS + BODY, [74, 50, 74, 50], 8 / 7, settled), ["152>176"]);
    assert.ok(settled.has((PARTS + BODY).indexOf("14, 16) sts under")));
});

test("half the body follows it", () => {
    const half = "Divide the body in half and place 64 (70, 76, 82) front stitches on spare yarn. ";
    assert.deepEqual(changes(PARTS + BODY + half), ["14>16", "152>174", "76>87"]);
    assert.deepEqual(changes(PARTS + BODY + half.replace("in half ", "")), ["14>16", "152>174"]);
});

test("whole repeats of a rib stay whole", () => {
    // Every body and sleeve is a multiple of 4. 16 would make 176 and 66.
    const four = PARTS.replaceAll("40 (42, 44, 46)", "42 (44, 46, 48)"), sleeve = SLEEVE.replace("50 (54, 58, 62)", "52 (56, 60, 64)");
    const ribbed = BODY.replace("You now", "Work in rib (k2, p2). You now");
    assert.deepEqual(changes(four + BODY + sleeve, [72, 50, 72, 50]), ["14>16", "152>176", "14>16", "60>66"]);
    assert.deepEqual(changes(four + ribbed + sleeve, [72, 50, 72, 50]), ["152>172", "60>64"]);
    // No even underarm brings 51 to one.
    assert.deepEqual(changes(four + ribbed + sleeve, [72, 51, 72, 51]), ["14>16", "152>176", "14>16", "60>67"]);
});

test("nothing moves when the total isn't those parts in every size", () => {
    assert.deepEqual(changes(PARTS + BODY.replace("152, 164", "152, 165") + SLEEVE), []);
    assert.deepEqual(changes(PARTS + BODY.replace("cast on", "bind off") + SLEEVE), []);
});

test("sleeves that came out different are left alone", () => {
    assert.deepEqual(changes(PARTS + BODY + SLEEVE, [71, 50, 71, 51]), []);
});

test("at the pattern's gauge nothing changes", () => {
    assert.deepEqual(changes(PARTS + BODY + SLEEVE + CUFF, [62, 44, 62, 44], 1), []);
});

test("the sleeve's total given again follows, and isn't taken for the cuff", () => {
    const again = "Work 10 rounds. You still have a total of 50 (54, 58, 62) sts. ";
    assert.deepEqual(changes(PARTS + BODY + SLEEVE + again + CUFF, [71, 51, 71, 51]).slice(2), ["14>16", "58>67", "58>67", "32>37"]);
});
