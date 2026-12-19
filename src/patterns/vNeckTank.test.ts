// Tanks with a V neck, knit from the bottom up. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "../pipeline/extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { readBottomUpBody } from "../readers/body.js";
import type { Gauge } from "./placements.js";
import { readVNeckTank, rescaleVNeckTank, tankCounts, type VNeckTank } from "./vNeckTank.js";
import { findYoke } from "./yoke.js";

// Tip Top Tank, with some of the wording that has no numbers left out.
const TEXT = [
    "Sizes: XS (S, SM, M, ML, L, XL, XXL) To Fit Bust: 75 (82, 88, 93, 100, 105, 112, 120) cm",
    "Split Hem Using smaller 60-100cm circular needles, cast on 89 (97, 105, 111, 119, 125, 133, 143) sts. Do not join in the round yet. R1 (RS): [k1, p1] repeat to last st, k1. R2 (WS): [p1, k1] repeat to last st, p1.",
    "Repeat these two rows until ribbing measures 3.50-4cm from cast on edge, or desired length. Break yarn and leave on needle. Cast on a second hem piece as above, and work exactly the same.",
    "Body With larger circular needles and right side facing, work across most recent hem piece as follows: Next (RS): k3, p1, kfb, k to last 4 sts, p1, k3, place marker. (1 st increased) Making sure the right side is facing you, work across the other hem piece as above, which will connect the two hems together.",
    "180 (196, 212, 224, 240, 252, 268, 288) total stitches. Designed by Emily Bolduan © Maker Maker 2022 From here you will now work in the round. Next: [k3, p1, k to 4 sts BM, p1, k3, slip marker] work twice.",
    "Repeat this round until work measures: 20 (22, 23, 24, 25, 26, 27, 29) cm from cast on edge for cropped length, Or 26 (28, 29, 30, 31, 32, 33, 35) cm for longer length. Or until desired length from below your underarm.",
    "Left Front (as worn) Place a central marker (CM) 45 (49, 53, 56, 60, 63, 67, 72) stitches along from beginning of round Setup 1 (RS): Sl1, k2, p1, k2tog, k to last 6 sts before CM, ssk, p1, k2, sl1, turn work. (2 sts decreased) Setup 2 (WS): P3, k1, p to last 4 sts, k1, p3 R1 (RS): Sl1, k2, p1, k2tog, k to last 6 sts, ssk, p1, k2, sl1. (2 sts decreased) R2 (WS): P3, k1, p to last 4 sts, k1, p3 Repeat these two rows 9 (10, 12, 16, 18, 20, 23, 24) more times, until 23 (25, 25, 20, 20, 19, 17, 20) stitches remain.",
    "ALL SIZES EXCEPT XL: Then work following rows, to decrease for v neck side only: R1 (RS): Sl1, k2, p1, k to last 6 sts, ssk, p1, k2, sl1. (1 st decreased) R2 (WS): P3, k1, p to last 4 sts, k1, p3 Repeat these two rows 7 (8, 8, 3, 3, 1, 0, 1) more times, until 15 (16, 16, 16, 16, 17, 17, 18) stitches remain for strap.",
    "RESUME INSTRUCTIONS FOR ALL SIZES Left Strap If you would like to knit your tank top with cute bow tie straps, see our free expansion page on Ravelry and begin them at this point!",
    "Now work following rows without decreasing, until strap measures 20 (20, 21, 22, 23, 24, 26, 27) cm from underarm, or until desired length for your body shape. R1 (RS): Sl1, k2, p1, k to last 4 sts, p1, k2, sl1.",
    "R2 (WS): P3, k1, p to last 4 sts, k1, p3 Right Front (as worn) Slip next 45 (49, 53, 56, 60, 63, 67, 72) stitches from left needle to right needle, and turn work so that the Wrong side is facing you.",
    "Reattach yarn on the following row: Setup 1 (WS): P3, k1, p to last 4 sts, k1, p3 R1 (RS): Sl1, k2, p1, k2tog, k to last 6 sts, ssk, p1, k2, sl1. (2 sts decreased) R2 (WS): P3, k1, p to last 4 sts, k1, p3 Repeat these two rows 10 (11, 13, 17, 19, 21, 24, 25) more times, until 23 (25, 25, 20, 20, 19, 17, 20) stitches remain.",
    "ALL SIZES EXCEPT XL: Then work following rows, to decrease for v neck side only: R1 (RS): Sl1, k2, p1, k2tog k to last 4 sts, p1, k2, sl1. (1 st decreased) R2 (WS): P3, k1, p to last 4 sts, k1, p3 Repeat these two rows 7 (8, 8, 3, 3, 1, 0, 1) more times, until 15 (16, 16, 16, 16, 17, 17, 18) stitches remain for strap.",
    "RESUME INSTRUCTIONS FOR ALL SIZES Right Strap Work as for Left Strap. Let's call this stitch k1^, and continue as follows: Bind off: [K1^, bind off 1 st as usual] repeat to end.",
    "PATTERN - SEAMED Front Body Using smaller needles, cast on 91 (99, 107, 113, 121, 127, 135, 145) sts. R1 (RS): k1, [k1, p1] repeat to last 2 sts, k2. R2 (WS): p1, [p1, k1] repeat to last 2 sts, p2.",
    "Repeat these two rows until ribbing measures 3.50-4cm from cast on edge, or desired length. Change to larger needles.",
    "Next (RS): k4, p1, kfb, k to last 5 sts, p1, k4. (1 st increased) 92 (100, 108, 114, 122, 128, 136, 146) total stitches. R1 (WS): [p4, k1, p to last 5 sts, k1, p4.",
    "R2 (RS): [k4, p1, k to last 5 sts, p1, k4 Repeat these two rows until work measures: 20 (22, 23, 24, 25, 26, 27, 29) cm from cast on edge for cropped length, Or 26 (28, 29, 30, 31, 32, 33, 35) cm for longer length.",
    "Or until desired length from below your underarm Having finished the body section, we will now decrease the two selvedge stitches on the sides that are used for seaming.",
    "Next (WS): p2tog, p2, k1, p to last 5 sts, k1, p2, p2tog. (2 sts decreased) 90 (98, 106, 112, 120, 126, 134, 144) total stitches.",
].join(" ");
const PATTERN = { sts: 24, rows: 34 };
const NAMES = ["XS", "S", "SM", "M", "ML", "L", "XL", "XXL"];
// Quarter, rows decreasing at the armhole and neck, rows at the neck only, strap.
const SIZES: VNeckTank[] = [[45, 11, 8, 15], [49, 12, 9, 16], [53, 14, 9, 16], [56, 18, 4, 16], [60, 20, 4, 16], [63, 22, 2, 17], [67, 25, 0, 17], [72, 26, 2, 18]]
    .map(([quarter, armhole, neck, strap]) => ({ quarter, armhole, neck, strap }) as VNeckTank);
const XL = 7;

function findResult(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 8, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

function findByConstruction(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 8, labels: [], matchedLabel: null } };
    return readBottomUpBody(context, PATTERN, knitter);
}

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const found = findResult(size, knitter, patternText);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes };
}

test("matches the approved stamps for size S at 20x28", () => {
    const { from, to, notes } = find(2, { sts: 20, rows: 28 })!;
    assert.deepEqual(from, [97, 196, 49, 10, 25, 8, 16, 49, 11, 25, 8, 16, 99, 100, 98]);
    assert.deepEqual(to, [81, 164, 41, 8, 21, 7, 13, 41, 9, 21, 7, 13, 83, 84, 82]);
    assert.deepEqual(notes, []);
});

test("the construction reader matches the previous V-neck tank results", () => {
    for (let size = 1; size <= 8; size++) {
        for (const knitter of [{ sts: 20, rows: 28 }, { sts: 12, rows: 16 }]) {
            const previous = findResult(size, knitter)!;
            const current = findByConstruction(size, knitter)!;
            const pairs = (result: typeof previous) => result.placed
                .sort((a, b) => a.offset - b.offset)
                .map(({ from, to }) => [from, to]);
            assert.deepEqual(pairs(current), pairs(previous), `${NAMES[size - 1]} at ${knitter.sts}x${knitter.rows}`);
            assert.deepEqual(current.notes, previous.notes);
        }
    }
});

test("the construction reader accepts common V-neck wording variants", () => {
    const variant = TEXT
        .replace("Place a central marker (CM)", "Mark the center")
        .replace("Slip next", "Move")
        .replaceAll("more times", "times")
        .replace("ALL SIZES EXCEPT XL:", "For all sizes except XL:")
        .replace("cast on 89 (97, 105, 111, 119, 125, 133, 143) sts", "cast on 89 (97, 105, 111, 119, 125, 133, 143) stitches")
        .replace("cast on 91 (99, 107, 113, 121, 127, 135, 145) sts", "cast on 91 (99, 107, 113, 121, 127, 135, 145) stitches");
    const context: MatchContext = { patternText: variant, slots: findSizeListSlots(variant), resolved: { position: 2, totalSizes: 8, labels: [], matchedLabel: null } };
    assert.equal(readVNeckTank(context, PATTERN, { sts: 20, rows: 28 }), null);
    const result = readBottomUpBody(context, PATTERN, { sts: 20, rows: 28 });
    assert.ok(result);
    assert.deepEqual(result.placed.sort((a, b) => a.offset - b.offset).map(({ from, to }) => [from, to]), [
        [97, 81], [196, 164], [49, 41], [10, 8], [25, 21], [8, 7], [16, 13],
        [49, 41], [11, 9], [25, 21], [8, 7], [16, 13], [99, 83], [100, 84], [98, 82],
    ]);
    const misprinted = variant.replace("180 (196, 212", "180 (198, 212");
    const invalidContext: MatchContext = { ...context, patternText: misprinted, slots: findSizeListSlots(misprinted) };
    assert.equal(readBottomUpBody(invalidContext, PATTERN, { sts: 20, rows: 28 }), null);
});

test("matches the approved gauge table", () => {
    // Size, gauge, hem cast-on, total, quarter, "more times" at both edges,
    // stitches remaining, "more times" at the neck only (none for XL), strap,
    // and the seamed version's cast-on, total and total after the selvedges.
    for (const [size, sts, rows, ...expected] of [
        [1, 20, 28, 75, 152, 38, 7, 20, 6, 13, 77, 78, 76],
        [2, 20, 28, 81, 164, 41, 8, 21, 7, 13, 83, 84, 82],
        [3, 20, 28, 87, 176, 44, 10, 20, 6, 13, 89, 90, 88],
        [4, 20, 28, 93, 188, 47, 13, 17, 3, 13, 95, 96, 94],
        [5, 20, 28, 99, 200, 50, 15, 16, 2, 13, 101, 102, 100],
        [6, 20, 28, 105, 212, 53, 16, 17, 2, 14, 107, 108, 106],
        [7, 20, 28, 111, 224, 56, 19, 14, null, 14, 113, 114, 112],
        [8, 20, 28, 119, 240, 60, 20, 16, 0, 15, 121, 122, 120],
        [2, 14, 20, 57, 116, 29, 5, 15, 5, 9, 59, 60, 58],
        [2, 16, 22, 65, 132, 33, 6, 17, 5, 11, 67, 68, 66],
        [2, 18, 25, 73, 148, 37, 7, 19, 6, 12, 75, 76, 74],
        [2, 22, 31, 89, 180, 45, 9, 23, 7, 15, 91, 92, 90],
        [2, 26, 37, 105, 212, 53, 11, 27, 9, 17, 107, 108, 106],
        [2, 28, 40, 113, 228, 57, 12, 29, 9, 19, 115, 116, 114],
        [2, 20, 34, 81, 164, 41, 8, 21, 7, 13, 83, 84, 82],
        [2, 24, 28, 97, 196, 49, 10, 25, 8, 16, 99, 100, 98],
        [1, 12, 16, 45, 92, 23, 4, 11, 1, 9, 47, 48, 46],
    ] as Array<[number, number, number, ...Array<number | null>]>) {
        const old = SIZES[size - 1]!;
        const t = rescaleVNeckTank(old, size === XL, PATTERN, { sts, rows })!;
        const c = tankCounts(t);
        assert.deepEqual([c.castOn, c.total, t.quarter, t.armhole - 2, c.remain, size === XL ? null : t.neck - 1, t.strap, c.seamedCastOn, c.seamedTotal, c.seamedAfter], expected, `${NAMES[size - 1]} at ${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's own gauge", () => {
    for (let size = 1; size <= 8; size++) {
        const { from, to } = find(size, PATTERN)!;
        assert.deepEqual(to, from, NAMES[size - 1]!);
        assert.deepEqual(rescaleVNeckTank(SIZES[size - 1]!, size === XL, PATTERN, PATTERN), SIZES[size - 1]);
    }
});

test("every size knits out evenly and fits at any likely gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        const was = tankCounts(old);
        for (let sts = 8; sts <= 40; sts++) for (let rows = Math.round(sts * 0.9); rows <= Math.round(sts * 1.9); rows++) {
            const at = `${NAMES[i]}, ${sts}x${rows}`;
            const t = rescaleVNeckTank(old, i + 1 === XL, PATTERN, { sts, rows })!;
            const c = tankCounts(t);
            // Each hem piece is ribbed [k1, p1] to the last stitch, k1, and gains one.
            assert.equal(c.castOn % 2, 1, at);
            assert.equal(2 * (c.castOn + 1), c.total, at);
            assert.equal(4 * t.quarter, c.total, at);
            // The seamed version's rib is k1, [k1, p1] to the last 2, k2.
            assert.equal((c.seamedCastOn - 3) % 2, 0, at);
            assert.equal(c.seamedTotal - 2, c.seamedAfter, at);
            assert.equal(c.seamedAfter, c.total / 2, at);
            // Knit a quarter: the setup and the rows after it, then the neck alone.
            let left = t.quarter - 2;
            for (let n = 0; n < t.armhole - 1; n++) left -= 2;
            assert.equal(left, c.remain, at);
            left -= t.neck;
            assert.equal(left, t.strap, at);
            // The right front has no setup decrease, so works one more.
            assert.equal(t.quarter - 2 * (t.armhole - 1 + 1), c.remain, at);
            assert.ok(t.armhole >= 2 && t.strap >= 9, at);
            if (i + 1 === XL) assert.ok(t.neck === 0 && t.strap >= 10, at);
            else assert.ok(t.neck >= 1, at);
            const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
            // Rounding the quarter moves the bust by at most 2 stitches.
            assert.ok(Math.abs(c.total - was.total * sts / PATTERN.sts) <= 2, at);
            const isLikely = sts >= 16 && sts <= 28 && rows >= sts * 1.2 && rows <= sts * 1.6;
            if (isLikely) assert.ok(off(c.total, was.total) < 1.2 && off(t.armhole, old.armhole) < 0.3 && off(t.strap, old.strap) < 0.62 && off(t.armhole + t.neck, old.armhole + old.neck) < 0.6, at);
        }
    }
});

test("the strap keeps room for its edges with very bulky yarn", () => {
    const t = rescaleVNeckTank(SIZES[0]!, false, PATTERN, { sts: 12, rows: 16 })!;
    assert.equal(t.strap, 9);
    assert.equal(rescaleVNeckTank(SIZES[XL - 1]!, true, PATTERN, { sts: 8, rows: 11 })!.strap, 10);
});

test("XL stays without neck-only rows, and the rest keep at least one", () => {
    // At 20x28 XXL's neck-only rows are worked once: "0 more times".
    const xxl = find(8, { sts: 20, rows: 28 })!;
    assert.deepEqual([xxl.from[5], xxl.to[5]], [1, 0]);
    // XL's printed 0 is left alone: those rows aren't for XL.
    const xl = find(XL, { sts: 20, rows: 28 })!;
    assert.equal(xl.from.length, 13);
    assert.ok(!xl.from.includes(0));
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["cast on 89 (97, 105", "cast on 89 (99, 105"], ["180 (196, 212", "180 (198, 212"], ["(CM) 45 (49, 53", "(CM) 45 (50, 53"], ["rows 9 (10, 12", "rows 9 (11, 12"],
        ["rows 10 (11, 13", "rows 10 (12, 13"], ["until 23 (25, 25", "until 23 (27, 25"], ["rows 7 (8, 8, 3, 3, 1, 0, 1) more times, until 15 (16", "rows 7 (9, 8, 3, 3, 1, 0, 1) more times, until 15 (16"],
        ["Slip next 45 (49", "Slip next 45 (51"], ["cast on 91 (99, 107", "cast on 91 (101, 107"], ["92 (100, 108", "92 (102, 108"], ["90 (98, 106", "90 (96, 106"],
        // In another size than the knitter's.
        ["1, 0, 1) more times, until 15", "1, 1, 1) more times, until 15"], ["ALL SIZES EXCEPT XL", "ALL SIZES EXCEPT L"], ["until 15 (16, 16, 16, 16, 17, 17, 18)", "until 15 (16, 16, 16, 16, 17, 16, 18)"],
        // Something new.
        ["Do not join in the round yet.", "Do not join in the round yet. Knit 4 rows."], ["Change to larger needles.", "Change to larger needles. Work 2 rows."],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(2, { sts: 20, rows: 28 }, TEXT.replace(from, to)), null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 20, rows: 0 }, { sts: 0, rows: 28 }, { sts: 2000, rows: 28 }, { sts: 20, rows: 2800 }]) assert.equal(find(2, knitter), null);
});

test("every number worked out is drawn on the page, and nothing else", async () => {
    for (const knitter of [{ sts: 20, rows: 28 }, { sts: 12, rows: 16 }]) for (const [i, size] of NAMES.entries()) {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const page = doc.addPage([3000, 1600]);
        TEXT.split(/(?<=\.) /).forEach((line, n) => page.drawText(line, { x: 40, y: 1550 - 12 * n, size: 6, font }));
        const section = (name: string, source_quote: string, stitch_count: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 });
        const c = tankCounts(SIZES[i]!);
        const parsed = { stitches_per_4in: 24, rows_per_4in: 34, stitch_count: c.castOn, sections: { sections: [section("Split Hem", "Split Hem Using smaller", c.castOn), section("Upper Body", "Left Front (as worn)", SIZES[i]!.quarter)] } };
        const pdf = Buffer.from(await doc.save());
        const { stamps } = await stampPattern(pdf, knitter.sts, knitter.rows, 0, size, parsed);
        const { from, to } = find(i + 1, knitter)!;
        assert.equal(new Set(stamps.map(s => s.numberOffset)).size, stamps.length, size);
        assert.deepEqual(stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]), from.map((n, j) => [n, to[j]]), `${size} at ${knitter.sts}x${knitter.rows}`);
    }
});
