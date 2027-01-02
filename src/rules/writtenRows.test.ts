import { test } from "node:test";
import assert from "node:assert/strict";
import { wholeRepeats, writtenRowFixes } from "./writtenRows.js";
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

// In the round, size L of 4: a back and front of 34, sleeves of 12 and four
// raglans of 2 are the cast-on of 100.
const ROUND = "Sizes: S (M, L, XL) Cast on 88 (94, 100, 106) sts. ";
const SHORT_1 = "Short row 1 (increase row): M1R, PM to mark the beginning of the round, SM, k2, PM, M1L, k10 (11, 12, 13), M1R, PM, k2, PM, M1L, k30 (32, 34, 36), M1R, PM, k2, PM, M1L, k10 (11, 12, 13), M1R, PM, k2, PM, M1L, k1, turn. 8 sts increased. ";
const SHORT_2 = "Short row 2: Slip first stitch and create Double stitch, p1, SM, p2, SM, p12 (13, 14, 15), SM, p2, SM, p32 (34, 36, 38), SM, p2, SM, p12 (13, 14, 15), SM, p2, SM, p2, turn. ";
const SHORT_3 = "Short row 3 (increase row): Slip first stitch and create Double stitch, k1, M1R, SM, k2, SM, M1L, k12 (13, 14, 15), M1R, SM, k2, SM, M1L, k32 (34, 36, 38), M1R, SM, k2, SM, M1L, k12 (13, 14, 15), M1R, SM, k2, SM, M1L, k1, knit through both legs of Double stitch, k1, turn. ";
const SHORT_4 = "Short row 4: Slip first stitch and create Double stitch, p3, SM, p2, SM, p14 (15, 16, 17), SM, p2, SM, p34 (36, 38, 40), SM, p2, SM, p14 (15, 16, 17), SM, p2, SM, p5, turn. ";

test("a short row that stops in the front leaves it as wide as the back", () => {
    // 120 is 8 + 2 x 41 + 2 x 15.
    assert.deepEqual(changes(ROUND + SHORT_1 + SHORT_2 + SHORT_3 + SHORT_4, 120),
        ["12>15", "34>41", "12>15", "14>17", "36>43", "14>17", "14>17", "36>43", "14>17", "16>19", "38>45", "16>19"]);
});

test("the parts are what the yoke's rounds grow to its counts", () => {
    // 30 rounds add 30: a front of 69 began as 39, and sleeves of 47 as 17.
    const yoke = "Work until 20 (22, 24, 26) rounds have been completed. You have: front - 50 (54, 58, 62) sts, left sleeve - 30 (33, 36, 39) sts, back - 50 (54, 58, 62) sts, right sleeve - 30 (33, 36, 39) sts. ";
    const now: Array<[RegExp, number]> = [[/until \d+ \(\d+, (\d+)/, 30], [/front - \d+ \(\d+, (\d+)/, 69], [/left sleeve - \d+ \(\d+, (\d+)/, 47], [/back - \d+ \(\d+, (\d+)/, 69], [/right sleeve - \d+ \(\d+, (\d+)/, 47]];
    assert.deepEqual(changes(ROUND + SHORT_1 + yoke, 120, now), ["12>17", "34>39", "12>17"]);
    // Counts that don't make the cast-on aren't followed.
    assert.deepEqual(changes(ROUND + SHORT_1 + yoke, 126, now), ["12>15", "34>44", "12>15"]);
});

test("a short row that leaves something else is left alone", () => {
    // 41 isn't the back's 34 with the stitch already worked.
    assert.deepEqual(changes(ROUND.replace("94, 100", "94, 107") + SHORT_1, 130), []);
});

test("rows after one that doesn't turn stop there", () => {
    assert.equal(changes(ROUND + SHORT_1 + SHORT_2.replace(", turn", ""), 120).length, 3);
});

test("a cast-on that stays still moves a stitch between the parts if the yoke's counts do", () => {
    const yoke = "Work until 20 (22, 24, 26) rounds have been completed. You have: front - 50 (54, 58, 62) sts, left sleeve - 30 (33, 36, 39) sts. ";
    const now = (front: number, sleeve: number): Array<[RegExp, number]> => [[/until \d+ \(\d+, (\d+)/, 20], [/front - \d+ \(\d+, (\d+)/, front], [/left sleeve - \d+ \(\d+, (\d+)/, sleeve]];
    // 8 + 2 x 33 + 2 x 13 is still 100.
    assert.deepEqual(changes(ROUND + SHORT_1 + yoke, 100, now(53, 33)), ["12>13", "34>33", "12>13"]);
    assert.deepEqual(changes(ROUND + SHORT_1 + yoke, 100, now(54, 32)), []);
    assert.deepEqual(changes(ROUND + SHORT_1 + yoke, 100, now(53, 34)), []);
});

// Size L of 4: a back and front of "[k2, p2] 6 times" and 2 more, sleeves of 3
// and 2 more, and four raglans of 2 are the cast-on of 88.
const RIBBED = "Sizes: S (M, L, XL) Cast on 72 (72, 88, 88) sts. ";
const RIB_1 = "Round 1 (increase round): M1R, PM to mark the beginning of the round, SM, k2, PM, M1L, p2, [k2, p2] 2 (2, 3, 3) times, M1R, PM, k2, PM, M1L, p2, [k2, p2] 5 (5, 6, 6) times, M1R, PM, k2, PM, M1L, p2, [k2, p2] 2 (2, 3, 3) times, M1R, PM, k2, PM, M1L, p2, [k2, p2] 5 (5, 6, 6) times, k1. 8 sts increased. ";
const RIB_2 = "Round 2: SM, k2, SM, k1, p2, [k2, p2] 2 (2, 3, 3) times, k1, SM, k2, SM, k1, p2, [k2, p2] 5 (5, 6, 6) times, k1, SM, k2, SM, k1, p2, [k2, p2] 2 (2, 3, 3) times, k1, SM, k2, SM, k1, p2, [k2, p2] 5 (5, 6, 6) times, k1. ";
const RIB_YOKE = "Work until 40 (48, 48, 56) rounds have been completed. You have: front - 62 (70, 74, 82) sts, left sleeve - 50 (58, 62, 70) sts. ";
const ribbed = (text: string) => wholeRepeats({ patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") })
    .map(({ castOn, stitches, rounds, every }) => [castOn.values[2], stitches, rounds?.values[2], every]);

test("the repeats take the change, and the next round works them", () => {
    // 96 is 8 + 2 x 30 + 2 x 14.
    assert.deepEqual(changes(RIBBED + RIB_1 + RIB_2, 96), ["6>7", "6>7", "6>7", "6>7"]);
    // 92 doesn't come to whole ribs.
    assert.deepEqual(changes(RIBBED + RIB_1 + RIB_2, 92), []);
});

test("the repeats are what the yoke's rounds grow to its counts", () => {
    const now: Array<[RegExp, number]> = [[/until \d+ \(\d+, (\d+)/, 60], [/front - \d+ \(\d+, (\d+)/, 86], [/left sleeve - \d+ \(\d+, (\d+)/, 78]];
    // A front of 86 began as 26, and sleeves of 78 as 18.
    assert.deepEqual(changes(RIBBED + RIB_1 + RIB_YOKE, 96, now), ["3>4", "3>4"]);
});

test("whole ribs in every part say what the cast-on and the rounds go by", () => {
    assert.deepEqual(ribbed(RIBBED + RIB_1 + RIB_YOKE), [[88, 8, 48, 4]]);
    // No yoke counts, or not at the same point of the rib in every size.
    assert.deepEqual(ribbed(RIBBED + RIB_1), [[88, 8, undefined, 1]]);
    assert.deepEqual(ribbed(RIBBED + RIB_1 + RIB_YOKE.replace("40 (48, 48, 56)", "40 (46, 48, 56)").replace("62 (70", "62 (68").replace("50 (58", "50 (56")), [[88, 8, 48, 1]]);
    // Counts that aren't what the round works.
    assert.deepEqual(ribbed(RIBBED.replace("88, 88", "88, 92") + RIB_1), []);
});

// The shaping on every other row, so two counts of rows make the same back.
const plainBetween = CAST_ON + ROW_1 + "Row 2: Purl to end. " + ROW_2.replace("Row 2", "Row 3") + "Row 4: Purl to end. ";

test("rows that end on the same side in every size still do", () => {
    const text = plainBetween + "Continue until 10 (12, 14, 16) rows have been worked, counting from Row 1. You have: back - 40 (44, 48, 52) sts. ";
    // 15 rows are nearer to 14 x 1.05, and make the same back as 16.
    assert.ok(changes(text, 70, [], { sts: 70 / 62, rows: 1.05 }).includes("14>16"));
});

test("a cast-on given twice before the rows is made even in both places", () => {
    const text = CAST_ON + "Work the collar. You have 54 (58, 62, 66) sts. " + ROW_1 + ROW_2 + ROW_3 + UNTIL + COUNTS;
    assert.deepEqual(changes(text, 71, [[/You have 54 \(58, (62)/, 71]], WIDER).slice(0, 2), ["62>72", "62>72"]);
    // Not another piece that starts with as many.
    const two = CAST_ON + "Work as shown. " + CAST_ON.replace("Sizes: S (M, L, XL) ", "") + ROW_1 + ROW_2 + ROW_3 + UNTIL + COUNTS;
    assert.equal(changes(two, 71, [[/shown\. Cast on 54 \(58, (62)/, 71]], WIDER).filter(c => c === "62>72").length, 1);
});

test("without a row gauge the rows are left as they are, and it ends", () => {
    // The nine sides of the written rows, and nothing after them.
    assert.equal(changes(CAST_ON + ROW_1 + ROW_2 + ROW_3 + UNTIL + COUNTS, 72, [], { sts: 72 / 62, rows: Infinity }).length, 9);
});
