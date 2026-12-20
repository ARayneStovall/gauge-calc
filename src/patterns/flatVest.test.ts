// Vests knit flat from the shoulders. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "../pipeline/extractStampText.js";
import { rescaleFlatVest, vestCounts, type FlatVest } from "./flatVest.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { readFlatPieces } from "../readers/flat.js";
import type { Gauge } from "./placements.js";
import { findYoke } from "./yoke.js";

// See My Vest, with some of the wording that has no numbers left out.
const TEXT = [
    "Sizes: XS (S, M, L, XL, 2XL, 3XL, 4XL, 5XL)",
    "Back Using 4.50mm needles, cast on 58 (60, 62, 64, 66, 66, 68, 68, 72) sts using the long-tail cast on or your preferred method.",
    "Work flat in Stocking Stitch until work measures 23 (23, 21.5, 21, 20, 21.5, 21.5, 22.5, 23) cm from cast on edge.",
    "We will now Increase 1 stitch at each edge to shape the armholes as follows: R1 (RS): K1, m1l, k to last stitch, m1r, k1. (2 stitches increased) R2 (WS): Purl to end. Work R1 and R2 1 (2, 6, 9, 11, 6, 6, 5, 4) more times.",
    "Sizes XL, 2XL, 3XL, 4XL and 5XL only: R3 (RS): K1, m1l, k to last stitch, m1r, k1. (2 stitches increased) R4 (WS): P1, m1rp, p to last stitch, m1lp, p1. (2 stitches increased) Work R3 and R4 - (-, -, -, 0, 5, 6, 9, 10) more times.",
    "62 (66, 76, 84, 94, 104, 110, 120, 126) Back stitches after shaping.",
    "See My Vest Worsted - V1 | Designed by Emily Bolduan © Maker Maker 2024 Left Front (as worn) Using 4.50mm needles, with right side of fabric facing you and starting 13 (14, 14, 14, 15, 13, 14, 13, 14) sts away from the left-most edge, pick up and knit 13 (14, 14, 14, 15, 13, 14, 13, 14) sts along the cast on edge of the Back.",
    "Work flat in Stocking Stitch until work measures 5 (5, 5.5, 5.5, 5.5, 5.5, 6.5, 5.5, 5.5)cm from shoulder edge. We will now shape the Left Front Neck. R1 (RS): K1, m1l, k to end. (1 stitch increased) R2 (WS): Purl to end.",
    "Work R1 and R2 8 (8, 8, 9, 9, 10, 10, 11, 11) more times. 22 (23, 23, 24, 25, 24, 25, 25, 26) stitches for Left Front.",
    "Right Front (as worn) Using your 4.50mm needles and with right side of fabric facing you, pick up and knit 13 (14, 14, 14, 15, 13, 14, 13, 14) sts along the cast on edge of the Back, starting from the right-most stitch.",
    "Work flat in Stocking Stitch until work measures 5 (5, 5.5, 5.5, 5.5, 5.5, 6.5, 5.5, 5.5)cm from shoulder edge. We will now shape the Right Front Neck R1 (RS): Knit to last st, m1r, k1. (1 stitch increased) R2 (WS): Purl to end.",
    "Work R1 and R2 8 (8, 8, 9, 9, 10, 10, 11, 11) more times. 22 (23, 23, 24, 25, 24, 25, 25, 26) stitches for Right Front.",
    "See My Vest Worsted - V1 | Designed by Emily Bolduan © Maker Maker 2024 We will now join both of the fronts together to complete our neckline.",
    "Next (RS): Knit across Right Front stitches, then using backward loop cast on or your preferred method, cast on 14 (14, 16, 16, 16, 18, 18, 18, 20) stitches, now knit across all held Left Front stitches. Next (WS): Purl to end.",
    "58 (60, 62, 64, 66, 66, 68, 68, 72) total Front stitches. Work flat in Stocking Stitch until work measures 23 (23, 21.5, 21, 20, 21.5, 21.5, 22.5, 23)cm from shoulder edge.",
    "We will now increase 1 stitch at each edge to shape the armholes as follows: R1 (RS): K1, m1l, k to last stitch, m1r, k1. (2 stitches increased) R2 (WS): Purl to end. Work R1 and R2 1 (2, 6, 9, 11, 6, 6, 5, 4) more times.",
    "Sizes XL, 2XL, 3XL, 4XL and 5XL only: R3 (RS): K1, m1l, k to last stitch, m1r, k1. (2 stitches increased) R4 (WS): P1, m1rp, p to last stitch, m1lp, p1. (2 stitches increased) Work R3 and R4 - (-, -, -, 0, 5, 6, 9, 10) more times.",
    "62 (66, 76, 84, 94, 104, 110, 120, 126) Front stitches after shaping.",
    "Next (RS): [Knit across the Front stitches, then using backward loop cast on, cast on 6 (10, 10, 10, 10, 10, 12, 12, 14) sts for the left underarm, knit across all Back stitches, cast on 3 (5, 5, 5, 5, 5, 6, 6, 7) sts for the right underarm, place a stitch marker for new beginning of round, then cast on 3 (5, 5, 5, 5, 5, 6, 6, 7) more sts.",
    "Join sts for working in the round and knit to the end. (2 rounds worked) 136 (152, 172, 188, 208, 228, 244, 264, 280) total body stitches.",
    "Work in the round in Stocking Stitch until work measures 16.5 (18.5, 18.5, 17, 16.5, 16.5, 16, 16, 16)cm from underarm cast on, or until 5-6cm less than desired length.",
    "See My Vest Worsted - V1 | Designed by Emily Bolduan © Maker Maker 2024 Hem - Standard Hem Change to smaller needles. R1: [k1, p1] repeat to end. Repeat this row until ribbing measures 5-6cm long, or desired length.",
    "Bind off all stitches using a stretchy bind off. Hem - Split Hem Change to smaller needles.",
    "Setup (RS): ssk, [p1, k1] across next 66 (74, 84, 92, 102, 112, 120, 130, 138) sts, turn. (1 stitch decreased) 67 (75, 85, 93, 103, 113, 121, 131, 139) stitches for the front half of the Split Hem.",
    "You will now work these active stitches flat, leaving the rest on hold on your other needle for later. R1 (WS): [p1, k1] repeat to last stitch, p1. R2 (RS): [k1, p1] repeat to last stitch, k1.",
    "Repeat these two rows until ribbing measures 5-6cm long, or desired length. Bind off, then repeat for the remaining body stitches, starting with the Setup row.",
    "Stitches will be picked up at a rate of 1:1 for horizontal edges along the Back Neck, as well as those cast on at the Front Neck.",
    "And at a rate of 3:4 for the vertical edges of the straight side and shaping sections of the Front Neck. This means you will aim to pick up 3sts, then skip the 4th along those sections.",
    "Using smaller needles, with right side facing you and beginning at the start of the Back Neck, aim to pick up and knit the following: 32 (32, 34, 36, 36, 40, 40, 42, 44) sts along Back Neck Cast on, 9 (9, 11, 11, 11, 11, 12, 11, 11) sts along straight edge of Left Front Neck, 14 (14, 14, 15, 15, 17, 17, 18, 18) sts along Left Neck Shaping, 14 (14, 16, 16, 16, 18, 18, 18, 20) sts along Centre Front Cast On, 14 (14, 14, 15, 15, 17, 17, 18, 18) sts along Right Neck Shaping, 9 (9, 11, 11, 11, 11, 12, 11, 11) sts along straight edge of Right Front Neck.",
    "Place a marker and join for working in the round. You should have approximately 90-92 (90-92, 98-100, 102-104, 102-104, 112-114, 114-116, 116-118, 120-122) sts total. R1: [k1, p1] repeat to end.",
    "Repeat this row until ribbing measures 2 (2, 2.5, 2.5, 2.5, 3, 3, 3.5, 3.5)cm, or desired length. Bind off all stitches using a stretchy bind off.",
    "See My Vest Worsted - V1 | Designed by Emily Bolduan © Maker Maker 2024 Armbands The Armbands will be worked like the Neckband using the same ratio of 1:1 for horizontal edges, and 3:4 for vertical edges.",
    "And remember, these stitch counts are just a guide.",
    `Using smaller needles, with right side facing you and beginning at the start of the Underarm Cast On stitches, aim to pick up and knit the following: 6 (10, 10, 10, 10, 10, 12, 12, 14) sts along the Underarm Cast on, 3 (5, 11, 15, 20, 20, 21, 24, 24) sts along the Armhole Shaping, 44 (44, 41, 39, 38, 41, 41, 42, 44) sts along straight edge of Armhole to the shoulder "seam", 44 (44, 41, 39, 38, 41, 41, 42, 44) sts along straight edge of Armhole, 3 (5, 11, 15, 20, 20, 21, 24, 24) sts along the Armhole Shaping, Place a marker and join for working in the round.`,
    "You should have approximately 98-100 (106-108, 112-114, 116-118, 124-126, 130-132, 134-136, 142-144, 148-150) sts total. R1: [k1, p1] repeat to end.",
    "Repeat this row until ribbing measures 2 (2, 2.5, 2.5, 2.5, 3, 3, 3.5, 3.5)cm, or desired length.",
].join(" ");
const PATTERN = { sts: 18, rows: 25 };
const NAMES = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];
// Shoulder, neck increases, centre cast-on, armhole increases on every second
// row and on every row, underarm, and the four pick-ups.
const SIZES: FlatVest[] = [
    [13, 9, 14, 2, 0, 6, 9, 14, 3, 44], [14, 9, 14, 3, 0, 10, 9, 14, 5, 44], [14, 9, 16, 7, 0, 10, 11, 14, 11, 41], [14, 10, 16, 10, 0, 10, 11, 15, 15, 39], [15, 10, 16, 12, 1, 10, 11, 15, 20, 38],
    [13, 11, 18, 7, 6, 10, 11, 17, 20, 41], [14, 11, 18, 7, 7, 12, 12, 17, 21, 41], [13, 12, 18, 6, 10, 12, 11, 18, 24, 42], [14, 12, 20, 5, 11, 14, 11, 18, 24, 44],
].map(([shoulder, neck, centre, armhole, deep, underarm, neckStraight, neckShaping, armShaping, armStraight]) =>
    ({ shoulder, neck, centre, armhole, deep, underarm, neckStraight, neckShaping, armShaping, armStraight } as FlatVest));

function findResult(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 9, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

function findByConstruction(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 9, labels: [], matchedLabel: null } };
    return readFlatPieces(context, PATTERN, knitter);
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
    assert.deepEqual(from, [60, 2, 66, 14, 14, 8, 23, 14, 8, 23, 14, 60, 2, 66, 10, 5, 5, 152, 74, 75, 32, 9, 14, 14, 14, 9, 90, 92, 10, 5, 44, 44, 5, 106, 108]);
    assert.deepEqual(to, [66, 2, 72, 15, 15, 9, 25, 15, 9, 25, 16, 66, 2, 72, 12, 6, 6, 168, 82, 83, 36, 10, 15, 16, 15, 10, 100, 102, 12, 5, 49, 49, 5, 118, 120]);
    assert.deepEqual(notes, []);
});

test("the construction reader matches the previous flat-vest results", () => {
    for (let size = 1; size <= 9; size++) {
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

test("the construction reader accepts common flat-piece wording variants", () => {
    const variant = TEXT
        .replace("Back Using 4.50mm needles, cast on", "Back section, cast on")
        .replaceAll("Work R1 and R2", "Repeat the paired rows")
        .replaceAll("Work flat in Stocking Stitch until work measures", "Continue flat until the piece measures");
    const context: MatchContext = { patternText: variant, slots: findSizeListSlots(variant), resolved: { position: 2, totalSizes: 9, labels: [], matchedLabel: null } };
    assert.equal(findYoke(context, [], PATTERN, { sts: 20, rows: 28 }), null);
    const result = readFlatPieces(context, PATTERN, { sts: 20, rows: 28 });
    assert.ok(result);
    const previous = findResult(2, { sts: 20, rows: 28 })!;
    assert.deepEqual(
        result.placed.sort((a, b) => a.offset - b.offset).map(({ from, to }) => [from, to]),
        previous.placed.sort((a, b) => a.offset - b.offset).map(({ from, to }) => [from, to]),
    );
});

test("matches the approved gauge table", () => {
    // Size, gauge, cast-on, shoulder, centre cast-on, neck "more times", front,
    // armhole "more times" (R1-R2, R3-R4), after shaping, underarm, body, split
    // hem, then the neckband's back neck, straight edge, shaping and most, and
    // the armband's shaping, straight edge and most.
    for (const [size, sts, rows, ...expected] of [
        [1, 20, 28, 64, 14, 16, 9, 24, 1, null, 68, 8, 152, 74, 75, 36, 10, 15, 102, 3, 49, 112],
        [2, 20, 28, 66, 15, 16, 9, 25, 2, null, 72, 12, 168, 82, 83, 36, 10, 15, 102, 5, 49, 120],
        [3, 20, 28, 68, 15, 18, 9, 25, 7, null, 84, 12, 192, 94, 95, 38, 12, 15, 110, 12, 46, 128],
        [4, 20, 28, 72, 16, 18, 10, 27, 10, null, 94, 10, 208, 102, 103, 40, 12, 16, 114, 16, 43, 128],
        [5, 20, 28, 74, 17, 18, 10, 28, 13, 0, 106, 10, 232, 114, 115, 40, 12, 16, 114, 23, 42, 140],
        [6, 20, 28, 74, 15, 20, 11, 27, 8, 5, 116, 10, 252, 124, 125, 44, 12, 18, 124, 23, 46, 148],
        [7, 20, 28, 76, 16, 20, 11, 28, 8, 6, 122, 14, 272, 134, 135, 44, 13, 18, 126, 24, 46, 154],
        [8, 20, 28, 76, 15, 20, 12, 28, 6, 10, 134, 12, 292, 144, 145, 46, 12, 19, 128, 27, 47, 160],
        [9, 20, 28, 80, 16, 22, 12, 29, 5, 11, 140, 16, 312, 154, 155, 48, 12, 19, 132, 27, 49, 168],
        [2, 14, 20, 46, 11, 10, 6, 18, 1, null, 50, 8, 116, 56, 57, 24, 7, 11, 70, 3, 34, 82],
        [2, 16, 22, 54, 13, 12, 7, 21, 2, null, 60, 8, 136, 66, 67, 28, 8, 13, 82, 5, 39, 96],
        [2, 18, 25, 60, 14, 14, 8, 23, 2, null, 66, 10, 152, 74, 75, 32, 9, 14, 92, 5, 44, 108],
        [2, 22, 30, 74, 17, 18, 10, 28, 3, null, 82, 12, 188, 92, 93, 40, 11, 17, 114, 7, 54, 134],
        [2, 24, 34, 80, 19, 18, 11, 31, 3, null, 88, 14, 204, 100, 101, 42, 12, 18, 120, 7, 59, 146],
        [9, 20, 24, 80, 16, 24, 11, 28, 1, 13, 140, 16, 312, 154, 155, 48, 12, 21, 138, 28, 49, 170],
        [5, 18, 30, 66, 15, 12, 11, 27, 11, 0, 94, 10, 208, 102, 103, 36, 11, 15, 100, 17, 38, 120],
    ] as Array<[number, number, number, ...Array<number | null>]>) {
        const old = SIZES[size - 1]!;
        const v = rescaleFlatVest(old, PATTERN, { sts, rows })!;
        const c = vestCounts(v);
        assert.deepEqual([c.castOn, v.shoulder, v.centre, v.neck - 1, c.front, v.armhole - 1, old.deep ? v.deep - 1 : null, c.after, v.underarm, c.body, c.hemSetup, c.hemHalf,
            c.backNeck, v.neckStraight, v.neckShaping, c.neckband, v.armShaping, v.armStraight, c.armband], expected, `${NAMES[size - 1]} at ${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's own gauge", () => {
    for (let size = 1; size <= 9; size++) {
        const { from, to } = find(size, PATTERN)!;
        assert.deepEqual(to, from, NAMES[size - 1]!);
        assert.deepEqual(rescaleFlatVest(SIZES[size - 1]!, PATTERN, PATTERN), SIZES[size - 1]);
    }
});

test("every size knits out evenly and fits at any likely gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        const was = vestCounts(old);
        for (let sts = 8; sts <= 40; sts++) for (let rows = Math.round(sts * 0.9); rows <= Math.round(sts * 1.9); rows++) {
            const at = `${NAMES[i]}, ${sts}x${rows}`;
            const v = rescaleFlatVest(old, PATTERN, { sts, rows })!;
            const c = vestCounts(v);
            // Knit it: the back, then each front from its cast-on edge.
            let back = 2 * v.shoulder + c.backNeck;
            assert.equal(back, c.castOn, at);
            back += 2 * v.armhole + 4 * v.deep;
            assert.equal(back, c.after, at);
            const front = v.shoulder + v.neck;
            assert.equal(front, c.front, at);
            assert.equal(2 * front + v.centre, c.castOn, at);
            assert.equal(2 * c.after + 2 * v.underarm, c.body, at);
            // The split hem: an ssk and an odd number in rib.
            assert.equal(1 + 1 + c.hemSetup, c.body / 2, at);
            assert.equal(c.hemHalf % 2, 1, at);
            assert.equal(v.underarm % 2, 0, at);
            assert.equal(c.neckband, c.backNeck + 2 * (v.neckStraight + v.neckShaping) + v.centre, at);
            assert.equal(c.armband, v.underarm + 2 * (v.armShaping + v.armStraight), at);
            // Every row worked at least once, and every pick-up picks something up.
            assert.ok([v.shoulder, v.neck, v.armhole, v.neckStraight, v.neckShaping, v.armShaping, v.armStraight].every(n => n >= 1) && v.centre >= 2, at);
            assert.equal(v.deep > 0, old.deep > 0, at);
            const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
            assert.ok(off(c.body, was.body) < 2.3, at);
            const isLikely = sts >= 16 && sts <= 28 && rows >= sts * 1.2 && rows <= sts * 1.5;
            if (isLikely) assert.ok(off(c.body, was.body) < 1.3 && off(v.underarm, old.underarm) < 1 && off(c.backNeck, was.backNeck) < 1.2 && off(c.castOn, was.castOn) < 1.2, at);
        }
    }
});

test("an armhole shaped on every row keeps its width and depth", () => {
    for (const [i, old] of SIZES.entries()) {
        if (!old.deep) continue;
        for (const [sts, rows] of [[16, 22], [20, 28], [22, 30], [24, 34]] as const) {
            const v = rescaleFlatVest(old, PATTERN, { sts, rows })!;
            const at = `${NAMES[i]}, ${sts}x${rows}`;
            assert.equal(v.armhole + 2 * v.deep, Math.round((old.armhole + 2 * old.deep) * sts / PATTERN.sts), at);
            assert.equal(v.armhole + v.deep, Math.round((old.armhole + old.deep) * rows / PATTERN.rows), at);
        }
    }
    // Far tighter rows can't fit the width in the depth: the width wins, and
    // R3 and R4 are still worked once.
    const v = rescaleFlatVest(SIZES[4]!, PATTERN, { sts: 18, rows: 30 })!;
    assert.deepEqual([v.armhole, v.deep], [12, 1]);
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["cast on 58 (60, 62", "cast on 58 (62, 62"], ["R2 1 (2, 6", "R2 1 (3, 6"], ["62 (66, 76, 84, 94, 104, 110, 120, 126) Back", "62 (68, 76, 84, 94, 104, 110, 120, 126) Back"],
        ["starting 13 (14, 14", "starting 13 (15, 14"], ["R2 8 (8, 8", "R2 8 (9, 8"], ["22 (23, 23, 24, 25, 24, 25, 25, 26) stitches for Right", "22 (24, 23, 24, 25, 24, 25, 25, 26) stitches for Right"],
        ["cast on 14 (14, 16", "cast on 14 (16, 16"], ["cast on 3 (5, 5", "cast on 3 (6, 5"], ["136 (152, 172", "136 (156, 172"], ["next 66 (74, 84", "next 66 (76, 84"],
        ["32 (32, 34", "32 (34, 34"], ["90-92 (90-92, 98-100", "90-92 (92-94, 98-100"], ["106-108, 112-114", "106-110, 112-114"],
        // In another size than the knitter's.
        ["R4 - (-, -, -, 0, 5", "R4 - (-, -, -, 1, 5"], ["R4 - (-, -, -, 0, 5", "R4 - (-, -, 0, 0, 5"], ["Sizes XL, 2XL, 3XL, 4XL and 5XL only", "Sizes 2XL, 3XL, 4XL and 5XL only"],
        ["98-100 (106-108", "96-98 (106-108"], ["9 (9, 11, 11, 11, 11, 12, 11, 11) sts along straight edge of Right", "9 (9, 11, 11, 11, 11, 12, 11, 10) sts along straight edge of Right"],
        // Something new.
        ["Bind off all stitches using a stretchy bind off. Hem", "Work 4 more rows. Bind off all stitches using a stretchy bind off. Hem"],
        ["Next (WS): Purl to end. 58", "Next (WS): Purl to end. Work 2 rows. 58"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(2, { sts: 20, rows: 28 }, TEXT.replace(from, to)), null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 20, rows: 0 }, { sts: 0, rows: 28 }, { sts: 2000, rows: 28 }, { sts: 20, rows: 2800 }]) assert.equal(find(2, knitter), null);
});

test("every number worked out is drawn on the page, and nothing else", async () => {
    // At 12x16, XS works R1 and R2 "0 more times"; XL keeps R3 and R4's 0.
    for (const knitter of [{ sts: 20, rows: 28 }, { sts: 12, rows: 16 }]) for (const [i, size] of NAMES.entries()) {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const page = doc.addPage([3000, 1600]);
        TEXT.split(/(?<=\.) /).forEach((line, n) => page.drawText(line, { x: 40, y: 1550 - 12 * n, size: 6, font }));
        const section = (name: string, source_quote: string, stitch_count: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 });
        const c = vestCounts(SIZES[i]!);
        const parsed = { stitches_per_4in: 18, rows_per_4in: 25, stitch_count: c.castOn, sections: { sections: [section("Back", "Back Using 4.50mm", c.castOn), section("Body", "Join sts for working", c.body)] } };
        const pdf = Buffer.from(await doc.save());
        const { stamps } = await stampPattern(pdf, knitter.sts, knitter.rows, 0, size, parsed);
        const { from, to } = find(i + 1, knitter)!;
        assert.equal(new Set(stamps.map(s => s.numberOffset)).size, stamps.length, size);
        assert.deepEqual(stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]), from.map((n, j) => [n, to[j]]), `${size} at ${knitter.sts}x${knitter.rows}`);
    }
});
