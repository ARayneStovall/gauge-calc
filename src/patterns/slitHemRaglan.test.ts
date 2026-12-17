// Raglans from a ribbed collar down with short rows at the back neck and split
// hems, like Umber Cloud. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "../pipeline/extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { rescaleSlitHemRaglan, slitHemCounts, type SlitHemRaglan } from "./slitHemRaglan.js";
import { findYoke } from "./yoke.js";

// Umber Cloud, from the collar to the cuff.
const TEXT = [
    "SIZE 1 (2) 3 (4) 5 (6) 7 (8) MEASUREMENTS Chest circumference: 113 (120) 127 (134.5) 143 (150) 158.5 (165.5) cm / 45.25 (48) 50.75 (53.75) 57.25 (60) 63.50 (66.25) inches.",
    "COLLAR The collar is worked in rounds using 5 mm / US 8 needles. CO 88 (92) 96 (100) 100 (104) 104 (108) sts. Work in rib stitch pattern as follows: Round 1:",
    "[K1, p1] to marker, SM. Round 2: [K1, p1] to marker, SM. Continue in rib stitch pattern until 40 rounds have been completed, counting from CO.",
    "YOKE Yoke is worked in stockinette and knit stitch. Short rows shape the neckline. Raglan increases are placed on each Increase round.",
    "The yoke is divided into two sections:",
    "the first section is shaped with short rows (German method) to form the neckline, and the second section is worked in full rounds down to the armpit.",
    "First part (short rows) Short row 1 (increase round):",
    "M1R, PM to mark the beginning of the round, SM, k3, PM, M1L, k11 (12) 13 (14) 14 (15) 15 (16), M1R, PM, k3, PM, M1L, k27 (28) 29 (30) 30 (31) 31 (32), M1R, PM, k3, PM, M1L, k11 (12) 13 (14) 14 (15) 15 (16), M1R, PM, k3, PM, M1L, k1, turn.",
    "8 sts increased. Short row 2:",
    "Slip first stitch and create Double stitch, p1, SM, p3, SM, p13 (14) 15 (16) 16 (17) 17 (18), SM, p3, SM, p29 (30) 31 (32) 32 (33) 33 (34), SM, p3, SM, p13 (14) 15 (16) 16 (17) 17 (18), SM, p3, SM, p2, turn.",
    "Short row 3 (increase round):",
    "Slip first stitch and create Double stitch, k1, M1R, SM, k3, SM, M1L, k13 (14) 15 (16) 16 (17) 17 (18), M1R, SM, k3, SM, M1L, k29 (30) 31 (32) 32 (33) 33 (34), M1R, SM, k3, SM, M1L, k13 (14) 15 (16) 16 (17) 17 (18), M1R, SM, k3, SM, M1L, k1, knit through both legs of Double stitch, k1, turn.",
    "8 sts increased. Short row 4:",
    "Slip first stitch and create Double stitch, p1, p2, SM, p3, SM, p15 (16) 17 (18) 18 (19) 19 (20), SM, p3, SM, p31 (32) 33 (34) 34 (35) 35 (36), SM, p3, SM, p15 (16) 17 (18) 18 (19) 19 (20), SM, p3, SM, p2, purl through both legs of Double stitch, p1, turn.",
    "Repeat the short rows, with increases on both sides of the 3 raglan sts, and turn 1 st after the double stitch from last row 5 (5) 5 (6) 6 (6) 8 (8) more times until a total of 14 (14) 14 (16) 16 (16) 18 (18) rows have been worked.",
    "Second part Work in knit stitches in full rounds for the second part of the yoke until 40 (42) 44 (46) 48 (50) 52 (54) rounds have been completed, counting from the first yoke round.",
    "In every odd round, work M1R and M1L increases at the raglan stitches, adding 8 stitches in total per increase round.",
    "In every even round, knit all stitches and slip the markers. Continue in this way until the yoke is complete. The stitch distribution:",
    "front – 67 (70) 73 (76) 78 (81) 83 (86) sts, 3 raglan sts, left sleeve – 51 (54) 57 (60) 62 (65) 67 (70) sts, 3 raglan sts, back – 67 (70) 73 (76) 78 (81) 83 (86) sts, 3 raglan sts, right sleeve – 51 (54) 57 (60) 62 (65) 67 (70) sts, 3 raglan sts.",
    "BODY The body is worked in rounds using 5 mm / US 8 needles. Place one closed stitch marker at the middle of the left armpit to mark the beginning and end of the round.",
    "In the first body Umber Cloud - Sweater | No. 2591-254-3582 | © Hobbii 2026 |  hobbii-pattern-sku:2591-254-3582 Powered by TCPDF (www.tcpdf.org) round:",
    "work in knit stitches, place 51 (54) 57 (60) 62 (65) 67 (70) sleeve stitches on a strand of contrasting yarn on both sides, include the raglan stitches into the body, CO 6 (8) 10 (12) 16 (18) 22 (24) sts under each sleeve.",
    "Work in knit stitches straight until 42 (44) 46 (48) 50 (52) 54 (56) rounds have been completed, counting from the first body round. Video how to work Body first round:",
    "https://youtu.be/nhw1AgVHDic You will now have a total of 158 (168) 178 (188) 200 (210) 222 (232) sts on your needles.",
    "BACK HEM The back hem is worked in rows using 5 mm / US 8 needles.",
    "Divide the body stitches in half and place the 79 (84) 89 (94) 100 (105) 111 (116) front stitches onto contrasting yarn. Sizes 1 (2) - (-) 5 (-) 7 (8) – Only Row 1:",
    "K1, [k1, p1] to last 4 sts, k1, k2togL, p1. Video k2togL: https://youtu.be/MRHdJo0fwWs Sizes - (-) 3 (4) - (6) - (-) – Only Row 1: K1, [k1, p1] to last 1 st, p1. Row 2:",
    "Sl1, [k1, p1] to last 1 st, p1. Continue in rib stitch pattern [k1, p1] until 20 rows have been completed, counting from the first hem row. Cast off:",
    "Cut the yarn leaving a tail 4 times longer than the hem width and work the Ruke cast-off in rows. Video Ruke cast-off in rows:",
    "https://youtu.be/bI8vlt6vI7w FRONT HEM The front hem is worked in rows using 5 mm / US 8 needles.",
    "Transfer the 79 (84) 89 (94) 100 (105) 111 (116) front stitches from the resting yarn onto the needle. Sizes - (2) 3 (-) 5 (6) - (8) – Only Row 1:",
    "K1, [k1, p1] to last 4 sts, k1, k2togL, p1. Sizes 1 (-) - (4) - (-) 7 (-) – Only Row 1: K1, [k1, p1] to last 1 st, p1. Row 2: Sl1, [k1, p1] to last 1 st, p1.",
    "Continue in rib stitch pattern (k1, p1) until 20 rows have been completed, counting from the first hem row. Cast off:",
    "Cut the yarn leaving a tail 4 times longer than the hem width and work the Ruke cast-off in rows the same way as for the back hem.",
    "SLEEVES The sleeve is worked in rounds using 5 mm / US 8 needles.",
    "Place 51 (54) 57 (60) 62 (65) 67 (70) sleeve stitches from the holder onto the needle and pick up the same 6 (8) 10 (12) 16 (18) 22 (24) stitches that were cast on under the sleeve.",
    "Place a marker between these stitches to mark the beginning and end of the round. Video of Sleeve first round beginning:",
    "https://youtu.be/4F_5N3YNHeU Umber Cloud - Sweater | No.",
    "2591-254-3582 | © Hobbii 2026 |  hobbii-pattern-sku:2591-254-3582 Powered by TCPDF (www.tcpdf.org) Video of Sleeve first round end:",
    "https://youtu.be/enLaXgzWqYI You will now have a total of 57 (62) 67 (72) 78 (83) 89 (94) sts on your needles.",
    "Continue in knit stitches until 80 (82) 84 (86) 88 (90) 92 (94) rounds have been completed, counting from the first sleeve round.",
    "The sleeve should measure 35 (36) 37 (37) 38 (39) 40 (41) cm / 13.75 (14.25) 14.5 (14.5) 15 (15.25) 15.75 (16.25) inches Cuffs The cuff is worked in rounds using 5 mm / US 8 needles.",
    "Work in rib stitch pattern [k1, p1] until 20 rounds have been completed, counting from the first cuff round. For sizes 1, 3, 6, 7:",
    "work p2tog over the last 2 stitches of the first round.",
].join(" ");
const PATTERN = { sts: 14, rows: 23 };
const SIZES: SlitHemRaglan[] = [
    [11, 27, 14, 5, 40, 6, 42, 80], [12, 28, 14, 5, 42, 8, 44, 82], [13, 29, 14, 5, 44, 10, 46, 84], [14, 30, 16, 6, 46, 12, 48, 86],
    [14, 30, 16, 6, 48, 16, 50, 88], [15, 31, 16, 6, 50, 18, 52, 90], [15, 31, 18, 8, 52, 22, 54, 92], [16, 32, 18, 8, 54, 24, 56, 94],
].map(([sleeve, front, shortRows, more, yokeRounds, underarm, bodyRounds, sleeveRounds]) =>
    ({ sleeve: sleeve!, front: front!, shortRows: shortRows!, more: more!, yokeRounds: yokeRounds!, underarm: underarm!, collar: 40, bodyRounds: bodyRounds!, hemRows: 20, sleeveRounds: sleeveRounds!, cuff: 20 }));

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 8, labels: [], matchedLabel: null } };
    const found = findYoke(context, [], PATTERN, knitter);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes };
}

test("matches the approved stamps for size 4 at 16x26", () => {
    const { from, to, notes } = find(4, { sts: 16, rows: 26 })!;
    assert.deepEqual(from, [100, 40, 14, 30, 14, 16, 32, 16, 16, 32, 16, 18, 34, 18, 6, 16, 46, 76, 60, 76, 60, 60, 12, 48, 188, 94, 20, 94, 20, 60, 12, 72, 86, 20]);
    assert.deepEqual(to, [114, 45, 16, 35, 16, 18, 37, 18, 18, 37, 18, 20, 39, 20, 7, 18, 52, 87, 68, 87, 68, 68, 14, 54, 214, 107, 22, 107, 22, 68, 14, 82, 97, 23]);
    assert.deepEqual(notes, []);
});

test("matches the approved gauge table", () => {
    // Size, gauge, cast-on, set-up sleeve and front, more times, short rows, yoke
    // rounds, front, sleeve, underarm, body, half, sleeve.
    for (const [size, sts, rows, ...expected] of [
        [1, 16, 26, 100, 13, 31, 6, 16, 46, 77, 59, 8, 182, 91, 67],
        [2, 16, 26, 104, 14, 32, 6, 16, 48, 80, 62, 10, 192, 96, 72],
        [3, 16, 26, 110, 15, 34, 6, 16, 50, 84, 65, 12, 204, 102, 77],
        [4, 16, 26, 114, 16, 35, 7, 18, 52, 87, 68, 14, 214, 107, 82],
        [5, 16, 26, 114, 16, 35, 7, 18, 54, 89, 70, 20, 230, 115, 90],
        [6, 16, 26, 118, 17, 36, 7, 18, 56, 92, 73, 22, 240, 120, 95],
        [7, 16, 26, 120, 17, 37, 9, 20, 58, 95, 75, 26, 254, 127, 101],
        [8, 16, 26, 122, 18, 37, 9, 20, 62, 99, 80, 28, 266, 133, 108],
        // Looser, tighter, and rows much looser than stitches.
        [1, 12, 18, 76, 9, 23, 3, 10, 32, 55, 41, 6, 134, 67, 47],
        [4, 12, 18, 86, 12, 25, 4, 12, 36, 61, 48, 14, 162, 81, 62],
        [8, 12, 18, 94, 14, 27, 6, 14, 42, 69, 56, 24, 198, 99, 80],
        [1, 18, 28, 114, 15, 36, 7, 18, 48, 84, 63, 12, 204, 102, 75],
        [4, 18, 28, 130, 18, 41, 8, 20, 56, 97, 74, 18, 242, 121, 92],
        [5, 18, 28, 130, 18, 41, 8, 20, 58, 99, 76, 24, 258, 129, 100],
        [6, 18, 28, 134, 21, 40, 8, 20, 60, 100, 81, 28, 268, 134, 109],
        [8, 18, 28, 140, 22, 42, 10, 22, 66, 108, 88, 36, 300, 150, 124],
        [1, 16, 20, 102, 13, 32, 4, 12, 34, 66, 47, 18, 180, 90, 65],
        [4, 16, 20, 114, 16, 35, 5, 14, 40, 75, 56, 26, 214, 107, 82],
        [8, 16, 20, 124, 18, 38, 7, 16, 46, 84, 64, 42, 264, 132, 106],
    ]) {
        const r = rescaleSlitHemRaglan(SIZES[size! - 1]!, PATTERN, { sts: sts!, rows: rows! })!;
        const c = slitHemCounts(r);
        assert.deepEqual([c.castOn, r.sleeve, r.front, r.more, r.shortRows, r.yokeRounds, c.front, c.sleeve, r.underarm, c.body, c.half, c.sleeveTotal], expected, `size ${size} at ${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's own gauge, sizes 7 and 8's \"8 more times\" included", () => {
    for (let size = 1; size <= 8; size++) {
        const { from, to, notes } = find(size, PATTERN)!;
        assert.deepEqual(rescaleSlitHemRaglan(SIZES[size - 1]!, PATTERN, PATTERN), SIZES[size - 1]);
        assert.deepEqual(to, from, `size ${size}`);
        assert.deepEqual(notes, []);
    }
    // The 8 and the total of 18 right after it move together: 9 more times for
    // 20 rows.
    const { from, to } = find(8, { sts: 16, rows: 26 })!;
    const more = from.indexOf(8);
    assert.deepEqual(from.slice(more, more + 2), [8, 18]);
    assert.deepEqual(to.slice(more, more + 2), [9, 20]);
});

test("every size knits out evenly and fits at any likely gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        const was = slitHemCounts(old);
        for (let sts = 8; sts <= 40; sts++) for (let rows = Math.round(sts * 1.2); rows <= Math.round(sts * 2.2); rows++) {
            const at = `size ${i + 1}, ${sts}x${rows}`;
            const r = rescaleSlitHemRaglan(old, PATTERN, { sts, rows })!;
            const c = slitHemCounts(r);
            // Short row 1 sets up the parts between four 3-stitch raglans; each odd
            // round adds 8, so the yoke ends with every part grown by its rounds.
            assert.equal(c.castOn, 2 * r.sleeve + r.front + r.front + 4 * 3, at);
            let stitches = c.castOn;
            for (let round = 1; round <= r.yokeRounds; round++) if (round % 2) stitches += 8;
            assert.equal(stitches, 2 * c.front + 2 * c.sleeve + 4 * 3, at);
            // The short rows: 4 written out, then 2 for each of the "more times".
            assert.ok(r.yokeRounds % 2 === 0 && r.shortRows % 2 === 0 && r.shortRows >= 6 && r.shortRows <= r.yokeRounds, at);
            assert.equal(r.shortRows - old.shortRows, 2 * (r.more - old.more), at);
            assert.ok(r.more >= 1, at);
            // The body halves for the hems, and the sleeve keeps its p2tog sizes.
            assert.equal(c.body, 2 * c.half, at);
            assert.equal(c.sleeveTotal % 2, was.sleeveTotal % 2, at);
            assert.ok(r.underarm >= 2 && r.underarm % 2 === 0 && r.hemRows >= 2 && r.hemRows % 2 === 0, at);
            assert.ok([r.collar, r.bodyRounds, r.sleeveRounds, r.cuff].every(n => n >= 1), at);
            const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
            // The body within half an underarm step, unless the yoke alone is wider.
            assert.ok(off(c.body, was.body) <= 2 / sts * 10 + 1e-9 || r.underarm === 2, at);
            const isLikely = sts >= 12 && sts <= 24 && rows === Math.round(sts * PATTERN.rows / PATTERN.sts);
            if (isLikely) {
                // The yoke's parts can be a little off, as its depth decides their
                // increases; the underarm makes up the body and sleeve.
                assert.ok(off(c.castOn, was.castOn) < 1.25 && off(c.front, was.front) < 2.2 && off(c.sleeve, was.sleeve) < 2.2, at);
                assert.ok(off(c.body, was.body) < 1.6 && off(c.sleeveTotal, was.sleeveTotal) < 2.6, at);
                assert.ok(Math.abs(r.yokeRounds / rows - old.yokeRounds / PATTERN.rows) * 10 < 0.5, at);
            }
        }
    }
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["CO 88 (92) 96", "CO 88 (94) 96"], ["k11 (12) 13", "k11 (13) 13"], ["k27 (28) 29", "k27 (29) 29"], ["p13 (14) 15", "p13 (15) 15"], ["p31 (32) 33", "p31 (33) 33"],
        ["total of 14 (14) 14", "total of 14 (15) 14"], ["row 5 (5) 5", "row 5 (0) 5"], ["until 40 (42) 44", "until 40 (44) 44"], ["front – 67 (70) 73", "front – 67 (71) 73"],
        ["right sleeve – 51 (54) 57", "right sleeve – 51 (55) 57"], ["place 51 (54) 57", "place 51 (55) 57"], ["CO 6 (8) 10", "CO 6 (9) 10"], ["CO 6 (8) 10", "CO 6 (10) 10"],
        ["158 (168) 178", "158 (170) 178"], ["place the 79 (84) 89", "place the 79 (85) 89"], ["Transfer the 79 (84) 89", "Transfer the 79 (85) 89"],
        ["same 6 (8) 10", "same 6 (10) 10"], ["57 (62) 67", "57 (63) 67"], ["until 20 rows have been completed, counting from the first hem row. Cast off: Cut the yarn leaving a tail 4 times longer than the hem width and work the Ruke cast-off in rows the same",
            "until 22 rows have been completed, counting from the first hem row. Cast off: Cut the yarn leaving a tail 4 times longer than the hem width and work the Ruke cast-off in rows the same"],
        // In another size than the knitter's.
        ["222 (232) sts", "222 (234) sts"],
        // Something new.
        ["slip the markers.", "slip the markers. Knit 2 rounds."], ["Place a marker between these stitches", "Place 2 markers between these stitches"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(2, { sts: 16, rows: 26 }, TEXT.replace(from, to)), null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 16, rows: 0 }, { sts: 0, rows: 26 }, { sts: 1600, rows: 26 }, { sts: 16, rows: 2600 }]) assert.equal(find(4, knitter), null);
});

test("every number worked out is drawn on the page, and nothing else", async () => {
    for (const knitter of [{ sts: 16, rows: 26 }, { sts: 12, rows: 18 }]) for (let size = 1; size <= 8; size++) {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const page = doc.addPage([3000, 1600]);
        TEXT.split(/(?<=\.) /).forEach((line, n) => page.drawText(line, { x: 40, y: 1550 - 12 * n, size: 6, font }));
        const section = (name: string, source_quote: string, stitch_count: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 });
        const c = slitHemCounts(SIZES[size - 1]!);
        const parsed = { stitches_per_4in: 14, rows_per_4in: 23, stitch_count: c.castOn, sections: { sections: [section("Yoke", "COLLAR The collar", c.castOn), section("Body", "BODY The body", c.body)] } };
        const pdf = Buffer.from(await doc.save());
        const { stamps } = await stampPattern(pdf, knitter.sts, knitter.rows, 0, String(size), parsed);
        const { from, to } = find(size, knitter)!;
        assert.equal(new Set(stamps.map(s => s.numberOffset)).size, stamps.length, `size ${size}`);
        assert.deepEqual(stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]), from.map((n, j) => [n, to[j]]), `size ${size} at ${knitter.sts}x${knitter.rows}`);
    }
});
