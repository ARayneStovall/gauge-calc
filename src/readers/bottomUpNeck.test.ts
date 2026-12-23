// Tanks with a V neck, knit from the bottom up, read by the bottom-up body reader. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "../pipeline/extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "../patterns/placements.js";
import { findYoke } from "../patterns/yoke.js";
import { readBottomUpBody } from "./body.js";

// A tank pattern with some of the wording that has no numbers left out.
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
const XL = 7;
const CAST_ON = [89, 97, 105, 111, 119, 125, 133, 143];
const QUARTER = [45, 49, 53, 56, 60, 63, 67, 72];

function contextFor(size: number, patternText = TEXT): MatchContext {
    return { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 8, labels: [], matchedLabel: null } };
}

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const found = readBottomUpBody(contextFor(size, patternText), PATTERN, knitter);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes };
}

// The numbers in page order: hem cast-on, total, quarter, then the left front
// (rows at both edges, stitches remaining, rows at the neck only, strap), the
// right front the same, then the seamed version's cast-on, total and total after.
// XL has no neck-only rows, so two numbers are missing.
function shape(to: number[], xl: boolean) {
    const at = (i: number) => to[i]!;
    const front = xl ? { armMore: at(3), remain: at(4), neckMore: null, strap: at(5) } : { armMore: at(3), remain: at(4), neckMore: at(5), strap: at(6) };
    const rest = to.slice(xl ? 6 : 7);
    return { castOn: at(0), total: at(1), quarter: at(2), ...front, rightQuarter: rest[0]!, rightArmMore: rest[1]!, seamedCastOn: rest.at(-3)!, seamedTotal: rest.at(-2)!, seamedAfter: rest.at(-1)! };
}

test("matches the approved stamps for size S at 20x28", () => {
    const { from, to, notes } = find(2, { sts: 20, rows: 28 })!;
    assert.deepEqual(from, [97, 196, 49, 10, 25, 8, 16, 49, 11, 25, 8, 16, 99, 100, 98]);
    assert.deepEqual(to, [81, 164, 41, 8, 21, 7, 13, 41, 9, 21, 7, 13, 83, 84, 82]);
    assert.deepEqual(notes, []);
});

test("accepts common V-neck wording variants", () => {
    const variant = TEXT
        .replace("Place a central marker (CM)", "Mark the center")
        .replace("Slip next", "Move")
        .replaceAll("more times", "times")
        .replace("ALL SIZES EXCEPT XL:", "For all sizes except XL:")
        .replace("cast on 89 (97, 105, 111, 119, 125, 133, 143) sts", "cast on 89 (97, 105, 111, 119, 125, 133, 143) stitches")
        .replace("cast on 91 (99, 107, 113, 121, 127, 135, 145) sts", "cast on 91 (99, 107, 113, 121, 127, 135, 145) stitches");
    const result = readBottomUpBody(contextFor(2, variant), PATTERN, { sts: 20, rows: 28 });
    assert.ok(result);
    assert.deepEqual(result.placed.sort((a, b) => a.offset - b.offset).map(({ from, to }) => [from, to]), [
        [97, 81], [196, 164], [49, 41], [10, 8], [25, 21], [8, 7], [16, 13],
        [49, 41], [11, 9], [25, 21], [8, 7], [16, 13], [99, 83], [100, 84], [98, 82],
    ]);
    const misprinted = variant.replace("180 (196, 212", "180 (198, 212");
    assert.equal(readBottomUpBody(contextFor(2, misprinted), PATTERN, { sts: 20, rows: 28 }), null);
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
        const [castOn, total, quarter, armMore, remain, neckMore, strap, seamedCastOn, seamedTotal, seamedAfter] = expected;
        const { to } = find(size, { sts, rows })!;
        const xl = size === XL;
        const full = [castOn, total, quarter, armMore, remain, ...(xl ? [] : [neckMore]), strap, quarter, armMore! + 1, remain, ...(xl ? [] : [neckMore]), strap, seamedCastOn, seamedTotal, seamedAfter];
        assert.deepEqual(to, full, `${NAMES[size - 1]} at ${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's own gauge", () => {
    for (let size = 1; size <= 8; size++) {
        const { from, to } = find(size, PATTERN)!;
        assert.deepEqual(to, from, NAMES[size - 1]!);
    }
});

test("every size knits out evenly and fits at any likely gauge", () => {
    for (let size = 1; size <= 8; size++) {
        const xl = size === XL;
        const was = shape(find(size, PATTERN)!.to, xl);
        for (let sts = 8; sts <= 40; sts++) {
            for (let rows = Math.round(sts * 0.9); rows <= Math.round(sts * 1.9); rows++) {
                const at = `${NAMES[size - 1]}, ${sts}x${rows}`;
                const found = find(size, { sts, rows });
                assert.ok(found, at);
                const t = shape(found.to, xl);
                // Each hem piece is ribbed [k1, p1] to the last stitch, k1, and gains one.
                assert.equal(t.castOn % 2, 1, at);
                assert.equal(2 * (t.castOn + 1), t.total, at);
                assert.equal(4 * t.quarter, t.total, at);
                assert.equal(t.rightQuarter, t.quarter, at);
                // The seamed version's rib is k1, [k1, p1] to the last 2, k2.
                assert.equal((t.seamedCastOn - 3) % 2, 0, at);
                assert.equal(t.seamedTotal - 2, t.seamedAfter, at);
                assert.equal(t.seamedAfter, t.total / 2, at);
                // Knit a quarter: the setup and the rows after it, then the neck alone.
                const armhole = t.armMore + 2;
                let left = t.quarter - 2 - 2 * (armhole - 1);
                assert.equal(left, t.remain, at);
                if (t.neckMore !== null) left -= t.neckMore + 1;
                assert.equal(left, t.strap, at);
                // The right front has no setup decrease, so works one more.
                assert.equal(t.rightArmMore, t.armMore + 1, at);
                assert.equal(t.quarter - 2 * (t.rightArmMore + 1), t.remain, at);
                assert.ok(armhole >= 2 && t.strap >= 9, at);
                if (xl) assert.ok(t.strap >= 10, at);
                else assert.ok(t.neckMore !== null && t.neckMore >= 0, at);
                // Rounding the quarter moves the bust by at most 2 stitches.
                assert.ok(Math.abs(t.total - was.total * sts / PATTERN.sts) <= 2, at);
                // At likely gauges the bust, armhole, strap and shaping depth stay near their size in inches.
                const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
                const neck = (x: typeof t) => x.neckMore === null ? 0 : x.neckMore + 1;
                const wasArmhole = was.armMore + 2;
                const isLikely = sts >= 16 && sts <= 28 && rows >= sts * 1.2 && rows <= sts * 1.6;
                if (isLikely) assert.ok(off(t.total, was.total) < 1.2 && off(armhole, wasArmhole) < 0.3 && off(t.strap, was.strap) < 0.62 && off(armhole + neck(t), wasArmhole + neck(was)) < 0.6, at);
            }
        }
    }
});

test("findYoke reads a tank the same way when the text isn't routed as bottom-up", () => {
    for (let size = 1; size <= 8; size++) {
        for (const knitter of [{ sts: 20, rows: 28 }, { sts: 12, rows: 16 }]) {
            const pairs = (result: ReturnType<typeof findYoke>) => result!.placed.sort((a, b) => a.offset - b.offset).map(({ from, to }) => [from, to]);
            const viaFindYoke = findYoke(contextFor(size), [], PATTERN, knitter);
            assert.ok(viaFindYoke, `${NAMES[size - 1]} at ${knitter.sts}x${knitter.rows}`);
            assert.deepEqual(pairs(viaFindYoke), pairs(readBottomUpBody(contextFor(size), PATTERN, knitter)), `${NAMES[size - 1]} at ${knitter.sts}x${knitter.rows}`);
        }
    }
});

test("the strap keeps room for its edges with very bulky yarn", () => {
    assert.equal(shape(find(1, { sts: 12, rows: 16 })!.to, false).strap, 9);
    assert.equal(shape(find(XL, { sts: 8, rows: 11 })!.to, true).strap, 10);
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
        ["1, 0, 1) more times, until 15", "1, 1, 1) more times, until 15"], ["until 15 (16, 16, 16, 16, 17, 17, 18)", "until 15 (16, 16, 16, 16, 17, 16, 18)"],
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
        const parsed = { stitches_per_4in: 24, rows_per_4in: 34, stitch_count: CAST_ON[i]!, sections: { sections: [section("Split Hem", "Split Hem Using smaller", CAST_ON[i]!), section("Upper Body", "Left Front (as worn)", QUARTER[i]!)] } };
        const pdf = Buffer.from(await doc.save());
        const { stamps } = await stampPattern(pdf, knitter.sts, knitter.rows, 0, size, parsed);
        const { from, to } = find(i + 1, knitter)!;
        assert.equal(new Set(stamps.map(s => s.numberOffset)).size, stamps.length, size);
        assert.deepEqual(stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]), from.map((n, j) => [n, to[j]]), `${size} at ${knitter.sts}x${knitter.rows}`);
    }
});
