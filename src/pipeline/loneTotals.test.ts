// Totals rescaled with the start and repeats that build them. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignLoneTotals, findRelation, shareRepeats } from "./loneTotals.js";
import type { SizeList } from "../rules/links.js";
import { findSizeListSlots, isClaimed, type MatchContext } from "../rules/matchRules.js";
import type { WorkingSection } from "../types.js";

const list = (values: number[], start = 0): SizeList => ({ start, end: start + 1, values, own: start });

// The size lists of the patterns the study found, as printed.
test("a total is a start plus repeats, the same way in every size", () => {
    // A sample pattern: cast on, then 4 increases each time.
    const relation = findRelation(list([122, 130, 142, 154, 166]), [[list([74, 82, 90, 98, 106])]], [[list([10, 10, 11, 12, 13])]]);
    assert.equal(relation?.perRepeat, 4);
    assert.ok(relation?.start && relation.repeats);
    // 393176's back neck: 14 more stitches each time.
    assert.equal(findRelation(list([128, 128, 144, 144, 160, 160, 162, 162]), [[list([58, 58, 60, 60, 62, 62, 64, 64])]], [[list([3, 3, 4, 4, 5, 5, 5, 5])]])?.perRepeat, 14);
});

test("a second set of repeats can add to the total too", () => {
    // A lace pattern's back: "another 7 (8) times, then Row 1 another 1 (0) time".
    const relation = findRelation(
        list([78, 86, 94, 110, 118, 126, 134, 146, 154]),
        [[list([44, 48, 52, 60, 64, 68, 72, 78, 82])]],
        [[list([7, 8, 9, 11, 12, 13, 14, 16, 17])], [list([1, 1, 1, 1, 1, 1, 1, 0, 0])]],
    );
    assert.deepEqual([relation?.perRepeat, relation?.perExtra], [4, 2]);
});

test("a start that's the same in every size isn't a list", () => {
    // A lace pattern's front triangle casts on 4 in every size.
    const relation = findRelation(list([39, 43, 47, 55, 59, 63, 67, 73, 77]), [], [[list([16, 18, 20, 24, 26, 28, 30, 33, 35])]]);
    assert.equal(relation?.start, null);
    assert.equal(relation?.perRepeat, 2);
});

test("repeats that are the same in every size leave the total a fixed distance from the start", () => {
    // A sample pattern's short rows add 32 stitches in every size.
    const relation = findRelation(list([112, 116, 116, 120, 120, 124, 128, 128, 128]), [[list([80, 84, 84, 88, 88, 92, 96, 96, 96])]], []);
    assert.ok(relation?.start);
    assert.equal(relation?.repeats, null);
});

test("a repeat count that's the same in every size isn't taken as repeats", () => {
    // "2 (2, 2, 2, 2) times" fits with any number of stitches per repeat, so
    // the total is the start and a fixed number more, not 40 fewer a repeat.
    const relation = findRelation(list([120, 124, 128, 132, 136]), [[list([88, 92, 96, 100, 104])]], [[list([2, 2, 2, 2, 2])]]);
    assert.ok(relation?.start);
    assert.equal(relation?.repeats, null);
    assert.equal(relation?.perRepeat, 0);
});

test("no relation where two different starts would do, or with too few sizes", () => {
    assert.equal(findRelation(list([20, 30, 40, 50]), [[list([10, 20, 30, 40])], [list([12, 22, 32, 42])]], []), null);
    assert.equal(findRelation(list([20, 30, 40]), [[list([10, 20, 30])]], [[list([1, 2, 3])]]), null);
});

// The knitter's size is the fifth. Each section starts at its name.
function run(text: string, sections: WorkingSection[], knitterSts = 26) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 5, totalSizes: 5 } as any };
    const starts = sections.map(s => text.indexOf(s.name!.toUpperCase()));
    const ranges = new Map(sections.map((_, i) => [i, { start: starts[i]!, end: starts[i + 1] ?? text.length }]));
    const result = alignLoneTotals(context, sections, ranges, { sts: 24, rows: 34 }, { sts: knitterSts, rows: 34 }, new Set());
    return { context, result, at: (printed: string) => text.indexOf(printed) };
}

const BACK = "BACK Cast on 44 (48, 52, 60, 64) sts. Row 1 (RS): K2, m1R, k until 2 sts remain, m1L, k2. 2 sts inc’d. Repeat Rows 1-2 another 7 (8, 9, 11, 12) times, then Row 1 another 1 (1, 1, 1, 1) time. 78 (86, 94, 110, 118) sts on needles.";

test("the start follows the gauge, and the repeats take the total as near the gauge's as they can", () => {
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { context, result, at } = run(BACK, sections);
    // 64 sts at 26 for 24 is 69; 69 + 4 + 2 + 4 x 13 = 127, the nearest to 127.8.
    assert.deepEqual(result.placed, [{ offset: at("64)"), from: 64, to: 69 }, { offset: at("12)"), from: 12, to: 13, canBeZero: true }]);
    assert.equal(sections[0]!.new_stitch_count, 127);
    // Nothing else can take another size's number from those lists.
    assert.ok(isClaimed(context, at("60, 64")));
});

test("a total that doesn't add up with the lists before it is left as printed", () => {
    const text = BACK.replace("78 (86, 94, 110, 118)", "79 (86, 94, 110, 118)");
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { context, result, at } = run(text, sections);
    assert.deepEqual(result.placed, []);
    assert.deepEqual(result.leftAsPrinted, [at("118)")]);
    assert.ok(isClaimed(context, at("118)")));
    assert.equal(sections[0]!.new_stitch_count, undefined);
});

test("repeats of plain rows don't build a total", () => {
    const text = "Round 2: Work ribbing (K1, P1) in first 8 sts, K to end. Work Round 2 a total of 5 (6, 6, 7, 7) times. There are now 38 (44, 52, 58, 64) sts.";
    const sections = [{ name: "Midsection", stitch_count: 64, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { result } = run(text, sections);
    assert.deepEqual(result, { placed: [], leftAsPrinted: [] });
});

test("a section that casts on its own stitches starts from them", () => {
    // The back's total is a fixed distance from the front's, less 2 for each
    // repeat, in every size: chance, since the front starts from its own 4.
    const text = BACK + " FRONT Cast on 4 sts. Set-Up Row: K2, m1L, k2. 1 st inc’d, 5 sts. Row 2 (RS): K2, m1R, k until 2 sts remain, m1L, k2. 2 sts inc’d. Repeat Rows 1-2 another 16 (18, 20, 24, 26) times, then work one more row from the WS. 39 (43, 47, 55, 59) sts.";
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [] }, { name: "Front", stitch_count: 59, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { result, at } = run(text, sections);
    // 7 + 2 x 28 = 63, the nearest to 59 at 26 for 24 (63.9) it can reach.
    assert.deepEqual(result.placed.at(-1), { offset: at("26)"), from: 26, to: 28, canBeZero: true });
    assert.equal(sections[1]!.new_stitch_count, 63);
});

test("a list an earlier section left as printed doesn't start a later one", () => {
    // The back's total doesn't add up, so it stays 118. The front adds to it,
    // but can't be rescaled from a 118 the page keeps, or settle the back's count.
    const text = BACK.replace("78 (86, 94, 110, 118)", "79 (86, 94, 110, 118)") + " FRONT Work as for Back. Next row (RS): K2, m1R, k until 2 sts remain, m1L, k2. 2 sts inc’d. Repeat this row another 3 (4, 5, 6, 7) times. 85 (94, 104, 122, 132) sts.";
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [] }, { name: "Front", stitch_count: 132, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { result, at } = run(text, sections);
    assert.equal(sections[0]!.new_stitch_count, undefined);
    assert.equal(sections[1]!.new_stitch_count, undefined);
    assert.deepEqual(result.leftAsPrinted, [at("118)"), at("132)")]);
    assert.deepEqual(result.placed, []);
});

test("the stitch pattern's repeat is kept only where that keeps the total near the gauge's", () => {
    // A repeat of 7: totals that keep it are 111 and 139, 17 and 11 from
    // 127.8, so the nearest, 127, is taken.
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [], repeat_multiple: 7 }] as WorkingSection[];
    run(BACK, sections);
    assert.equal(sections[0]!.new_stitch_count, 127);
});

test("a total the knitter works until follows the gauge", () => {
    // No repeat count to build it from, but none needed: rescaled as usual.
    const text = "BACK Cast on 44 (48, 52, 60, 64) sts. Row 1 (RS): K2, m1R, k until 2 sts remain, m1L, k2. 2 sts inc’d. Repeat Rows 1-2 until there are 78 (86, 94, 110, 118) sts.";
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { context, result, at } = run(text, sections);
    assert.deepEqual(result, { placed: [], leftAsPrinted: [] });
    assert.ok(!isClaimed(context, at("118)")));
});

test("inches aren't increases", () => {
    const text = "MIDSECTION Work even until piece measures 10 inches. Work Rows 1-4 5 (6, 6, 7, 7) times. There are now 38 (44, 52, 58, 64) sts.";
    const sections = [{ name: "Midsection", stitch_count: 64, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { result } = run(text, sections);
    assert.deepEqual(result, { placed: [], leftAsPrinted: [] });
});

test("a second set of repeats the total counts on stays as printed", () => {
    // 64 + 4 + 4 x 12 + 2 x 0 = 116: the 0 (and the 1s) can't change.
    const text = "BACK Cast on 44 (48, 52, 60, 64) sts. Row 1 (RS): K2, m1R, k until 2 sts remain, m1L, k2. 2 sts inc’d. Repeat Rows 1-2 another 7 (8, 9, 11, 12) times, then Row 1 another 1 (1, 1, 0, 0) time. 78 (86, 94, 108, 116) sts on needles.";
    const sections = [{ name: "Back", stitch_count: 116, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { context } = run(text, sections);
    assert.ok(sections[0]!.new_stitch_count !== undefined);
    assert.ok(isClaimed(context, at(text, "0) time")));
    assert.ok(isClaimed(context, at(text, "1 (1, 1, 0")));
});

test("a section with many lists is worked out quickly", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const values = (base: number, step: number) => Array.from({ length: 9 }, (_, i) => base + i * step + random(3));
    const starts = Array.from({ length: 8 }, (_, i) => [list(values(40 + i * 7, 4))]);
    const repeats = Array.from({ length: 25 }, (_, i) => [list(values(3 + i, 1))]);
    const began = performance.now();
    findRelation(list(values(200, 9)), starts, repeats);
    // Trying every pair of multipliers took over 7 seconds.
    assert.ok(performance.now() - began < 1500);
});

test("the sections carrying on with a moved total share its shift", () => {
    const text = BACK + " YOKE Work even on all sts.";
    const sections = [{ name: "Back", stitch_count: 118, row_count: 0, shaping_phases: [] }, { name: "Yoke", stitch_count: 118, row_count: 0, shaping_phases: [] }] as WorkingSection[];
    const { context } = run(text, sections);
    // 127 against 128 at the gauge, as far as the yoke goes.
    assert.equal(sections[1]!.new_stitch_count, 127);
    assert.deepEqual(context.totalShifts?.map(({ end, by }) => ({ end, by })), [{ end: text.length, by: -1 }]);
});

function at(text: string, printed: string) {
    return text.indexOf(printed);
}

// Two versions of one piece, each casting on and ending on the same count.
const PLAIN = "PLAIN Cast on 44 (48, 52, 60, 64) sts. Row 1: k2, m1R, k to end. 1 st inc’d. Repeat Row 1 another 7 (8, 9, 11, 12) times. 52 (57, 62, 72, 77) sts. ";
const SHAPED = "SHAPED Cast on 44 (48, 52, 60, 64) sts. Row 1: k2, m1R, k to end. 1 st inc’d. Repeat Row 1 another 2 (2, 3, 4, 4) times. Row 2: k2, m1L, k to end. 1 st inc’d. Repeat Row 2 another 4 (5, 5, 6, 7) times. 52 (57, 62, 72, 77) sts.";

test("another version of a piece works its own repeats out to the same total", () => {
    const sections = ["Plain", "Shaped"].map(name => ({ name, stitch_count: 77, row_count: 0, shaping_phases: [] })) as WorkingSection[];
    const { result } = run(PLAIN + SHAPED, sections, 30);
    const total = sections[0]!.new_stitch_count!;
    assert.equal(sections[1]!.new_stitch_count, total);
    const shaped = result.placed.filter(p => p.offset >= PLAIN.length);
    const [start, first, second] = [64, 4, 7].map(from => shaped.find(p => p.from === from)?.to ?? from);
    // 1 st to start each set of rows, so the new counts add up to the total.
    assert.equal(start! + 1 + first! + 1 + second!, total);
    // Both sets take a share of the change.
    assert.ok(Math.abs((first! - 4) - (second! - 7)) <= 1 && first! > 4 && second! > 7);
});

test("repeats that add and take away can both have to grow by more than the stitches needed", () => {
    const count = (value: number, per: number) => ({ value, per, all: [value] });
    // 2 increases and 10 decreases have to add 3 sts. Fewer decreases alone
    // would leave less than none of them.
    assert.deepEqual(shareRepeats(count(2, 1), count(10, -1), 3), [13, 10]);
});

test("the start can be further back while the sections are on the same count", () => {
    // total = cast-on + 16 + 8 x times in every size.
    const text = "COLLAR Cast on 80 (84, 88, 92, 100) sts. YOKE Place a marker for the back, and knit one round. NECK R1: kfb, knit to end. Repeat these rows 2 (2, 3, 3, 4) more times. 112 (116, 128, 132, 148) total stitches.";
    const sections = (yoke: number) => [{ name: "Collar", stitch_count: 100 }, { name: "Yoke", stitch_count: yoke }, { name: "Neck", stitch_count: 148 }] as WorkingSection[];
    const same = sections(100);
    const { result, at } = run(text, same);
    // 100 sts at 26 for 24 is 108; 108 + 16 + 8 x 5 = 164, nearer 160.3 than 156 is.
    assert.equal(same[2]!.new_stitch_count, 164);
    assert.ok(result.placed.some(p => p.offset === at("4) more") && p.to === 5));
    // Not past a section on another count.
    const other = sections(90);
    run(text, other);
    assert.equal(other[2]!.new_stitch_count, undefined);
});

test("a start in the section before is used even where an earlier one would do too", () => {
    // The collar's first count is 4 from its last in every size, so either fits.
    const text = "COLLAR Cast on 76 (80, 84, 88, 92) sts. Inc 4 sts evenly: 80 (84, 88, 92, 96) sts. RIB Work even in rib on 80 (84, 88, 92, 96) sts. YOKE Row 1 (RS): K2, m1R, k until 2 sts remain, m1L, k2. 2 sts inc’d. Repeat Row 1 another 6 (7, 7, 8, 9) times. 92 (98, 102, 108, 114) sts on needles.";
    const sections = [{ name: "Collar", stitch_count: 96 }, { name: "Rib", stitch_count: 96 }, { name: "Yoke", stitch_count: 114 }].map(s => ({ ...s, row_count: 0, shaping_phases: [] })) as WorkingSection[];
    const { result, at } = run(text, sections);
    assert.ok(!result.leftAsPrinted.includes(at("114)")));
    assert.ok(sections[2]!.new_stitch_count! > 114);
});
