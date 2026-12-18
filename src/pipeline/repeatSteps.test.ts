// A count, the repeats that change it and their total, kept adding up. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { findRepeatSteps, fixRepeatSteps } from "./repeatSteps.js";
import { stampPattern } from "./extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";

// The knitter's size is the fifth. One section, the whole text.
function read(text: string) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 5, totalSizes: 5 } as any };
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    return { context, steps: findRepeatSteps(context, ranges), at: (printed: string) => text.indexOf(printed) };
}

// Rosie's yoke: 8 stitches a repeat.
const YOKE = "YOKE A total of 296 (304, 312, 320, 328) sts. Round 1: *knit to 1 st before marker, m1L, k1, m1R*, repeat 4 times. Round 2: Knit. Work round 1-2 a total of 7 (7, 8, 8, 9) times = 352 (360, 376, 384, 400) sts.";
const pattern = { sts: 24, rows: 32 }, knitter = { sts: 30, rows: 32 };

test("a step is a count, repeats and a total that add up the same way in every size", () => {
    const { steps, at } = read(YOKE);
    assert.equal(steps.length, 1);
    const [step] = steps;
    assert.deepEqual([step!.start.own, step!.repeats!.own, step!.total.own, step!.perRepeat, step!.k], [at("328)"), at("9)"), at("400)"), 8, 0]);
});

test("not a step: repeats of short rows, plain rows, or a total off by more than two repeats", () => {
    assert.equal(read(YOKE.replace("m1L, k1, m1R*, repeat 4 times", "m1L, k1, turn, make ds")).steps.length, 0);
    assert.equal(read(YOKE.replace("*knit to 1 st before marker, m1L, k1, m1R*, repeat 4 times", "knit")).steps.length, 0);
    // 296 + 3 x 8 + 8 x 7 is 376, a step; 296 + 30 + 8 x 7 isn't.
    assert.equal(read(YOKE.replace("352 (360, 376, 384, 400)", "382 (390, 406, 414, 430)")).steps.length, 0);
});

test("with the start and total stamped, the repeats are what takes one to the other", () => {
    const { context, steps, at } = read(YOKE);
    // 410 + 8 x 11 is 498; 500 can't be reached, so the total moves to it.
    const fixes = fixRepeatSteps(context, steps, new Map([[at("328)"), 410], [at("400)"), 500]]), new Map(), pattern, knitter);
    assert.deepEqual([...fixes], [[at("9)"), 11], [at("400)"), 498]]);
    // Not to a total its parts can't add up to: the next nearest.
    const odd = fixRepeatSteps(context, steps, new Map([[at("328)"), 410], [at("400)"), 500]]), new Map(), pattern, knitter, new Set(), (_, total) => total !== 498);
    assert.deepEqual([...odd], [[at("9)"), 12], [at("400)"), 506]]);
    // Already adding up: nothing to do.
    assert.equal(fixRepeatSteps(context, steps, new Map([[at("328)"), 410], [at("9)"), 11], [at("400)"), 498]]), new Map(), pattern, knitter).size, 0);
});

test("with the repeats and total stamped, the start is worked back from them", () => {
    // Ozetta's fronts: "45 sts ... Repeat Rows 1-4, 7 more times ... 53 sts", one more stitch than repeats.
    const text = "FRONT 37 (41, 43, 48, 45) sts. Row 1 (RS): K3, M1L, K across. Row 2: P across. Repeat Rows 1-4, 6 (6, 6, 7, 7) more times, for a total of 28 (28, 28, 32, 32) rows. 44 (48, 50, 56, 53) sts.";
    const { context, steps, at } = read(text);
    const fixes = fixRepeatSteps(context, steps, new Map([[at("7) more"), 8], [at("53)"), 59]]), new Map(), pattern, knitter);
    assert.deepEqual([...fixes], [[at("45)"), 50]]);
});

test("with only the start stamped, the repeats take the total near its gauge's count", () => {
    const { context, steps, at } = read(YOKE);
    // 400 at 30 for 24 is 500: 410 + 8 x 11 = 498 is the nearest.
    assert.deepEqual([...fixRepeatSteps(context, steps, new Map([[at("328)"), 410]]), new Map(), pattern, knitter)], [[at("9)"), 11], [at("400)"), 498]]);
    // With nothing stamped, it adds up as printed.
    assert.equal(fixRepeatSteps(context, steps, new Map(), new Map(), pattern, knitter).size, 0);
});

test("a part of a part list isn't moved: only repeats that make it exactly", () => {
    const { context, steps, at } = read(YOKE);
    const stamped = new Map([[at("328)"), 410], [at("400)"), 500]]);
    assert.equal(fixRepeatSteps(context, steps, stamped, new Map(), pattern, knitter, new Set([at("400)")])).size, 0);
    // 410 + 8 x 11 = 498 exactly.
    assert.deepEqual([...fixRepeatSteps(context, steps, new Map([[at("328)"), 410], [at("400)"), 498]]), new Map(), pattern, knitter, new Set([at("400)")]))], [[at("9)"), 11]]);
});

test("a total a fixed number more than the one before it follows it", () => {
    // Kumulus: 8 increases and 4 cast-on stitches after the 396.
    const text = "YOKE There are now 372 (372, 392, 392, 396) sts on the needle. Row 1: *knit to marker, M1R, k1, M1L*, cast on 4 new sts. There are now a total of 384 (384, 404, 404, 408) sts on the needles.";
    const { context, steps, at } = read(text);
    assert.deepEqual(steps.map(s => [s.repeats, s.k]), [[null, 12]]);
    assert.deepEqual([...fixRepeatSteps(context, steps, new Map([[at("396)"), 432]]), new Map(), pattern, knitter)], [[at("408)"), 444]]);
    // Not without shaping or a cast-on between: they may be different pieces.
    assert.equal(read(text.replace("*knit to marker, M1R, k1, M1L*, cast on 4 new sts", "knit")).steps.length, 0);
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
