// Which new number goes on each number in a run of text. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildShapingTargets } from "./shaping.js";
import { buildToeTargets } from "./sockTargets.js";
import { computeSectionRanges } from "./sectionRanges.js";
import { findItemStamps } from "./itemStamps.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";

const contextFor = (patternText: string, position: number, totalSizes: number): MatchContext =>
    ({ patternText, slots: findSizeListSlots(patternText), resolved: { position, totalSizes, labels: [], matchedLabel: null } });
const target = (type: string, numStsPtrn: number, rest: object) => ({ type, numStsPtrn, ptrnCnt: 24, knitterCnt: 22, repeatMultiple: 1, sectionName: "x", sectionIndex: 0, ...rest });

test("a number only gets one replacement, the one worked out for it", () => {
    // The dog sweater XL: the 5 is also what the parser gave as the row count.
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

test("a repeat that isn't needed any more becomes 0, but only where it says more", () => {
    // One decrease round written out, then two more: 20 sts down to 14.
    const section = { name: "x", stitch_count: 14, repeat_multiple: 1, shaping_phases: [{ start_stitch_count: 20, stitches_per_event: 2, event_count: 2, interval_rows: 4 }] };
    const stamp = (text: string, sts = 8) => findItemStamps(buildShapingTargets(section, 0, 20, sts, 24, 24).filter(t => t.type === "shaping_event_count"), text, 0, new Map([[0, { start: 0, end: text.length }]]), contextFor(text, 1, 2)).map(s => s.rescaled);
    assert.deepEqual(stamp("Repeat the last round 2 (3) more times."), [0]);
    assert.deepEqual(stamp("Repeat the last round another 2 (3) times."), [0]);
    assert.deepEqual(stamp("Work the decrease round 2 (3) times."), []);
    assert.deepEqual(stamp("Repeat the last round 2 (3) more times.", 20), [2]);
    // No shaping left at all, so the round written out would be wrong too.
    assert.deepEqual(stamp("Repeat the last round 2 (3) more times.", 1), []);
});

test("a count on its own stays odd or even, except in a sock", () => {
    // 30 sts at a gauge of 24 is 28.75 at 23: 28 stays even, a sock takes the nearer 29.
    const stamp = (text: string) => findItemStamps([target("stitches", 30, { ptrnCnt: 24, knitterCnt: 23 })], text, 0, new Map([[0, { start: 0, end: text.length }]]), contextFor(text, 1, 1)).map(s => s.rescaled);
    assert.deepEqual(stamp("Cast on 30 sts."), [28]);
    assert.deepEqual(stamp("Cast on 30 sts. Turn the heel."), [29]);
});
