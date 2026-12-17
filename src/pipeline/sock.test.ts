// A whole sock's numbers agreeing with each other. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignSock, buildHeelTargets, buildToeTargets } from "./extractStampText.js";
import { buildShapingTargets } from "./shaping.js";
import { computeSectionRanges } from "./sectionRanges.js";
import type { HeelTurn } from "../patterns/heelTurn.js";
import { findSizeListSlots, isAcceptableMatch, type MatchContext } from "../rules/matchRules.js";

// Petty Harbour, shortened.
const TEXT =
    "RIBBING Cast on 56 (64, 72) stitches. Work 12 rounds. " +
    "LEG Round 1: K all stitches. Repeat rounds 1-4 an additional 15 times. " +
    "HEEL FLAP Work over the next 28 (32, 36) stitches. Row 2 (WS): Sl1, p27 (31, 35). Repeat 14 (16, 17) more times for a total of 30 (34, 36) rows. " +
    "TURN THE HEEL Row 1 (RS): Sl1 K15(17, 19), ssk, k1. Row 2 (WS): Sl1, p5, p2tog, p1. Row 3 (RS): Sl1, k6, ssk, k1. 16 (18, 20) sts remain. " +
    "PICK UP GUSSET STITCHES Pick up 16 (18, 19) stitches. Work 28 (32, 36) stitches in pattern. 76 (86, 94) stitches in total. Knit the 16 (18, 20) knit stitches, and Ktbl the 16 (18, 19) picked up stitches. " +
    "GUSSET DECREASES Repeat until you are back to 56 (64, 72) stitches. " +
    "TOE SHAPING Repeat these two rounds 7 (8, 10) more times until you have 24 (28, 28) stitches left.";

const PATTERN = { sts: 32, rows: 48 };
const KNITTER = { sts: 20, rows: 28 };
const NO_FLAP = { flap_row_stitches: 0, flap_rows_before_repeat: 0, flap_repeat_count: 0 };

function sock(heel: HeelTurn, text = TEXT) {
    const section = (name: string, stitch_count: number, repeat_multiple: number, heel_turns: HeelTurn[] = []) => ({ name, stitch_count, repeat_multiple, row_count: 0, row_repeat_multiple: 1, shaping_phases: [], heel_turns, source_quote: "" });
    const parsed = [
        section("RIBBING", 56, 2), section("LEG", 56, 4), section("HEEL FLAP", 28, 2), section("TURN THE HEEL", 16, 1, [heel]),
        section("PICK UP GUSSET STITCHES", 76, 1), section("GUSSET DECREASES", 56, 1), section("TOE SHAPING", 24, 1),
    ];
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 3, labels: ["S", "M", "L"], matchedLabel: "S" } as any };
    const ranges = computeSectionRanges(text, parsed);
    return { sections: alignSock(parsed, ranges, context), ranges, context };
}

test("the flap's numbers are read off the page when the parse leaves them out", () => {
    const { sections, ranges, context } = sock({ heel_stitches: 28, held_stitches: 28, ...NO_FLAP, turn_first_knit: 15, turn_center_stitches: 5, stitches_remaining: 16 });
    const heel = sections[3]!.heel_turns![0]!;
    assert.deepEqual([heel.flap_row_stitches, heel.flap_rows_before_repeat, heel.flap_repeat_count], [27, 2, 14]);

    const found = new Map(buildHeelTargets(sections, 3, PATTERN, KNITTER, ranges, context).map(t => [`${t.sectionName} ${t.type} ${t.numStsPtrn}`, t.precomputedRescaled]));
    assert.equal(found.get("LEG shaping_event_count 15"), 8);
    assert.equal(found.get("HEEL FLAP heel_repeat 14"), 8);
    assert.equal(found.get("HEEL FLAP heel_rows 30"), 18);
    assert.equal(found.get("TURN THE HEEL heel_stitches 15"), 9);
    assert.equal(found.get("TURN THE HEEL heel_row 9"), 7);
    assert.equal(found.get("PICK UP GUSSET STITCHES heel_pickup 16"), 10);
    assert.equal(found.get("PICK UP GUSSET STITCHES heel_stitches 76"), 48);
    assert.equal(found.get("GUSSET DECREASES heel_stitches 56"), 36);

    const toe = new Map(buildToeTargets(sections, 6, PATTERN, KNITTER, ranges, context).map(t => [t.numStsPtrn, t.precomputedRescaled]));
    assert.equal(toe.get(24), 16);
    assert.equal(toe.get(7), 4);
});

test("every full-round section shares one multiple", () => {
    const { sections } = sock({ heel_stitches: 28, held_stitches: 28, ...NO_FLAP, turn_first_knit: 15, turn_center_stitches: 5, stitches_remaining: 16 });
    assert.deepEqual(sections.map(s => s.repeat_multiple), [4, 4, 2, 1, 1, 4, 1]);
});

test("an instep written out as its own repeat doubles the round's multiple", () => {
    const text = TEXT.replace("stitches in pattern.", "stitches: k2, *p1, k3; repeat from * to last 2 sts, p1, k1.");
    const { sections } = sock({ heel_stitches: 28, held_stitches: 28, ...NO_FLAP, turn_first_knit: 15, turn_center_stitches: 5, stitches_remaining: 16 }, text);
    assert.equal(sections[0]!.repeat_multiple, 8);
});

test("a turn whose numbers don't fit together is left alone", () => {
    const { sections, ranges, context } = sock({ heel_stitches: 28, held_stitches: 28, ...NO_FLAP, turn_first_knit: 17, turn_center_stitches: 5, stitches_remaining: 16 });
    assert.deepEqual(buildHeelTargets(sections, 3, PATTERN, KNITTER, ranges, context), []);
});

test("a toe worked at two rates shares its rounds out between them", () => {
    // RYE: 60 stitches, 6 rounds to 36, then 4 more to 20.
    const text = "toe: Work rounds 1-2 a total of 4 (6, 7) times. [20 (36, 40) sts] Work round 1 a further 2 (4, 3) times. [12 (20, 28) sts]";
    const section = (name: string, stitch_count: number, repeat_multiple: number) => ({ name, stitch_count, repeat_multiple, row_count: 0, shaping_phases: [] });
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 2, totalSizes: 3 } as any };
    const ranges = new Map([[1, { start: 0, end: text.length }]]);
    const toe = buildToeTargets([section("foot", 60, 2), section("toe", 20, 1)], 1, { sts: 32, rows: 46 }, KNITTER, ranges, context);
    assert.deepEqual(new Map(toe.filter(t => t.type === "heel_repeat").map(t => [t.numStsPtrn, t.precomputedRescaled])), new Map([[6, 4], [4, 2]]));
    // 38 less 4 rounds of 4, less 2 more.
    assert.equal(toe.find(t => t.numStsPtrn === 36)?.precomputedRescaled, 22);
    assert.equal(toe.find(t => t.numStsPtrn === 20)?.precomputedRescaled, 14);
});

test("a misread center or instep is corrected from the other numbers", () => {
    // Gemini's answer for Petty Harbour in size L had both wrong.
    const { sections } = sock({ heel_stitches: 28, held_stitches: 0, ...NO_FLAP, turn_first_knit: 15, turn_center_stitches: 7, stitches_remaining: 16 });
    assert.equal(sections[3]!.heel_turns![0]!.held_stitches, 28);
    assert.equal(sections[3]!.heel_turns![0]!.turn_center_stitches, 5);
});

test("a shaping count printed as 'N more times' stays one short of the total", () => {
    // See My Vest: one decrease row, then 8 more, takes 18 stitches.
    const section = { name: "Front", stitch_count: 23, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 41, stitches_per_event: 2, event_count: 8, interval_rows: 2 }] };
    const count = (sts: number) => buildShapingTargets(section, 0, 18, sts, 25, 25).find(t => t.type === "shaping_event_count")!.precomputedRescaled;
    assert.equal(count(18), 8);
    // 46 to 26 is 10 decreases: one, then 9 more.
    assert.equal(count(20), 9);
});

test("a misread heel is corrected from the turn's numbers", () => {
    const { sections } = sock({ heel_stitches: 36, held_stitches: 28, ...NO_FLAP, turn_first_knit: 15, turn_center_stitches: 5, stitches_remaining: 16 });
    assert.equal(sections[3]!.heel_turns![0]!.heel_stitches, 28);
    assert.equal(sections[3]!.heel_turns![0]!.held_stitches, 28);
});

test("moving the start of the round to the side of the foot takes half the sole", () => {
    const { sections, ranges, context } = sock({ heel_stitches: 28, held_stitches: 28, ...NO_FLAP, turn_first_knit: 15, turn_center_stitches: 5, stitches_remaining: 16 });
    const shiftAt = (sts: number) => buildHeelTargets(sections, 3, PATTERN, { sts, rows: 48 }, ranges, context).find(t => t.type === "round_shift")!;
    assert.deepEqual([shiftAt(20).numStsPtrn, shiftAt(20).precomputedRescaled], [14, 9]);
    assert.equal(shiftAt(32).precomputedRescaled, 14);
});

test("only the k count that moves the start of the round is taken for it", () => {
    const text = "Knit across, k15 (16, 18) sts. foot: Shift beginning of round (BOR):   remove marker,  k15 (16, 18) sts, replace BOR marker. Then k15 (16, 18) sts.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 3 } as any };
    const at = [...text.matchAll(/15/g)].map(m => m.index);
    assert.deepEqual(at.map(i => isAcceptableMatch(context, i, "15", "round_shift")), [false, true, false]);
    assert.deepEqual(at.map(i => isAcceptableMatch(context, i, "15", "heel_stitches")), [true, false, true]);
});
