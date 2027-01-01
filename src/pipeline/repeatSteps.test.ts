// A count, the repeats that change it and their total, kept adding up. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { findRepeatSteps, findSaidRows, findSaidTotals, settleSaidRows, settleSaidTotals } from "./repeatSteps.js";
import { buildMatchContext } from "./parse.js";
import { settleLinks, type StepsLink } from "../rules/links.js";
import { stampPattern } from "./extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { canSplitTo, type Run } from "../rules/partCounts.js";

// The knitter's size is the fifth. One section, the whole text.
function read(text: string) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 5, totalSizes: 5 } as any };
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    return { context, steps: findRepeatSteps(context, ranges), at: (printed: string) => text.indexOf(printed) };
}

// A sample pattern's yoke: 8 stitches a repeat.
const YOKE = "YOKE A total of 296 (304, 312, 320, 328) sts. Round 1: *knit to 1 st before marker, m1L, k1, m1R*, repeat 4 times. Round 2: Knit. Work round 1-2 a total of 7 (7, 8, 8, 9) times = 352 (360, 376, 384, 400) sts.";
// 30 sts against the pattern's 24.
const settle = (steps: StepsLink[], stamped: Map<number, number>, locked?: Set<number>, canReach?: (offset: number, total: number) => boolean) =>
    settleLinks(steps, { stamped, fixes: new Map(), ratio: 30 / 24, ...locked && { locked }, ...canReach && { canReach } });

test("a step is a count, repeats and a total that add up the same way in every size", () => {
    const { steps, at } = read(YOKE);
    assert.equal(steps.length, 1);
    const [step] = steps;
    assert.deepEqual([step!.start.offset, step!.times!.offset, step!.end.offset, step!.perTime, step!.fixed], [at("328)"), at("9)"), at("400)"), 8, 0]);
});

test("not a step: repeats of short rows, plain rows, or a total off by more than two repeats", () => {
    assert.equal(read(YOKE.replace("m1L, k1, m1R*, repeat 4 times", "m1L, k1, turn, make ds")).steps.length, 0);
    assert.equal(read(YOKE.replace("*knit to 1 st before marker, m1L, k1, m1R*, repeat 4 times", "knit")).steps.length, 0);
    // 296 + 3 x 8 + 8 x 7 is 376, a step; 296 + 30 + 8 x 7 isn't.
    assert.equal(read(YOKE.replace("352 (360, 376, 384, 400)", "382 (390, 406, 414, 430)")).steps.length, 0);
});

test("with the start and total stamped, the repeats are what takes one to the other", () => {
    const { steps, at } = read(YOKE);
    // 410 + 8 x 11 is 498; 500 can't be reached, so the total moves to it.
    const fixes = settle(steps, new Map([[at("328)"), 410], [at("400)"), 500]]));
    assert.deepEqual([...fixes], [[at("9)"), 11], [at("400)"), 498]]);
    // Not to a total its parts can't add up to: the next nearest.
    const odd = settle(steps, new Map([[at("328)"), 410], [at("400)"), 500]]), new Set(), (_, total) => total !== 498);
    assert.deepEqual([...odd], [[at("9)"), 12], [at("400)"), 506]]);
    // Already adding up: nothing to do.
    assert.equal(settle(steps, new Map([[at("328)"), 410], [at("9)"), 11], [at("400)"), 498]])).size, 0);
});

test("with the repeats and total stamped, the start is worked back from them", () => {
    // A sample pattern's fronts: "45 sts ... Repeat Rows 1-4, 7 more times ... 53 sts", one more stitch than repeats.
    const text = "FRONT 37 (41, 43, 48, 45) sts. Row 1 (RS): K3, M1L, K across. Row 2: P across. Repeat Rows 1-4, 6 (6, 6, 7, 7) more times, for a total of 28 (28, 28, 32, 32) rows. 44 (48, 50, 56, 53) sts.";
    const { steps, at } = read(text);
    const fixes = settle(steps, new Map([[at("7) more"), 8], [at("53)"), 59]]));
    assert.deepEqual([...fixes], [[at("45)"), 50]]);
});

test("with only the start stamped, the repeats take the total near its gauge's count", () => {
    const { steps, at } = read(YOKE);
    // 400 at 30 for 24 is 500: 410 + 8 x 11 = 498 is the nearest.
    assert.deepEqual([...settle(steps, new Map([[at("328)"), 410]]))], [[at("9)"), 11], [at("400)"), 498]]);
    // With nothing stamped, it adds up as printed.
    assert.equal(settle(steps, new Map()).size, 0);
});

test("a part of a part list isn't moved: only repeats that make it exactly", () => {
    const { steps, at } = read(YOKE);
    const stamped = new Map([[at("328)"), 410], [at("400)"), 500]]);
    assert.equal(settle(steps, stamped, new Set([at("400)")])).size, 0);
    // 410 + 8 x 11 = 498 exactly.
    assert.deepEqual([...settle(steps, new Map([[at("328)"), 410], [at("400)"), 498]]), new Set([at("400)")]))], [[at("9)"), 11]]);
});

test("a total a fixed number more than the one before it follows it", () => {
    // A sample pattern: 8 increases and 4 cast-on stitches after the 396.
    const text = "YOKE There are now 372 (372, 392, 392, 396) sts on the needle. Row 1: *knit to marker, M1R, k1, M1L*, cast on 4 new sts. There are now a total of 384 (384, 404, 404, 408) sts on the needles.";
    const { steps, at } = read(text);
    assert.deepEqual(steps.map(s => [s.times, s.fixed]), [[null, 12]]);
    assert.deepEqual([...settle(steps, new Map([[at("396)"), 432]]))], [[at("408)"), 444]]);
    // Not without shaping or a cast-on between: they may be different pieces.
    assert.equal(read(text.replace("*knit to marker, M1R, k1, M1L*, cast on 4 new sts", "knit")).steps.length, 0);
});

test("a total after '=' is a total too", () => {
    const text = "YOKE There are now 372 (372, 392, 392, 396) sts on the needle. Row 1: *knit to marker, M1R, k1, M1L*, cast on 4 new sts = 384 (384, 404, 404, 408) sts.";
    assert.deepEqual(read(text).steps.map(s => [s.times, s.fixed]), [[null, 12]]);
});

test("a fixed step holds in as many sizes as a relation needs, counting only the sizes with both counts", () => {
    // 4 sizes in the total, but the count before has only 2: chance.
    const text = "YOKE There are now 372 (-, -, -, 396) sts on the needle. Row 1: *knit to marker, M1R, k1, M1L*, cast on 4 new sts. There are now a total of 384 (384, 404, 404, 408) sts on the needles.";
    assert.equal(read(text).steps.length, 0);
});

test("a start isn't worked back to a count its part list can't be split to", () => {
    const text = "FRONT 37 (41, 43, 48, 45) sts. Row 1 (RS): K3, M1L, K across. Row 2: P across. Repeat Rows 1-4, 6 (6, 6, 7, 7) more times, for a total of 28 (28, 28, 32, 32) rows. 44 (48, 50, 56, 53) sts.";
    const { steps, at } = read(text);
    const stamped = new Map([[at("7) more"), 8], [at("53)"), 59]]);
    assert.equal(settle(steps, stamped, new Set(), (offset, total) => !(offset === at("45)") && total === 50)).size, 0);
});

test("a start that's another step's total isn't worked back: that step has settled it", () => {
    // 372 + 12 = 384, 384 + 12 = 396: the 384 ends one and starts the other.
    const text = "YOKE There are now 372 (372, 392, 392, 396) sts. Row 1: *knit to marker, M1R, k1, M1L*, cast on 4 new sts. There are now a total of 384 (384, 404, 404, 408) sts. Row 2: *knit to marker, M1R, k1, M1L*, cast on 4 new sts. There are now a total of 396 (396, 416, 416, 420) sts.";
    const { steps, at } = read(text);
    assert.equal(steps.length, 2);
    // Only the last total stamped: the 408 isn't moved to 444 - 12.
    assert.equal(settle(steps, new Map([[at("420)"), 444]])).size, 0);
});

test("whether a part list can be split to a total, with a part a later section was given held", () => {
    const part = (offset: number, value: number, parts: string[], weight: number, fixed = false) => ({ offset, value, parts, weight, fixed, betweenParts: false, from: offset, to: offset + 3, listStart: offset, listEnd: offset + 3 });
    // 2 x 125 + 73 + 4 x 1 = 327.
    const run: Run = { numbers: [part(0, 125, ["body"], 2), part(10, 73, ["sleeve"], 1), part(20, 1, ["raglan"], 4, true)], sum: 327, start: 0, end: 23, total: undefined, section: undefined, atShapingStart: false, given: new Map() };
    assert.ok(canSplitTo(run, 498));
    // The sleeve held at 91: 498 - 91 - 4 = 403 is no even split of the body.
    run.given.set("sleeve", 91);
    assert.ok(!canSplitTo(run, 498));
    // 2 x 156 + 91 + 4 = 407, the body where it would be anyway.
    assert.ok(canSplitTo(run, 407));
});

// A yoke whose shaping the parse got wrong, so the part list's total and the
// count before it are rescaled on their own: stamped again so they add up,
// with the parts split for the new total.
test("a part list's total moves to where the repeats take it, and its parts with it", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const lines = [
        "Sizes: XS (S, M, L, XL)",
        "Yoke",
        "A total of 296 (304, 312, 320, 328) sts.",
        "Round 1: *knit to 1 st before marker, m1L, k1, m1R*, repeat 4 times. Round 2: Knit.",
        "Work round 1-2 a total of 7 (7, 8, 8, 9) times = 352 (360, 376, 384, 400) sts.",
        "The stitch distribution is now: 113 (115, 119, 121, 125) sts for the back/front,",
        "61 (63, 67, 69, 73) sts for each sleeve and 1 raglan-st between all parts.",
        ...Array(10).fill("Weave in the ends and block to the finished measurements."),
    ];
    lines.forEach((line, i) => page.drawText(line, { x: 30, y: 750 - 20 * i, size: 10, font }));
    // The shaping's end is the yoke's last count, which isn't printed here.
    const parsed = { stitches_per_4in: 24, rows_per_4in: 32, stitch_count: 0, sizes: ["XS", "S", "M", "L", "XL"], sections: { sections: [
        { name: "Yoke", source_quote: "Yoke A total of", stitch_count: 328, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, shaping_phases: [{ start_stitch_count: 328, stitches_per_event: 8, event_count: 9, interval_rows: 2 }] },
    ] } };
    const { stamps } = await stampPattern(Buffer.from(await doc.save()), 30, 32, 0, "XL", parsed as any);
    const drawn = stamps.map(s => `${s.originalNumber}>${s.rescaledNumber}`);
    // 410 + 8 x 11 = 498 = 156 x 2 + 91 x 2 + 4.
    for (const stamp of ["328>410", "9>11", "400>498", "125>156", "73>91"]) assert.ok(drawn.includes(stamp), `${stamp} in ${drawn}`);
});

// The list in a section of its own, which counts the parts' total: that
// count is the total the step moved to, wherever the section prints it.
test("a section a part list's total is the count of has the count the total moved to", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const lines = [
        "Sizes: XS (S, M, L, XL)",
        "Yoke",
        "A total of 296 (304, 312, 320, 328) sts.",
        "Round 1: *knit to 1 st before marker, m1L, k1, m1R*, repeat 4 times. Round 2: Knit.",
        "Work round 1-2 a total of 7 (7, 8, 8, 9) times = 352 (360, 376, 384, 400) sts.",
        "Divide",
        "The stitch distribution is now: 113 (115, 119, 121, 125) sts for the back/front,",
        "61 (63, 67, 69, 73) sts for each sleeve and 1 raglan-st between all parts.",
        "Knit 2 rounds even on all 352 (360, 376, 384, 400) sts.",
        ...Array(10).fill("Weave in the ends and block to the finished measurements."),
    ];
    lines.forEach((line, i) => page.drawText(line, { x: 30, y: 750 - 20 * i, size: 10, font }));
    const parsed = { stitches_per_4in: 24, rows_per_4in: 32, stitch_count: 0, sizes: ["XS", "S", "M", "L", "XL"], sections: { sections: [
        { name: "Yoke", source_quote: "Yoke A total of", stitch_count: 328, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, shaping_phases: [{ start_stitch_count: 328, stitches_per_event: 8, event_count: 9, interval_rows: 2 }] },
        { name: "Divide", source_quote: "Divide The stitch distribution", stitch_count: 400, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, shaping_phases: [] },
    ] } };
    const { stamps } = await stampPattern(Buffer.from(await doc.save()), 30, 32, 0, "XL", parsed as any);
    const drawn = stamps.map(s => `${s.originalNumber}>${s.rescaledNumber}`);
    // Both 400s are 498, not the 500 the gauge alone gives.
    assert.equal(drawn.filter(d => d === "400>498").length, 2, `${drawn}`);
    assert.ok(!drawn.includes("400>500"), `${drawn}`);
});

test("a total a fixed number more than the last, opening with a bracket or set aside on hold", () => {
    const before = "Pick up (22) 25 (30) 34 (35) sts. Increase (5) 5 (6) 6 (6) times = (27) 30 (36) 40 (41) sts. Cast on 2 sts. ";
    for (const after of ["= (29) 32 (38) 42 (43) sts.", "Place the (29) 32 (38) 42 (43) sts on hold."]) {
        const { steps, at } = read(before + after);
        const fixed = steps.filter(step => !step.times);
        assert.deepEqual(fixed.map(step => [step.start.offset, step.end.offset, step.fixed]), [[at("41)"), at("43)"), 2]]);
    }
});

// The shape of a front neck: the count is bound off from one that names its
// part. Made-up wording and numbers.
// One front's decreases, printed once for each front.
const FRONT = "Row 1: k5, ssk, knit to end. Repeat Rows 1-2 another 4 (5, 5, 6, 6) times = 41 (43, 45, 48, 50) sts rem. ";
const FRONTS = "Left front: 45 (48, 50, 54, 56) sts. LEFT FRONT " + FRONT + "Work straight. ".repeat(120) + "RIGHT FRONT " + FRONT;

// The count is where the body is divided, before either front's section.
function fronts(text: string) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 5, totalSizes: 5 } as any };
    const left = text.indexOf("LEFT FRONT"), right = text.indexOf("RIGHT FRONT");
    const ranges = new Map([[0, { start: 0, end: left }], [1, { start: left, end: right }], [2, { start: right, end: text.length }]]);
    return findRepeatSteps(context, ranges).map(step => [step.start.offset, step.times!.offset, step.end.offset]);
}

test("a passage printed again is a step from the same count, however far back", () => {
    const start = FRONTS.indexOf("56)");
    assert.deepEqual(fronts(FRONTS), [
        [start, FRONTS.indexOf("6) times"), FRONTS.indexOf("50) sts rem")],
        [start, FRONTS.lastIndexOf("6) times"), FRONTS.lastIndexOf("50) sts rem")],
    ]);
});

test("not from that far back with a different total, or with no first passage", () => {
    const at = FRONTS.lastIndexOf("41 (43, 45, 48, 50)");
    const other = FRONTS.slice(0, at) + "40 (42, 44, 47, 49)" + FRONTS.slice(at + "41 (43, 45, 48, 50)".length);
    assert.equal(fronts(other).length, 1);
    assert.equal(fronts(FRONTS.replace(FRONT, "Knit. ")).length, 0);
});

const NECK = "Next row: work 37 (41, 43, 48, 46) Collar Flap sts, then cast off the middle 9 sts. Decrease at the neck edge until you have 3 sts bound off, 34 (38, 40, 45, 43) sts remaining.";

test("what's left after a stated change is that much fewer than the count it came from", () => {
    const { steps, at } = read(NECK);
    assert.equal(steps.length, 1);
    assert.deepEqual([steps[0]!.start.offset, steps[0]!.end.offset, steps[0]!.fixed], [at("46) Collar"), at("43) sts"), -3]);
    // 40 - 3, where 43 rounded on its own came to 38.
    assert.deepEqual([...settle(steps, new Map([[at("46) Collar"), 40], [at("43) sts"), 38]]))], [[at("43) sts"), 37]]);
    assert.equal(read(NECK.replace("3 sts bound off,", "3 sts dec\u2019d,")).steps.length, 1);
    // Never worked back: the start stays as printed when only what's left is
    // stamped, and so does what's left.
    assert.equal(settle(steps, new Map([[at("43) sts"), 38]])).size, 0);
});

test("not one: no count that many more in every size, or repeats in between", () => {
    assert.equal(read(NECK.replace("34 (38, 40, 45, 43)", "34 (38, 40, 44, 43)")).steps.length, 0);
    assert.equal(read(NECK.replace("3 sts bound off,", "4 sts bound off,")).steps.length, 0);
    for (const words of ["3 times", "1 more time", "1 (1, 1, 2, 2) more time(s)"])
        assert.equal(read(NECK.replace("neck edge", `neck edge, ${words},`)).steps.length, 0, words);
});

test("a stated total of decreases follows its repeat counts", () => {
    // Made-up wording and numbers.
    const context = buildMatchContext("Sizes: 1 (2, 3, 4). Lessen every 6th row 9 (10, 12, 13) more times, and then every 2nd row 4 (6, 6, 8) more times - 26 (32, 36, 42) sts decreased. Sizes differ by 5 (7, 9, 12) sts increased.", "3");
    const totals = findSaidTotals(context, new Map());
    assert.deepEqual(totals.map(t => [t.value, t.perTime, t.fixed, t.times.length]), [[36, 2, 0, 2]]);
    const [first, second] = totals[0]!.times as [number, number];
    // 10 and 5 repeats of 2 sts; with one of them not stamped, left alone.
    assert.equal(settleSaidTotals(totals, new Map([[first, 10], [second, 5]]), new Map()).get(totals[0]!.offset), 30);
    assert.equal(settleSaidTotals(totals, new Map([[first, 10]]), new Map()).size, 0);
    // Not a repeat count from the section before the total's.
    const before = "Sizes: 1 (2, 3, 4). Arm. Lessen 4 (5, 6, 7) more times. ";
    const text = before + "Body. Lessen a few more times - 8 (10, 12, 14) sts decreased.";
    const ranges = new Map([[0, { start: 0, end: before.length }], [1, { start: before.length, end: text.length }]]);
    assert.deepEqual(findSaidTotals(buildMatchContext(text, "3"), ranges), []);
    // Nor one an earlier total has counted.
    const twice = buildMatchContext("Sizes: 1 (2, 3, 4). Lessen 6 (7, 8, 9) more times - 12 (14, 16, 18) sts decreased. Now widen 4 times - 12 (14, 16, 18) sts increased.", "3");
    assert.deepEqual(findSaidTotals(twice, new Map()).map(t => t.offset), [twice.patternText.indexOf("16, 18) sts decreased")]);
});

test("rows said after a repeat count change with it or not at all", () => {
    // Made-up wording and numbers.
    const context = buildMatchContext("Sizes: 1 (2, 3, 4). Work Rounds 1-2 a total of 9 (10, 12, 13) times. This is 18 (20, 24, 26) rounds. Then 5 (6, 7, 8) times, so you have worked 12 (14, 16, 18) rows. Knit 4 (5, 6, 7) times. Work 8 (10, 12, 14) rounds.", "3");
    const rows = findSaidRows(context);
    assert.deepEqual(rows.map(r => [r.value, r.perTime, r.fixed, r.times.value]), [[24, 2, 0, 12], [16, 2, 2, 7]]);
    const [{ offset, times }] = rows as [typeof rows[number]];
    const settle = (stamped: Array<[number, number]>) => settleSaidRows(rows.slice(0, 1), new Map(stamped), new Map(), new Set());
    assert.equal(settle([[times.offset, 13], [offset, 29]]).fixes.get(offset), 26);
    // The count wasn't changed, so the rows aren't either.
    assert.deepEqual([...settle([[offset, 29]]).held], [offset]);
    assert.equal(settle([]).held.size + settle([]).fixes.size, 0);
});

test("rows said after more rows or repeats worked in between are left alone", () => {
    // Made-up wording and numbers.
    const found = (between: string) => findSaidRows(buildMatchContext(`Sizes: 1 (2, 3, 4). Work these 2 rounds 6 (7, 8, 9) times${between} This is 14 (16, 18, 20) rounds.`, "3")).length;
    for (const between of [". Work 2 more rounds.", ", then once more.", ". Work one more round."]) assert.equal(found(between), 0, between);
    for (const between of [".", ", ending after Round 2.", " (a 2-round repeat)."]) assert.equal(found(between), 1, between);
});

test("row totals follow the repeats, and a running one adds to the one before", () => {
    // Made-up wording and numbers.
    const text = "Sizes: 1 (2, 3, 4). Work Rows 1-4 a total of 7 (8, 9, 11) times, for a total of 14 (16, 18, 22) rows with yoke increases. "
        + "Work the round 1 (2, 4, 5) times. A total of 16 (19, 23, 28) rows/rounds of yoke increases are done. "
        + "Work the round 3 (5, 6, 8) times. A total of 19 (24, 29, 36) rows/rounds of yoke increases are done.";
    const context = buildMatchContext(text, "3");
    const totals = findSaidTotals(context, new Map());
    assert.deepEqual(totals.map(t => [t.value, t.perTime, t.fixed, t.after !== undefined]), [[18, 2, 0, false], [23, 1, 1, true], [29, 1, 0, true]]);
    // 11, 6 and 8 repeats: 22, then 22 + 6 + 1, then 8 more.
    const stamped = new Map(totals.map((t, i) => [t.times[0]!, [11, 6, 8][i]!]));
    assert.deepEqual(totals.map(t => settleSaidTotals(totals, stamped, new Map()).get(t.offset)), [22, 29, 37]);
    // With the first repeats not stamped, neither it nor what adds to it.
    stamped.delete(totals[0]!.times[0]!);
    assert.equal(settleSaidTotals(totals, stamped, new Map()).size, 0);
    // Even where something else put a number on the first total.
    stamped.set(totals[0]!.offset, 20);
    assert.equal(settleSaidTotals(totals, stamped, new Map()).size, 0);
});

test("a row total of something else isn't added to the one before", () => {
    // Made-up wording and numbers. The second fits both as 4 rows a repeat
    // and as the first total plus 2 rows a repeat.
    const text = "Sizes: 1 (2, 3, 4). Work a few rows, for a total of 10 (12, 14, 16) rows with yoke increases. "
        + "Work the round 5 (6, 7, 8) times. A total of 20 (24, 28, 32) rows with yoke decreases are done.";
    const totals = findSaidTotals(buildMatchContext(text, "3"), new Map());
    assert.deepEqual(totals.map(t => [t.value, t.perTime, t.fixed, t.after]), [[28, 4, 0, undefined]]);
});
