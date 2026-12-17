// V-neck yokes worked in three parts. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { rescaleVNeck, rescaleVNeckSleeve, vNeckCounts, type VNeck } from "./vNeckYoke.js";
import { findYoke } from "./yoke.js";

// Hazy Whisper Sweater, shortened: three of the eight rows it writes out, and
// the page break in the middle of its last underarm list.
const SHOULDER = "k9 (9) 11 (11) 11 (11) 13 (13)";
const SLEEVES = "59 (57) 59 (57) 57 (55) 57 (55)";
const TEXT =
    "CO 52 (52) 56 (56) 58 (58) 62 (62) sts. Row 1: Sl1, knit to last stitch, p1. " +
    `Row 3: Sl1, k1, M1R, PM, ${SHOULDER}, PM, M1L, k30 (30) 30 (30) 32 (32) 32 (32), M1R, PM, ${SHOULDER}, PM, M1L, k1, p1. 4 sts increased. ` +
    `Row 4: Sl1, p2, M1LP, SM, ${SHOULDER}, SM, M1RP, p32 (32) 32 (32) 34 (34) 34 (34), M1LP, SM, ${SHOULDER}, SM, M1RP, p3. ` +
    `Row 5: Sl1, M1R, k3, M1R, SM, ${SHOULDER}, SM, M1L, k34 (34) 34 (34) 36 (36) 36 (36), M1R, SM, ${SHOULDER}, SM, M1L, k3, M1L, p1. ` +
    "Continue in Stockinette stitch until 16 (18) 20 (22) 24 (26) 28 (30) rows have been worked, counting from Row 1. Work V-neck increases in every 4th row. " +
    "Left front – 19 (22) 24 (27) 29 (32) 34 (37) sts, left shoulder – 9 (9) 11 (11) 11 (11) 13 (13) sts, back – 58 (62) 66 (70) 76 (80) 84 (88) sts, right shoulder – 9 (9) 11 (11) 11 (11) 13 (13) sts, right front – 19 (22) 24 (27) 29 (32) 34 (37) sts. " +
    `Continue in Stockinette stitch until 38 (36) 36 (34) 34 (32) 32 (30) rows have been worked from the first row of the second Yoke part. SM, M1L, ${SHOULDER}, M1R, SM. ` +
    "until 15 (15) 15 (15) 16 (16) 16 (16) increases have been worked separately. " +
    "left front – 29 (31) 33 (35) 38 (40) 42 (44) sts, left sleeve – 47 (45) 47 (45) 45 (43) 45 (43) sts, back – 58 (62) 66 (70) 76 (80) 84 (88) sts, right sleeve – 47 (45) 47 (45) 45 (43) 45 (43) sts, right front – 29 (31) 33 (35) 38 (40) 42 (44) sts " +
    "Continue working by repeating the last 2 rounds until 12 rounds have been worked, counting from Round 1. " +
    `Yoke third part: Front – 70 (74) 78 (82) 88 (92) 96 (100) sts, left sleeve – ${SLEEVES} sts, back – 70 (74) 78 (82) 88 (92) 96 (100) sts, right sleeve – ${SLEEVES} sts. ` +
    "BODY cast on 22 (26) 30 (34) 38 (42) 46 (52) sts under each sleeve. Continue until 86 (88) 90 (92) 96 (100) 104 (108) rounds have been worked, counting from the first body round. " +
    "You will now have a total of 184 (200) 216 (232) 252 (268) 284 (304) sts on your needle. HEM Continue until 10 rounds have been worked. " +
    `SLEEVE Move ${SLEEVES} sleeve stitches and pick up 22 (26) 30 (34) 38 (42) 46 Hazy Whisper - Sweater | No. 2591-254-7791 | © Hobbii 2026 | (www.tcpdf.org) (52) sts under the sleeve. ` +
    "You will now have a total of 81 (83) 89 (91) 95 (97) 103 (107) sts on your needles. Round 2: Knit to end, SM. Repeat Round 2 a further 5 (4) 4 (3) 3 (3) 3 (2) times. " +
    "Continue until 136 (138) 140 (142) 144 (146) 148 (150) rounds have been worked, counting from the first sleeve round. Work the decrease round every 8th (7th) 7th (6th) 6th (6th) 6th (5th) round as previously described. " +
    "You will now have a total of 47 (45) 49 (45) 47 (49) 55 (47) sts on your needles.";
const PATTERN = { sts: 21, rows: 28 };
const SIZES: VNeck[] = [[9, 30, 16, 38, 22], [9, 30, 18, 36, 26], [11, 30, 20, 36, 30], [11, 30, 22, 34, 34], [11, 32, 24, 34, 38], [11, 32, 26, 32, 42], [13, 32, 28, 32, 46], [13, 32, 30, 30, 52]]
    .map(([shoulder, back, first, second, underarm]) => ({ shoulder, back, first, second, third: 12, underarm }) as VNeck);

function find(position: number, knitter: Gauge, text = TEXT) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position, totalSizes: 8, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

test("size 3 matches the approved table", () => {
    const found = find(3, { sts: 24, rows: 32 })!;
    assert.deepEqual(found.placed.sort((a, b) => a.offset - b.offset).map(p => p.to), [
        60, 11, 34, 11, 11, 36, 11, 11, 38, 11,
        22, 27, 11, 74, 11, 27,
        40, 11, 17, 37, 51, 74, 51, 37,
        16, 90, 67, 90, 67,
        34, 103, 248,
        67, 34, 101, 4, 160, 7, 57,
    ]);
    assert.deepEqual(found.notes, []);
});

test("every size is recognized, and none changes at the pattern's own gauge", () => {
    for (let size = 1; size <= 8; size++) {
        const found = find(size, PATTERN);
        assert.equal(found?.placed.length, 39, `size ${size}`);
        for (const { from, to } of found!.placed) assert.equal(to, from, `size ${size}`);
        assert.deepEqual(found!.notes, []);
    }
});

test("a yoke whose numbers don't add up is left alone", () => {
    assert.equal(find(3, { sts: 24, rows: 32 }, TEXT.replace("184 (200) 216", "184 (200) 218")), null);
    assert.equal(find(3, { sts: 24, rows: 32 }, TEXT.replace("p32 (32) 32", "p32 (32) 33")), null);
});

test("a yoke that finishes too shallow says how many plain rounds to add", () => {
    const found = find(3, { sts: 24, rows: 40 })!;
    assert.match(found.notes[0]!.text, /^\+ \d+ plain rounds before dividing$/);
    assert.equal(TEXT.slice(found.notes[0]!.offset, found.notes[0]!.offset + 2), "12");
});

test("every part adds up and stays close to its ideal size at any gauge", () => {
    const cuffs = [47, 45, 49, 45, 47, 49, 55, 47];
    SIZES.forEach((old, i) => {
        const was = vNeckCounts(old);
        for (let sts = 15; sts <= 30; sts++) {
            const knitter = { sts, rows: Math.round(sts * 4 / 3) };
            const fresh = rescaleVNeck(old, PATTERN, knitter, 10)!;
            const now = vNeckCounts(fresh);
            const label = `size ${i + 1} at ${sts}`;
            const inchesOff = (count: "body" | "arm") => Math.abs(now[count] / sts - was[count] / 21) * 4;
            assert.equal(2 * now.front, now.backFirst, label);
            assert.equal(now.body % 2, 0, label);
            assert.ok(fresh.first >= 10, label);
            assert.ok(inchesOff("body") <= 0.6, `${label}: body ${now.body}`);
            assert.ok(inchesOff("arm") <= 0.5, `${label}: arm ${now.arm}`);
            assert.ok(Math.abs(now.depth / knitter.rows - was.depth / 28) * 4 <= 0.3, `${label}: depth ${now.depth}`);
            const sleeve = rescaleVNeckSleeve({ rounds: 136 + 2 * i, every: 7, cuff: cuffs[i]! }, now.arm, PATTERN, knitter)!;
            assert.equal(sleeve.cuff % 2, 1, label);
            assert.ok(Math.abs(sleeve.cuff / sts - cuffs[i]! / 21) * 4 <= 1.1, `${label}: cuff ${sleeve.cuff}`);
        }
    });
});

test("a long size list that isn't this pattern's is given up on quickly", () => {
    const sizes = Array.from({ length: 40 }, (_, i) => 104 + 4 * i);
    const started = Date.now();
    assert.equal(find(1, { sts: 24, rows: 32 }, `pick up ${sizes[0]} (${sizes.slice(1).join(", ")}) sts evenly around the neck.`), null);
    assert.ok(Date.now() - started < 1000);
});
