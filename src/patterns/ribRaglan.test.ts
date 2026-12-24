// Raglans in k2, p2 rib from neck to hem. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { rescaleRibRaglan, ribRaglanCounts, type RibRaglan } from "./ribRaglan.js";
import { findYoke } from "./yoke.js";

// A rib raglan, shortened.
const THREES = "3 (3) 3 (3) 4 (4) 4 (4) times", FIVES = "5 (5) 5 (5) 6 (6) 6 (6) times", HELD = "70 (70) 78 (78) 90 (90) 98 (98)", PANEL = "78 (78) 86 (86) 98 (98) 106 (106)", UNDERARM = "6 (14) 14 (22) 22 (30) 30 (38)";
const TEXT =
    "GAUGE 21 sts x 26 r = 10 x 10 cm / 4 x 4 inches in Rib stitch PATTERN COLLAR The collar is worked in rounds using 4 mm / US 6 needles in rib stitch pattern (k2, p2). CO 80 (80) 80 (80) 96 (96) 96 (96) sts. Video CO: https://youtu.be/7X4pY87fZaE " +
    "Round 1: PM, [k2, p2] to marker, SM. Continue in rib stitch pattern until 20 rounds have been completed, counting from the CO round. YOKE Work raglan shaping with M1R and M1L in every odd round. Video M1R: https://youtu.be/5SHX7VQFrtM " +
    `Round 1 (increase round): M1R, PM to mark the beginning of the round, SM, k2, PM, M1L, p2, [k2, p2] ${THREES}, M1R, PM, k2, PM, M1L, p2, [k2, p2] ${FIVES}, M1R, PM, k2, PM, M1L, p2, [k2, p2] ${THREES}, M1R, PM, k2, PM, M1L, p2, [k2, p2] ${FIVES}, k1. 8 sts increased. ` +
    `Round 2: SM, k2, SM, k1, p2, [k2, p2] ${THREES}, k1, SM, k2, SM, k1, p2, [k2, p2] ${FIVES}, k1, SM, k2, SM, k1, p2, [k2, p2] ${THREES}, k1, SM, k2, SM, k1, p2, [k2, p2] ${FIVES}, k1. ` +
    `Round 3 (increase round): M1R, SM, k2, SM, M1L, k1, p2, [k2, p2] ${THREES}, k1, M1R, SM, k2, SM, M1L, k1, p2, [k2, p2] ${FIVES}, k1, M1R, SM, k2, SM, M1L, k1, p2, [k2, p2] ${THREES}, k1, M1R, SM, k2, SM, M1L, k1, p2, [k2, p2] ${FIVES}, k2. 8 sts increased. ` +
    `Round 4: SM, k2, SM, [k2, p2] ${THREES}, k2, SM, k2, SM, [k2, p2] ${FIVES}, k2, SM, k2, SM, [k2, p2] ${THREES}, k2, SM, k2, SM, [k2, p2] ${FIVES}, k2, p1. ` +
    `Round 5 (increase round): M1R, SM, k2, SM, M1L, [k2, p2] ${THREES}, k2, M1R, SM, k2, SM, M1L, [k2, p2] ${FIVES}, k2, M1R, SM, k2, SM, M1L, [k2, p2] ${THREES}, k2, M1R, SM, k2, SM, M1L, [k2, p2] 6 (6) 6 (6) 7 (7) 7 (7) times. 8 sts increased. ` +
    "Continue in rib stitch pattern until 56 (56) 64 (64) 72 (72) 80 (80) rounds have been completed from Round 1. Increase with M1R and M1L in every odd round, adding 8 stitches in total per increase round. " +
    `The stitch distribution: ${PANEL} sts on the front panel, 2 raglan sts, ${HELD} sts on the left sleeve, 2 raglan sts, ${PANEL} sts on the back panel, 2 raglan sts, and ${HELD} sts on the right sleeve, 2 raglan sts. Example Pattern - Top | No. 1000-000-0000 | © Example Co 2026 |  example-pattern-sku:1000-000-0000 ` +
    `BODY Round 1: Continue in established rib stitch pattern (k2, p2). Place ${HELD} sleeve sts on scrap yarn on both sides. Add the raglan sts to the body. CO ${UNDERARM} sts under each sleeve. ` +
    "The stitch distribution: 176 (192) 208 (224) 248 (264) 280 (296) sts. Work in rib stitch pattern straight until 66 (70) 74 (78) 82 (86) 90 (94) rounds have been completed, counting from Round 1. Cast off: Cut the yarn, leaving a tail 4 times longer than the body width. " +
    `SLEEVES The sleeve is worked in rounds using 4 mm / US 6 needles in rib stitch pattern (k2, p2). Place ${HELD} sleeve sts from the holder back onto the needle and pick up the same ${UNDERARM} sts that were CO under the sleeve. Please note that the sleeve will begin and end with p2. ` +
    "The stitch distribution: 76 (84) 92 (100) 112 (120) 128 (136) sts on the sleeve. Sizes 1 (2) 3 (4) – (-) – (-) only Rounds 1–4: Continue in established rib stitch pattern, SM. Sizes - (-) - (-) 5 (6) – (-) only Rounds 1–3: Continue in established rib stitch pattern, SM. " +
    "Sizes - (-) - (-) - (-) 7 (8) only Rounds 1–2: Continue in established rib stitch pattern, SM. Next round (decrease round): K2togR, work in established rib stitch pattern to last 2 sts, k2togL, SM. 2 sts decreased. " +
    "Continue in rib stitch pattern (k2, p2) until 90 (110) 130 (120) 136 (144) 120 (126) rounds have been completed, counting from the first sleeve round. Work the decreases with k2togL and k2togR in every 5th (5th) 5th (5th) 4th (4th) 3rd (3rd) round, as described in Next round. " +
    "The stitch distribution: 40 (40) 40 (40) 44 (48) 48 (52) sts on the sleeve. Continue in rib stitch pattern (k2, p2) straight, without decreases, until 126 (130) 134 (138) 142 (146) 150 (154) rounds have been completed, counting from the first sleeve round. Cast off: Cut the yarn, leaving a tail 4 times longer than the sleeve width.";
const PATTERN = { sts: 21, rows: 26 };
const SIZES: RibRaglan[] = [
    [3, 28, 6, 40, 5, 66, 126], [3, 28, 14, 40, 5, 70, 130], [3, 32, 14, 40, 5, 74, 134], [3, 32, 22, 40, 4, 78, 138],
    [4, 36, 22, 44, 4, 82, 142], [4, 36, 30, 48, 4, 86, 146], [4, 40, 30, 48, 3, 90, 150], [4, 40, 38, 52, 3, 94, 154],
].map(([sleeveRepeats, increases, underarm, cuff, every, bodyRounds, sleeveRounds]) => ({
    sleeveRepeats: sleeveRepeats!, frontRepeats: sleeveRepeats! + 2, increases: increases!, underarm: underarm!, cuff: cuff!, every: every!, slower: 0, collarRounds: 20, bodyRounds: bodyRounds!, sleeveRounds: sleeveRounds!,
}));

function findResult(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 8, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const found = findResult(size, knitter, patternText);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to) };
}

test("matches the approved stamps for size 3 at 24x32", () => {
    assert.deepEqual(find(3, { sts: 24, rows: 32 })!.to, [
        88, 25, 3, 6, 3, 6, 3, 6, 3, 6, 3, 6, 3, 6, 4, 7, 4, 7, 4, 7, 4, 7, 80, 106, 94, 106, 94, 94, 10, 240, 91, 94, 10, 104,
        // Four plain rounds before the first decrease stay.
        4, 150, 5, 44, 165,
    ]);
});

test("matches the approved gauge table", () => {
    // Cast on, repeats, yoke rounds, front, sleeve on hold, underarm, body,
    // sleeve, every, last decrease, cuff, sleeve rounds.
    for (const [sts, rows, ...expected] of [
        [21, 26, 80, 3, 5, 64, 86, 78, 14, 208, 92, 5, 130, 40, 134],
        [16, 20, 64, 2, 4, 48, 66, 58, 10, 160, 68, 5, 90, 32, 103],
        [18, 24, 72, 3, 4, 56, 74, 70, 10, 176, 80, 5, 110, 36, 124],
        [20, 28, 80, 3, 5, 64, 86, 78, 10, 200, 88, 6, 144, 40, 144],
        [22, 28, 80, 3, 5, 72, 94, 86, 10, 216, 96, 5, 140, 40, 144],
        [22, 30, 80, 3, 5, 72, 94, 86, 10, 216, 96, 5, 140, 40, 155],
        [24, 32, 88, 3, 6, 80, 106, 94, 10, 240, 104, 5, 150, 44, 165],
        [26, 34, 96, 4, 6, 80, 106, 98, 18, 256, 116, 5, 170, 48, 175],
        [28, 36, 104, 4, 7, 88, 118, 106, 18, 280, 124, 5, 180, 52, 186],
    ] as Array<[number, number, ...number[]]>) {
        const r = rescaleRibRaglan(SIZES[2]!, PATTERN, { sts, rows })!;
        const c = ribRaglanCounts(r);
        assert.equal(r.slower, 0);
        assert.deepEqual([c.castOn, r.sleeveRepeats, r.frontRepeats, c.yokeRounds, c.front, c.held, r.underarm, c.body, c.sleeve, r.every, c.decreaseRounds, r.cuff, r.sleeveRounds], expected, `${sts}x${rows}`);
    }
});

test("at the pattern's gauge only its own mistakes are put right", () => {
    for (let size = 1; size <= 8; size++) {
        const { from, to } = find(size, PATTERN)!;
        assert.equal(to.length, 39);
        // Rounds 4 and 5, but not the last repeat, which is printed right.
        const expected = from.map((n, i) => (i >= 14 && i <= 20 ? n + 1 : n));
        // Size 4 decreases every 4th round, so three plain rounds come first.
        if (size === 4) [expected[34], expected[36]] = [3, 4];
        assert.deepEqual(to, expected, `size ${size}`);
    }
});

test("the rounds that are written out use every stitch", () => {
    for (const knitter of [PATTERN, { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, { sts: 28, rows: 36 }]) {
        for (let size = 1; size <= 8; size++) {
            const { to } = find(size, knitter)!;
            const [castOn] = to;
            const repeats = Array.from({ length: 5 }, (_, round) => to.slice(2 + 4 * round, 6 + 4 * round));
            const stitches = (round: number, besides: number) => repeats[round - 1]!.reduce((sum, n) => sum + 4 * n + besides, 0) + 8;
            // "p2, [k2, p2]", "k1, p2, [k2, p2], k1" and "[k2, p2], k2".
            assert.equal(stitches(1, 2), castOn);
            assert.equal(stitches(2, 4), castOn! + 8);
            assert.equal(stitches(4, 2), castOn! + 16);
            assert.deepEqual(repeats[4], repeats[3]);
        }
    }
});

// The stitches of a section after some increase rounds: "p2, [k2, p2]" to start
// with, and then the rib carried on outwards from both edges.
function ribAfter(repeats: number, increases: number): string {
    const start = "pp" + "kkpp".repeat(repeats);
    return Array.from({ length: start.length + 2 * increases }, (_, i) => ((i - increases) % 4 + 4) % 4 < 2 ? "p" : "k").join("");
}

test("every size adds up, keeps its rib and fits at any likely gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        for (let sts = 16; sts <= 30; sts++) {
            for (let rows = Math.round(sts * 1.15); rows <= Math.round(sts * 1.45); rows++) {
                const at = `size ${i + 1}, ${sts}x${rows}`;
                const r = rescaleRibRaglan(old, PATTERN, { sts, rows })!;
                assert.ok(r, at);
                const c = ribRaglanCounts(r), was = ribRaglanCounts(old);
                assert.equal(c.castOn + 8 * r.increases, 2 * (c.front + c.held) + 8, at);
                // All the way around the body and a sleeve it's k2, p2 without a
                // break: front, underarm, back and underarm, with k2 between.
                const front = ribAfter(r.frontRepeats, r.increases), sleeve = ribAfter(r.sleeveRepeats, r.increases);
                assert.deepEqual([front.length, sleeve.length], [c.front, c.held], at);
                const under = "pp" + "kkpp".repeat((r.underarm - 2) / 4);
                assert.equal(["", front, under, front, under].join("kk").slice(0, c.body), "kkpp".repeat(c.body / 4), at);
                assert.equal(sleeve + "kk" + "ppkk".repeat((r.underarm - 2) / 4), "ppkk".repeat(c.sleeve / 4), at);
                for (const round of [c.castOn, c.body, c.sleeve, r.cuff]) assert.equal(round % 4, 0, at);
                assert.equal(c.sleeve - 2 * c.decreases, r.cuff, at);
                assert.ok(c.decreaseRounds <= r.sleeveRounds && r.every >= 2 && r.slower < c.decreases, at);
                // The sleeve is done narrowing about where the pattern's is.
                assert.ok(Math.abs(c.decreaseRounds / rows - was.decreaseRounds / 26) * 4 < 2.2, at);
                const off = (count: number, printed: number) => Math.abs(count / sts - printed / 21) * 4;
                assert.ok(off(c.body, was.body) < 2.5 && off(c.castOn, was.castOn) < 2 && off(c.sleeve, was.sleeve) < 1 && off(r.cuff, old.cuff) < 0.6 && off(r.underarm, old.underarm) < 1.5, at);
                assert.ok(Math.abs(c.yokeRounds / rows - was.yokeRounds / 26) * 4 < 1.7, at);
                assert.ok(Math.abs(r.sleeveRounds / rows - old.sleeveRounds / 26) * 4 < 0.2, at);
            }
        }
    }
});

test("a sleeve that would narrow too early works the last decreases further apart", () => {
    const r = rescaleRibRaglan(SIZES[2]!, PATTERN, { sts: 21, rows: 25 })!;
    assert.deepEqual([r.every, r.slower, ribRaglanCounts(r).decreases, ribRaglanCounts(r).decreaseRounds], [4, 21, 26, 125]);
    const found = findResult(3, { sts: 21, rows: 25 })!;
    const every = TEXT.indexOf("5th (5th) 4th") ;
    assert.deepEqual(found.notes, [{ offset: every, text: "work the last 21 decreases every 5th round", needed: true }]);
    assert.ok(found.placed.some(p => p.offset === every && p.to === 4));
    // With no room for the note they're all the same distance apart.
    const context = { patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: { position: 3, totalSizes: 8, labels: [], matchedLabel: null }, keepAllRows: true };
    const even = findYoke(context, [], PATTERN, { sts: 21, rows: 25 })!;
    assert.deepEqual(even.notes, []);
    assert.ok(even.placed.some(p => p.from === 130 && p.to === 104));
    for (const knitter of [PATTERN, { sts: 24, rows: 32 }, { sts: 16, rows: 20 }]) assert.deepEqual(findResult(3, knitter)!.notes, []);
});

test("a corrected copy of the pattern gives the same sweater", () => {
    const four = TEXT.indexOf("Round 4:"), end = TEXT.indexOf("6 (6) 6 (6) 7 (7) 7 (7) times");
    const fixed = (TEXT.slice(0, four) + TEXT.slice(four, end).replaceAll(THREES, "4 (4) 4 (4) 5 (5) 5 (5) times").replaceAll(FIVES, "6 (6) 6 (6) 7 (7) 7 (7) times") + TEXT.slice(end));
    assert.deepEqual(find(3, { sts: 24, rows: 32 }, fixed)!.to, find(3, { sts: 24, rows: 32 })!.to);
    assert.deepEqual(find(3, PATTERN, fixed)!.to, find(3, PATTERN, fixed)!.from);
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["CO 80 (80) 80", "CO 80 (80) 84"], ["176 (192) 208", "176 (192) 212"], ["(84) 92", "(84) 94"], ["56 (56) 64", "56 (56) 66"], ["56 (56) 64", "56 (56) 68"], ["every 5th (5th) 5th", "every 5th (5th) 8th"],
        ["90 (110) 130", "90 (110) 131"], ["Rounds 1–4", "Rounds 1–6"], ["Sizes 1 (2) 3 (4)", "Sizes 1 (2) - (4)"], ["Round 2: SM", "Round 2: Knit 12, SM"], ["2 sts decreased", "6 sts decreased"],
        // In another size than the knitter's.
        ["280 (296) sts", "280 (298) sts"],
        ["Cast off: Cut the yarn, leaving a tail 4 times longer than the body", "Work 10 rounds. Cut the yarn, leaving a tail 4 times longer than the body"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(3, { sts: 24, rows: 32 }, TEXT.replace(from, to)), null, to);
    }
});

test("a gauge that's missing, mistyped or can't be fitted is left to the general rules", () => {
    for (const knitter of [{ sts: 24, rows: 0 }, { sts: 0, rows: 32 }, { sts: 24, rows: 3200 }, { sts: 240, rows: 32 }, { sts: 34, rows: 16 }, { sts: 12, rows: 60 }]) assert.equal(find(3, knitter), null, `${knitter.sts}x${knitter.rows}`);
});

test("the general rules leave the sweater alone, and a second piece keeps its own counts", () => {
    const text = TEXT + " COWL CO 80 (80) 80 (80) 96 (96) 96 (96) sts. Work 20 rounds.";
    const found = findResult(3, { sts: 24, rows: 32 }, text)!;
    const cowl = text.indexOf("COWL");
    assert.ok(found.placed.every(p => p.offset < cowl));
    const [{ start, end }] = found.settled as [{ start: number; end: number }];
    assert.ok(text.slice(start).startsWith("80 (80) 80"));
    assert.ok(text.slice(0, end).endsWith("150 (154"));
    assert.deepEqual(found.countsWithin, { start, end });
});
