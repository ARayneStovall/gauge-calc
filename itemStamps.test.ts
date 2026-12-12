// Which new number goes on each number in a run of text. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildToeTargets, computeSectionRanges, findItemStamps } from "./extractStampText.js";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";

const contextFor = (patternText: string, position: number, totalSizes: number): MatchContext =>
    ({ patternText, slots: findSizeListSlots(patternText), resolved: { position, totalSizes, labels: [], matchedLabel: null } });
const target = (type: string, numStsPtrn: number, rest: object) => ({ type, numStsPtrn, ptrnCnt: 24, knitterCnt: 22, repeatMultiple: 1, sectionName: "x", sectionIndex: 0, ...rest });

test("a number only gets one replacement, the one worked out for it", () => {
    // Edinburgh XL: the 5 is also what the parser gave as the row count.
    const text = "Knit 3 (3) 4 (4) 5 (5), CO 10";
    const targets = [target("rows", 5, {}), target("arm_hole", 5, { precomputedRescaled: 6 })];
    const stamps = findItemStamps(targets, text, 0, new Map([[0, { start: 0, end: text.length }]]), contextFor(text, 6, 6));
    assert.deepEqual(stamps.map(s => [s.target.type, s.rescaled]), [["arm_hole", 6]]);
});

test("a count that can't be worked out leaves the old number", () => {
    const text = "Work 24 rows every 4 rows";
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    const targets = [target("rows", 24, { ptrnCnt: 0 }), target("shaping_interval", 4, { precomputedRescaled: Infinity })];
    assert.deepEqual(findItemStamps(targets, text, 0, ranges, contextFor(text, 1, 1)), []);
});

test("a section that wasn't found doesn't stamp the introduction", () => {
    const text = "Materials 80 g of yarn. BODY Cast on 60 sts and knit.";
    const ranges = computeSectionRanges(text, [{ name: "Missing", source_quote: "zzz qqq" }, { name: "BODY", source_quote: "Cast on 60 sts" }]);
    assert.deepEqual(findItemStamps([target("stitches", 80, {})], text, 0, ranges, contextFor(text, 1, 1)), []);
});

test("a toe starts from the round stamped on the foot", () => {
    const text = "Toe: 32 (36) sts on each needle. Decrease until 16 (20) sts remain.";
    const foot = { name: "Foot", stitch_count: 64, repeat_multiple: 2, new_stitch_count: 58 };
    const toe = { name: "Toe", stitch_count: 16, repeat_multiple: 1 };
    const targets = buildToeTargets([foot, toe], 1, { sts: 32, rows: 46 }, { sts: 28, rows: 40 }, new Map([[1, { start: 0, end: text.length }]]), contextFor(text, 1, 2));
    assert.equal(targets.find(t => t.numStsPtrn === 32)?.precomputedRescaled, 29);
});
