import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMatchContext } from "../pipeline/parse.js";
import { checkSums, findPartSums, type Sum } from "./sumCheck.js";

// Invented: front + back + 2 sleeves + 4 raglan sts make the total.
const TEXT = "Sizes: XS (S, M, L, XL). You have 124 (137, 150, 161, 176) sts: 40 (44, 49, 52, 58) front, 44 (49, 53, 57, 62) back, 18 (20, 22, 24, 26) each sleeve and 4 raglan sts.";
const context = buildMatchContext(TEXT, "XS");
const sums = findPartSums(context);
const at = (words: string) => TEXT.indexOf(words);
const [total, front, back, sleeve] = ["124 (", "40 (", "44 (49", "18 ("].map(at) as [number, number, number, number];
const ratios = { sts: 1.25, rows: 1.25 };
const verdict = (stamps: [number, number][], offset = total, from: Sum[] = sums, gauge = ratios) => {
    const stamped = new Map(stamps);
    return checkSums(from, context.resolved!.position, gauge, offset, o => stamped.get(o));
};

test("parts that make a total in every size are found", () => {
    assert.ok(sums.some(s => s.constant === 4 && s.terms.length === 4));
});

test("numbers that still make the total fit, and ones that don't break it", () => {
    assert.equal(verdict([[total, 153], [front, 50], [back, 55], [sleeve, 22]]), "fits");
    assert.equal(verdict([[total, 155], [front, 50], [back, 55], [sleeve, 22]]), "breaks");
    // Only the total moved.
    assert.equal(verdict([[total, 155]]), "breaks");
});

test("numbers that agree with each other but are the wrong size don't fit", () => {
    assert.equal(verdict([[total, 220], [front, 72], [back, 80], [sleeve, 32]]), "unknown");
});

test("a number no sum is about can't be judged", () => {
    assert.equal(verdict([[total, 155]], 0), "unknown");
    assert.equal(verdict([[total, 155]], total, []), "unknown");
});

test("a constant that might be rescaled isn't proof either way", () => {
    const pair: Sum[] = [{ constant: 84, exact: false, terms: [{ list: sums[0]!.terms[0]!.list, coefficient: 1 }, { list: sums.flatMap(s => s.terms).find(t => t.list.offsets[0] === front)!.list, coefficient: -1 }] }];
    assert.equal(verdict([[total, 134], [front, 50]], total, pair), "unknown");
    assert.equal(verdict([[total, 155], [front, 50]], total, pair), "unknown");
    assert.equal(verdict([[total, 145], [front, 50]], total, pair), "breaks");
});

test("with no row gauge, the size is judged by the stitch gauge", () => {
    for (const rows of [Infinity, NaN, 0]) {
        const gauge = { sts: 1.25, rows };
        assert.equal(verdict([[total, 153], [front, 50], [back, 55], [sleeve, 22]], total, sums, gauge), "fits");
        assert.equal(verdict([[total, 1240], [front, 400], [back, 440], [sleeve, 198]], total, sums, gauge), "unknown");
    }
});
