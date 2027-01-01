import { test } from "node:test";
import assert from "node:assert/strict";
import { writtenRowFixes } from "./writtenRows.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented rows throughout, size L of 4. 2 edge stitches each side, two
// shoulders of 12 and a back of 34 are the cast-on of 62.
const CAST_ON = "Sizes: S (M, L, XL) Cast on 54 (58, 62, 66) sts. ";
const ROW_1 = "Row 1: Sl1, k1, M1R, PM, k10 (11, 12, 13), PM, M1L, k30 (32, 34, 36), M1R, PM, k10 (11, 12, 13), PM, M1L, k1, p1. ";
const ROW_2 = "Row 2: Sl1, p2, M1LP, SM, p10 (11, 12, 13), SM, M1RP, p32 (34, 36, 38), M1LP, SM, p10 (11, 12, 13), SM, M1RP, p3. ";
const ROW_3 = "Row 3: Sl1, k3, M1R, SM, k10 (11, 12, 13), SM, M1L, k34 (36, 38, 40), M1R, SM, k10 (11, 12, 13), SM, M1L, k4. ";

// Each change as "printed>new", in order, with the cast-on stamped as `total`
// and the knitter's number after some words as another rule's.
function changes(text: string, total: number, taken: Array<[RegExp, number]> = [], ratio = { sts: 1, rows: 1 }) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const at = (words: RegExp) => new RegExp(words.source, "d").exec(text)!.indices![1]![0];
    const fixes = writtenRowFixes(context, new Map([[at(/Cast on \d+ \(\d+, (\d+)/), total], ...taken.map(([words, to]) => [at(words), to] as [number, number])]), new Set(), new Map(), ratio);
    return [...fixes].sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

test("the cast-on is shared out, and each row works what the one before left", () => {
    // 72 is 4 at the edges, 14 + 40 + 14; the back grows by 2 a row.
    assert.deepEqual(changes(CAST_ON + ROW_1 + ROW_2 + ROW_3, 72), ["12>14", "34>40", "12>14", "12>14", "36>42", "12>14", "12>14", "38>44", "12>14"]);
});

test("a plain row in between changes nothing", () => {
    const later = ROW_2.replace("Row 2", "Row 3").replace("Sl1, p2", "Sl1, p2");
    assert.deepEqual(changes(CAST_ON + ROW_1 + "Row 2: Purl to end. " + later, 72).slice(3), ["12>14", "36>42", "12>14"]);
});

test("a part given again later has the count it was given there", () => {
    const text = CAST_ON + ROW_1 + "After that: left shoulder - 10 (11, 12, 13) sts. ";
    assert.deepEqual(changes(text, 72, [[/left shoulder - \d+ \(\d+, (\d+)/, 15]]), ["12>15", "34>38", "12>15"]);
});

test("a part the list kept as printed is kept in the rows", () => {
    const text = CAST_ON + ROW_1 + "After that: left shoulder - 10 (11, 12, 13) sts, back - 50 (54, 58, 62) sts. ";
    assert.deepEqual(changes(text, 67, [[/back - \d+ \(\d+, (\d+)/, 64]]), ["34>39"]);
    // Nothing beside it has changed, so nothing has settled it.
    assert.deepEqual(changes(text, 67), ["12>13", "34>37", "12>13"]);
});

test("the rows stop where one doesn't work what the last left", () => {
    // 37 isn't 34 + 2 in this size.
    const text = CAST_ON + ROW_1 + ROW_2.replace("32 (34, 36, 38)", "32 (34, 37, 38)") + ROW_3;
    assert.deepEqual(changes(text, 72), ["12>14", "34>40", "12>14"]);
});

test("a first row that doesn't work the whole cast-on is left alone", () => {
    assert.deepEqual(changes(CAST_ON.replace("58, 62", "58, 63") + ROW_1 + ROW_2, 72), []);
});

test("a row another rule has changed is left alone", () => {
    assert.deepEqual(changes(CAST_ON + ROW_1 + ROW_2, 72, [[/M1L, k30 \(32, (34)/, 39]]), []);
    assert.deepEqual(changes(CAST_ON + ROW_1 + ROW_2, 72, [[/M1RP, p32 \(34, (36)/, 41]]).length, 3);
});

test("nothing moves until the cast-on does", () => {
    assert.deepEqual(changes(CAST_ON + ROW_1 + ROW_2, 62), []);
});

// Each front grows by 1 a row from 2, and the back by 2 from the cast-on's.
const UNTIL = "Continue until 10 (11, 12, 13) rows have been worked, counting from Row 1. ";
const COUNTS = "You have: left front - 12 (13, 14, 15) sts, back - 50 (54, 58, 62) sts, right front - 12 (13, 14, 15) sts. ";
const WIDER = { sts: 72 / 62, rows: 1.5 };

test("the rows carried on are as many as make the counts after them", () => {
    // 1.5 times the rows would be 18, and a back of 76; the gauge asks for 67.
    // 14 rows make 40 + 28 and 2 + 14.
    assert.deepEqual(changes(CAST_ON + ROW_1 + ROW_2 + ROW_3 + UNTIL + COUNTS, 72, [], WIDER).slice(9), ["12>14", "14>16", "58>68", "14>16"]);
});

test("the same count given again follows, and another one doesn't", () => {
    const text = CAST_ON + ROW_1 + ROW_2 + ROW_3 + UNTIL + COUNTS + "Work the sleeves. Now: sleeves - 40 (42, 44, 46) sts, back - 50 (54, 58, 62) sts. ";
    assert.deepEqual(changes(text, 72, [], WIDER).slice(9), ["12>14", "14>16", "58>68", "14>16", "58>68"]);
});

test("counts the rows don't make in every size leave the rows alone", () => {
    const counts = "You have: back - 50 (54, 58, 63) sts. ";
    assert.equal(changes(CAST_ON + ROW_1 + ROW_2 + ROW_3 + UNTIL + counts, 72, [], WIDER).length, 9);
});

test("increases that come every few rows are counted", () => {
    // The fronts take one more in every other row: 2 + 10 + 5, 2 + 11 + 5, ...
    const more = (row: string) => row.replace("Sl1, k1, M1R", "Sl1, M1R, k1, M1R");
    const second = ROW_2.replace("Sl1, p2, M1LP", "Sl1, p3, M1LP"), third = ROW_3.replace("Sl1, k3, M1R", "Sl1, M1R, k4, M1R");
    const fourth = "Row 4: Sl1, p6, M1LP, SM, p10 (11, 12, 13), SM, M1RP, p36 (38, 40, 42), M1LP, SM, p10 (11, 12, 13), SM, M1RP, p5. ";
    const text = CAST_ON + more(ROW_1) + second + third + fourth + UNTIL + "You have: left front - 17 (19, 20, 22) sts. ";
    // 1.16 times 20 is 23.2: 14 rows make 2 + 14 + 7.
    assert.deepEqual(changes(text, 72, [], WIDER).slice(12), ["12>14", "20>23"]);
});

test("a cast-on that's even in every size is kept even when the counts need it", () => {
    const text = CAST_ON + ROW_1 + ROW_2 + ROW_3;
    assert.equal(changes(text + UNTIL + COUNTS, 71, [], WIDER)[0], "62>72");
    assert.ok(!changes(text, 71, [], WIDER).some(c => c.startsWith("62>")));
});
