import { test } from "node:test";
import assert from "node:assert/strict";
import { findPartLists, rescalePartCounts, settlePartTotals } from "./partCounts.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented rows throughout, size M of 5.
const pattern = { sts: 20, rows: 28 };
const knitter = { sts: 22, rows: 30 };
const SIZES = "Sizes: S (M, L, XL, XXL). ";

const contextFor = (text: string) => ({ patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "M") });
type Ranges = Map<number, { start: number; end: number }>;
// Each change, as "printed>new", in order.
function changes(text: string, sections: any[] = [], ranges: Ranges = new Map()) {
    const context = contextFor(text);
    const runs = settlePartTotals(context, sections, ranges, pattern, knitter);
    return rescalePartCounts(context, sections, ranges, pattern, knitter, runs).placed.sort((a, b) => a.offset - b.offset).map(p => `${p.from}>${p.to}`);
}

const PANELS = "56 (61, 66, 72, 78) sts on the front panel, 2 raglan sts, 40 (44, 47, 50, 53) sts on the left sleeve, 2 raglan sts, 56 (61, 66, 72, 78) sts on the back panel, 2 raglan sts, and 40 (44, 47, 50, 53) sts on the right sleeve";

test("parts in any wording are a list when they make a printed total in every size", () => {
    // 200 (218, 234, 252, 270) with the 6 raglan sts the list names, and 2 more after it.
    const text = `${SIZES}You have 198 (216, 232, 250, 268) sts. Here is where they sit: ${PANELS}. Carry on.`;
    const lists = findPartLists(contextFor(text), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 1);
    const sum = lists[0]!.numbers.reduce((s, n) => s + n.weight * lists[0]!.newValues.get(n.offset)!, 0);
    assert.equal(sum, lists[0]!.newTotal);
    assert.equal(lists[0]!.total, 216);
});

test("a number after the last part isn't in the list if the total says so", () => {
    const text = `${SIZES}You have 198 (216, 232, 250, 268) sts. Here is where they sit: ${PANELS}, 8 raglan sts in all. Carry on.`;
    assert.equal(findPartLists(contextFor(text), [], new Map(), pattern, knitter)[0]?.total, 216);
});

test("counts that make no total and have no matching pair aren't a list", () => {
    const text = `${SIZES}Now: 56 (61, 66, 72, 78) sts on the front panel, 40 (44, 47, 50, 53) sts on the left sleeve, 57 (63, 69, 74, 79) sts on the back panel. Carry on.`;
    assert.deepEqual(changes(text), []);
});

test("sides that can't be told apart aren't read", () => {
    const text = `${SIZES}front panel: 56 (61, 66, 72, 78) sts; back panel: 56 (61, 66, 72, 78) sts; left sleeve: 40 (44, 47, 50, 53) sts; front panel. Carry on.`;
    assert.deepEqual(changes(text), []);
});

const FIRST = "After part one: left front – 25 (27, 29, 32, 34) sts, back – 58 (62, 66, 72, 76) sts, right front – 25 (27, 29, 32, 34) sts. Work on. ";
const SECOND = "After part two: left front – 30 (32, 35, 38, 41) sts, back – 58 (62, 66, 72, 76) sts, right front – 30 (32, 35, 38, 41) sts. Work on. ";

test("a part goes on from its count in the list before", () => {
    // 27 is 30 and 5 more is 6 more: 36. On its own 32 would be 35.
    assert.deepEqual(changes(SIZES + FIRST + SECOND), ["27>30", "62>68", "27>30", "32>36", "62>68", "32>36"]);
});

test("a part that's even in every size stays even", () => {
    // 66 (70, 74, 80, 84) is 77 at this gauge.
    const text = `${SIZES}After part one: left front – 25 (27, 29, 32, 34) sts, back – 66 (70, 74, 80, 84) sts, right front – 25 (27, 29, 32, 34) sts. Work on.`;
    assert.ok(["70>76", "70>78"].includes(changes(text)[1]!));
});

const BUILT = `${SIZES}COLLAR CO 80 (80, 96, 96, 112) sts. YOKE Work until 40 (48, 56, 64, 72) rounds are done, making more as you go. The layout: 62 (70, 82, 90, 102) sts on the front panel, 58 (66, 78, 86, 98) sts on the left sleeve, 62 (70, 82, 90, 102) sts on the back panel, and 58 (66, 78, 86, 98) sts on the right sleeve. Carry on.`;
const builtRanges: Ranges = new Map([[0, { start: BUILT.indexOf("COLLAR"), end: BUILT.indexOf("YOKE") }], [1, { start: BUILT.indexOf("YOKE"), end: BUILT.length }]]);

test("parts built from a cast-on and rounds add up to what those make", () => {
    // 80 + 4 x 48 in every size. At this gauge 88 + 4 x 52, not 272 x 1.1.
    const sections = [{ name: "COLLAR", stitch_count: 80, repeat_multiple: 4 }, { name: "YOKE", stitch_count: 999, repeat_multiple: 4, row_count: 48, row_repeat_multiple: 2 }];
    const lists = findPartLists(contextFor(BUILT), sections, builtRanges, pattern, knitter);
    assert.equal(lists[0]?.newTotal, 88 + 4 * 52);
    // All 2 over a rib of 4, in every size.
    for (const to of lists[0]!.newValues.values()) assert.equal(to % 4, 2);
});

test("parts built from rounds that aren't known are left as printed", () => {
    const sections = [{ name: "COLLAR", stitch_count: 80, repeat_multiple: 4 }, { name: "YOKE", stitch_count: 999, repeat_multiple: 4 }];
    assert.deepEqual(changes(BUILT, sections, builtRanges), []);
});

test("two fronts that make the back in every size still do", () => {
    // The back's 50 is 56, so each 25 is 28. Going on from the first list they'd be 27.
    const first = "After part one: left front – 20 (21, 25, 26, 30) sts, back – 46 (50, 56, 60, 66) sts, right front – 20 (21, 25, 26, 30) sts. Work on. ";
    const second = "After part two: left front – 23 (25, 28, 30, 33) sts, back – 46 (50, 56, 60, 66) sts, right front – 23 (25, 28, 30, 33) sts. Work on. ";
    const to = changes(SIZES + first + second).slice(3).map(change => Number(change.split(">")[1]));
    assert.deepEqual(to, [28, 56, 28]);
});

const UNTIL = `${SIZES}YOKE Repeat these two rounds until you have 192 (208, 224, 240, 256) stitches. [40 (44, 47, 50, 53) for each sleeve, 56 (60, 65, 70, 75) for both front and back] Carry on.`;

test("a list part way through a section's shaping takes the count the shaping reaches", () => {
    const ranges: Ranges = new Map([[0, { start: UNTIL.indexOf("YOKE"), end: UNTIL.length }]]);
    const section = (joined: boolean) => ({ name: "YOKE", stitch_count: 300, counts_between: [{ was: 208, now: 232, from: 80, added: 144, joined }] });
    // 229 on its own.
    assert.equal(findPartLists(contextFor(UNTIL), [section(true)], ranges, pattern, knitter)[0]?.newTotal, 232);
    // Not where the shaping's start was scaled on its own.
    assert.notEqual(findPartLists(contextFor(UNTIL), [section(false)], ranges, pattern, knitter)[0]?.newTotal, 232);
});
