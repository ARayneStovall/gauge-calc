// Toe-up socks with a short-row heel and a heel flap over the gusset, like
// Utsubo. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { classifyConstruction } from "./construction.js";
import { readGeneralToeUpSock, readSock, readToeUpSock, rescaleToeUpSock, toeUpSockCounts, type ToeUpSock } from "./sock.js";
import type { Gauge } from "../types.js";

// Utsubo, from the toe to the leg's edging.
const TEXT = [
    "METHOD Using the Turkish method, make 8 (10, 10, 12, 14, 14, 16) wraps to CO 16 (20, 20, 24, 28, 28, 32) sts, and knit across the first round. If you’re working with flexible DPNs, magic",
    "loop or 2 circulars, ensure your stitches are arranged as follows: 8 (10, 10, 12, 14, 14, 16) sts each on two sides, divided at the center of the round. If you’re working with traditional",
    "DPNs, ensure your stitches are arranged across three needles as follows: The first 8 (10, 10, 12, 14, 14, 16) sts on the first needle, and 4 (5, 5, 6, 7, 7, 8) sts each on the other two.",
    "Place a safety pin or marker in the fabric of the toe near the start of the first needle, to indicate the start of the round, and a second in the fabric at the start of the second half, to",
    "indicate the center of the round. Round 1, increase: K1, m1L, knit to 1 st before center of round, m1R, k1; k1, m1L, knit to 1 st before end of round, m1R, k1. 4 sts increased. Round 2:",
    "Knit. Repeat Rounds 1 & 2, 6 (6, 7, 7, 7, 8, 8) more times, until you have 44 (48, 52, 56, 60, 64, 68) sts total on your needles. Knit all rounds until sock measures approximately 4.5 (5,",
    "5.25, 5.5, 6, 6.25, 8.5) inches/ 11.5 (12.5, 13.5, 14, 15, 16, 21.5) cm long from the tip of the toe OR 2.75 (3, 3.25, 3.5, 3.5, 4, 4.25) inches/ 7 (7.5, 8.5, 9, 9, 10, 11) cm shorter than",
    "actual foot length measured from back of heel to tip of toe. Shape Gusset To make this step easier, ensure your stitches are arranged so that the first half of the round is on one needle.",
    "These stitches will become the heel. Gusset round 1: M1L, place marker, knit to end of the heel sts, place marker, m1R; knit to end of round. 2 gusset sts increased. You will have half the",
    "stitches between the two markers, and 1 st each for the gusset outside these markers. As you work the next rounds, keep the increases on the same needle as the heel stitches. Round 2: Knit",
    "around. Round 3: M1L, k across gusset and heel sts (to the marker for the center of the round), m1R; knit to end of round. 2 gusset sts increased. Round 4: Knit around. Repeat Rounds 3 & 4,",
    "5 (5, 6, 6, 7, 8, 8) more times. 36 (38, 42, 44, 48, 52, 54) sts on the heel side of the sock; 58 (62, 68, 72, 78, 84, 88) sts total. Heel Turn This is worked back and forth in rows, in",
    "garter stitch, on the stitches between the heel markers. Row 1 (RS): Knit to first marker, slip marker, knit to second marker (do not slip it), turn. Row 2 (WS): Make DS, knit to marker,",
    "turn. Working only on the heel stitches, continue: Row 3 (RS): Make DS, knit to previous DS (1 st before marker), turn. Row 4 (WS): Make DS, knit to previous DS (1 st before marker), turn.",
    "Row 5: Make DS, knit to previous DS (2 sts before marker), turn. Row 6: Make DS, knit to previous DS (2 sts before marker), turn. Row 7: Make DS, knit to previous DS (3 sts before marker),",
    "turn. Row 8: Make DS, knit to previous DS (3 sts before marker), turn. Transcribed and graded by Kate Atherley. www.kateatherley.com Continue as set, working 1 less stitch each row, until",
    "you have completed 13 (15, 15, 17, 17, 19, 21) rows, ending with a RS row. You will have 6 (7, 7, 8, 8, 9, 10) DSes on each side. Heel flap transition row 1 (WS): Make DS, k to previous DS,",
    "then purl all the 6 (7, 7, 8, 8, 9, 10) DS to the marker (working into both legs of each DS), turn. Heel flap transition row 2 (RS): Slip 1 knitwise, k across to marker (working into both",
    "legs of each DS), remove marker, turn. Heel flap transition row 3 (WS): Slip 1 purlwise, purl to marker, remove marker, turn. Heel Flap Row 1 (RS): Slip 1 knitwise, (k1, slip 1 purlwise) 10",
    "(11, 12, 13, 14, 15, 16) times, SSK, turn. 1 gusset st decreased. Row 2 (WS): Slip 1 purlwise, p20 (22, 24, 26, 28, 30, 32), p2tog, turn. 1 gusset st decreased. Repeat Rows 1 & 2, 5 (5, 6,",
    "6, 7, 8, 8) more times, until all but one of the gusset stitches on each side have been decreased. 24 (26, 28, 30, 32, 34, 36) sts on the heel. RS will be facing. Leg – Heel Side You will",
    "continue working on the 22 (24, 26, 28, 30, 32, 34) sts of the heel, decreasing a gusset st each row. Row 1 (RS): Slip 1 knitwise, (k1, slip 1 purlwise) 10 (11, 12, 13, 14, 15, 16) times,",
    "SSK, turn. 1 gusset st decreased. Row 2 (WS): Make DS (because the previous row ended with a decrease, you will have four strands up on the needle, rather than the usual two), k20 (22, 24,",
    "26, 28, 30, 32), k2tog, turn. Last gusset st decreased. Row 3: Make DS (because the previous row ended with a decrease, you will have four strands up on the needle, rather than the usual",
    "two), k to previous DS, turn. Row 4: Make DS, k to previous DS, turn. Row 5: Make DS, k to previous DS, turn. Row 6: Make DS, k to previous DS, turn. Continue as set, working 1 less stitch",
    "each row, until you have completed 16 (18, 18, 20, 20, 22, 24) rows, end- ing with a WS row. With RS facing, you will have 7 (8, 8, 9, 9, 10, 11) DS to the right – between the start of the",
    "heel and your current position – and 8 (9, 9, 10, 10, 11, 12) DS to the left, before the end of the heel/start of the instep. Final row (RS): Make DS, k across to last of heel stitches,",
    "(working into both legs of DS as before); for the final DS, work into all four legs, then M1R (this will be used to close the heel gap). This is the end of the heel stitches. Stop here. Leg",
    "– Front Side/Instep Starting at start of instep stitches, you will be working only on the 22 (24, 26, 28, 30, 32, 34) sts of front side of the leg/instep. Row 1 (RS): K to last instep st,",
    "turn. Row 2 (WS): Make DS, k to first instep st, turn. Row 3: Make DS, k to previous DS, turn. Row 4: Make DS, k to previous DS, turn. Continue as set, working 1 less stitch each row, until",
    "you have completed 8 (10, 10, 12, 12, 14, 14) rows, ending with a WS row. With RS facing, you will have 3 (4, 4, 5, 5, 6, 6) DS to the right – between the start of the instep and your",
    "current position– and 4 (5, 5, 6, 6, 7, 7) DS to the left, at the end of the row. Transcribed and graded by Kate Atherley. www.kateatherley.com Final row (RS): Make DS, k across to last of",
    "instep stitches, (working into both legs of DS as before), M1R (this will be used to close the heel gap). Edging Transition round: Starting at the start of the heel stitches, knit into all",
    "four legs of the first DS, and then continue to knit across (working into both legs of DS as before) to last 2 sts (the last heel st and the increase); work SSK on the last heel stitch and",
    "the increase you worked (to close the heel gap). Continue, knitting across the instep, (working into both legs of DS as before) to last 2 sts, work SSK on the last instep stitch and the",
    "increase you worked (to close the heel gap). 44 (48, 52, 56, 60, 64, 68) sts.",
].join(" ");
const PATTERN = { sts: 30, rows: 40 };
const SIZES: ToeUpSock[] = [
    [16, 6, 5, 13, 16, 8], [20, 6, 5, 15, 18, 10], [20, 7, 6, 15, 18, 10], [24, 7, 6, 17, 20, 12],
    [28, 7, 7, 17, 20, 12], [28, 8, 8, 19, 22, 14], [32, 8, 8, 21, 24, 14],
].map(([castOn, toeMore, gussetMore, turnRows, legRows, instepRows]) => ({ castOn: castOn!, toeMore: toeMore!, gussetMore: gussetMore!, turnRows: turnRows!, legRows: legRows!, instepRows: instepRows! }));

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 7, labels: [], matchedLabel: null } };
    const found = readSock(context, PATTERN, knitter);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes, counts: found.counts };
}

test("rescales the cast-on and connected sock counts for size S at 20x28", () => {
    const { from, to, notes, counts } = find(3, { sts: 20, rows: 28 })!;
    assert.deepEqual(from, [10, 20, 10, 10, 5, 7, 52, 6, 42, 68, 15, 7, 7, 12, 24, 6, 28, 26, 12, 24, 18, 8, 9, 26, 10, 4, 5, 52]);
    assert.deepEqual(to, [6, 12, 6, 6, 3, 5, 36, 3, 28, 46, 11, 5, 5, 8, 16, 3, 20, 18, 8, 16, 14, 6, 7, 18, 6, 2, 3, 36]);
    assert.deepEqual(notes, []);
    assert.deepEqual([...counts], [[20, 12], [52, 36], [68, 46], [42, 28], [28, 20], [26, 18]]);
});

test("keeps toe-up sock counts knittable across gauges", () => {
    // Size, stitch gauge, then toe more times and round, gusset more times, heel
    // side and total, and the short rows of the heel turn, leg and instep.
    for (const [size, sts, ...expected] of [
        [3, 16, 3, 28, 2, 22, 36, 9, 12, 4], [3, 20, 5, 36, 3, 28, 46, 11, 14, 6], [3, 24, 5, 40, 4, 32, 52, 13, 16, 8],
        [3, 28, 6, 48, 5, 38, 62, 15, 18, 10], [3, 34, 8, 60, 7, 48, 78, 17, 20, 12],
        [1, 20, 3, 28, 3, 24, 38, 9, 12, 4], [2, 20, 4, 32, 3, 26, 42, 11, 14, 6], [4, 20, 4, 36, 3, 28, 46, 11, 14, 6],
        [5, 20, 4, 40, 4, 32, 52, 13, 16, 8], [6, 20, 5, 44, 5, 36, 58, 13, 16, 8], [7, 20, 5, 44, 5, 36, 58, 15, 18, 8],
        // The toe's written-out round still works when cast-on sizing changes.
        [2, 16, 2, 24, 2, 20, 32, 9, 12, 4], [1, 16, 3, 24, 2, 20, 32, 9, 12, 4],
        // The largest size keeps its 2 extra heel-turn rows and 2 fewer instep rows.
        [7, 34, 9, 76, 9, 60, 98, 23, 26, 16],
    ]) {
        const r = rescaleToeUpSock(SIZES[size! - 1]!, PATTERN, { sts: sts!, rows: 28 })!;
        const c = toeUpSockCounts(r);
        assert.deepEqual([r.toeMore, c.toe, r.gussetMore, c.heelSide, c.total, r.turnRows, r.legRows, r.instepRows], expected, `size ${size} at ${sts}`);
    }
});

test("nothing changes at the pattern's own gauge", () => {
    for (let size = 1; size <= 7; size++) {
        const { from, to, notes } = find(size, { sts: 30, rows: 28 })!;
        assert.deepEqual(rescaleToeUpSock(SIZES[size - 1]!, PATTERN, PATTERN), SIZES[size - 1]);
        assert.deepEqual(to, from, `size ${size}`);
        assert.deepEqual(notes, []);
    }
});

test("every size knits out at any likely gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        for (let sts = 12; sts <= 48; sts++) {
            const at = `size ${i + 1} at ${sts}`;
            const r = rescaleToeUpSock(old, PATTERN, { sts, rows: 40 })!;
            const c = toeUpSockCounts(r);
            assert.ok(r.castOn >= 4 && r.castOn % 4 === 0, at);
            // The toe's rounds add 4 each to the rescaled cast-on.
            assert.equal(c.toe, r.castOn + 4 * (r.toeMore + 1), at);
            assert.ok(r.toeMore >= 0 && r.gussetMore >= 0 && c.half % 2 === 0, at);
            // The gusset adds 2 each round to the heel side; the flap takes them
            // away again 2 at a time, leaving one each side.
            assert.equal(c.heelSide - 2 * (c.flapMore + 1), c.flapEnd, at);
            assert.equal(c.flapEnd, c.half + 2, at);
            // Slip 1, (k1, slip 1) N times, then the decrease: across the heel.
            assert.equal(1 + 2 * c.flapTimes + 1, c.half, at);
            // Each short-rowed half ends with a double stitch on either side.
            assert.ok(r.turnRows % 2 === 1 && r.legRows % 2 === 0 && r.instepRows % 2 === 0 && c.instepDsRight >= 1, at);
            // Within a stitch or two of the width each half should be.
            assert.ok(Math.abs(c.toe - (old.castOn + 4 * (old.toeMore + 1)) * sts / PATTERN.sts) <= 2 || c.toe === r.castOn + 4, at);
            // And the whole page is stamped, not left to the general rules.
            assert.notEqual(find(i + 1, { sts, rows: 40 }), null, at);
        }
    }
});

test("a sock whose numbers don't add up is left to the general rules", () => {
    // Size S's heel side printed one too many.
    assert.equal(find(3, { sts: 20, rows: 28 }, TEXT.replace("36 (38, 42, 44", "36 (38, 43, 44")), null);
});

test("general wording variants use the same sock counts", () => {
    const alternate = TEXT
        .replace("wraps to CO", "loops to cast on")
        .replace("Repeat Rounds 1 & 2", "Work rounds 1 and 2")
        .replace("Repeat Rounds 3 & 4", "Work rounds 3 and 4")
        .replace("Repeat Rows 1 & 2", "Work rows 1 and 2")
        .replaceAll(" more times", " additional times")
        .replace("until you have 44 (48,", "until you reach 44 (48,")
        .replaceAll(" sts", " stitches")
        .replace("ending with a RS row. You will have", "finishing with a right-side row. There will be");
    assert.deepEqual(find(3, { sts: 20, rows: 28 }, alternate), find(3, { sts: 20, rows: 28 }));
});

test("the legacy exact-phrase reader remains available for rollback", () => {
    const context: MatchContext = { patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: { position: 3, totalSizes: 7, labels: [], matchedLabel: null } };
    assert.notEqual(readToeUpSock(context, PATTERN, { sts: 20, rows: 28 }), null);
});

test("the general reader recognizes the existing toe-up construction", () => {
    const context: MatchContext = { patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: { position: 3, totalSizes: 7, labels: [], matchedLabel: null } };
    assert.notEqual(readGeneralToeUpSock(context, PATTERN, { sts: 20, rows: 28 }), null);
});

test("sock construction routes through the sock reader", () => {
    assert.equal(classifyConstruction("Work the heel, gusset and toe."), "sock");
    assert.equal(readSock({
        patternText: "",
        slots: new Map(),
        resolved: null,
    }, { sts: 20, rows: 28 }, { sts: 20, rows: 28 }), null);
});
