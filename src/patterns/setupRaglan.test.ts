// Raglans from the neck down whose first round sets up the parts. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "../pipeline/extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { raglanCounts, rescaleSetupRaglan, type SetupRaglan } from "./setupRaglan.js";
import { findYoke } from "./yoke.js";

// A setup raglan, with some of the wording that has no numbers left out.
const TEXT = [
    "SIZE XS (S, M, L, XL, 2XL) MEASUREMENTS Circumference: 77 (85, 90, 98, 104, 112) cm / 30.3 (33.5, 35.4, 38.6, 40.9, 44.1) inches",
    "BLOUSE CO 64 (70, 76, 82, 88, 94) sts using needles 6 mm, 40 cm and 2 strands of Friends Kid Silk held together. Place a stm at the beginning of round.",
    "Raglan Note: change to 80 cm wire when necessary. Work one round while at the same time setting up for raglan:",
    "Knit 10 (11, 12, 13, 14, 15) sts (back panel, left side), stm, k1, stm, k 10 (11, 12, 13, 14, 15) (left sleeve), stm, k1, stm, k 20 (22, 24, 26, 28, 30) (Front panel), st m, k1, stm,",
    "k 10 (11, 12, 13, 14, 15) (right sleeve), stm, k1, stm, k 10 (11, 12, 13, 14, 15) (Back panel, right side) Rnd 1: *knit until first stm, m1r, slip stm, k1, slip stm, m1l* repeat increases at the next 6 markers.",
    "Knit until end. Rnd 2: Knit The total stitch count will increase with 8 sts after each rnd of increases. Repeat rnd 1 + 2 until you have worked a total of 16 (17, 18, 19, 20, 22) increase rounds.",
    "Example Pattern - Top | No. 1000-000-0000 | © Example Co 2024 | example-pattern-sku:pattern-1000-000-0000 Powered by TCPDF (www.tcpdf.org)",
    "I.e., a total of 32 (34, 36, 38, 40, 44) rounds i = 192 (206, 220, 234, 248, 270) sts on your needles The yoke now measures approx.: 15 (16, 17, 18, 19, 21) cm / 5.9 (6.3, 6.7, 7.1, 7.5, 8.3) inches.",
    "The stitches are divided like this: 26 (28, 30, 32, 34, 37) sts (Back, left side), 1 r-st, 42 (45, 48, 51, 54, 59) sts (left sleeve), stm, 1 r-st, stm, 52 (56, 60, 64, 68, 74) sts (Front panel), stm, 1 r-st, stm,",
    "42 (45, 48, 51, 54, 59) sts (right sleeve), stm, 1 r-st, stm, 26 (28, 30, 32, 34, 37) sts (Back, right side) Dividing for body and sleeves The 4 raglan stitches will be part of the body stitches.",
    "Remove the markers as you reach them. Knit 27 (29, 31, 33, 35, 38) sts, place 42 (45, 48, 51, 54, 59) sts to rest (left sleeve), CO 4 (6, 6, 8, 8, 10) sts, knit 54 (58, 62, 66, 70, 76) sts,",
    "place 42 (45, 48, 51, 54, 59) sts to rest (right sleeve), CO 4 (6, 6, 8, 8, 10) sts, knit 27 (29, 31, 33, 35, 38) sts. = 116 (128, 136, 148, 156, 168) sts on your needles",
    "Continue in stockinette stitch until work measures: 29 (30, 31, 32, 35, 37) cm or desired length from the armhole. I-cord Finish with an I-cord edge as described in the ‘Tips and info’ section.",
    "SLEEVES Move the 42 (45, 48, 51, 54, 59) resting for the sleeve onto circular needles 6, 40 cm. Pick up and knit 4 (6, 6, 8, 8, 10 sts in the newly cast on sts under the sleeve.",
    "Work around in stockinette stitch across all the sts of the sleeve. Place a stm between the 4 (6, 6, 8, 8, 10) new cast on sts. This will be your beginning of round.",
    "Continue in stockinette stitch until sleeve measures 44 cm/ 17.3 inches or desired length. I-cord Finish with an I-cord edge as described in the ‘Tips and info’ section. Make the other sleeve the same way.",
    "NECK I-cord Pick up and knit 64 (70, 76, 82, 88, 94) sts along the neck opening using circular needles 5 mm, 40 cm. Start in the middle of the back of neck opening.",
].join(" ");
const PATTERN = { sts: 15, rows: 21 };
const NAMES = ["XS", "S", "M", "L", "XL", "2XL"];
// Set up for each back half and sleeve, increase rounds, underarm. 2XL prints an
// underarm of 10, which doesn't make its body of 168.
const SIZES: SetupRaglan[] = [[10, 4, 16], [11, 6, 17], [12, 6, 18], [13, 8, 19], [14, 8, 20], [15, 10, 22]]
    .map(([part, underarm, increaseRounds]) => ({ back: part!, sleeve: part!, increaseRounds: increaseRounds!, underarm: underarm! }));
const XXL = 6;

function findResult(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 6, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const found = findResult(size, knitter, patternText);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes };
}

test("matches the approved stamps for size S at 18x25", () => {
    const { from, to, notes } = find(2, { sts: 18, rows: 25 })!;
    assert.deepEqual(from, [70, 11, 11, 22, 11, 11, 17, 34, 206, 28, 45, 56, 45, 28, 29, 45, 6, 58, 45, 6, 29, 128, 45, 6, 6, 70]);
    assert.deepEqual(to, [84, 13, 14, 26, 14, 13, 20, 40, 244, 33, 54, 66, 54, 33, 34, 54, 8, 68, 54, 8, 34, 152, 54, 8, 8, 84]);
    assert.deepEqual(notes, []);
});

test("matches the approved gauge table", () => {
    // Size, gauge, cast-on, set-up back half and sleeve, increase rounds, total,
    // divided back half, sleeve and front, underarm, body.
    for (const [size, sts, rows, ...expected] of [
        [1, 18, 25, 76, 12, 12, 19, 228, 31, 50, 62, 6, 140],
        [2, 18, 25, 84, 13, 14, 20, 244, 33, 54, 66, 8, 152],
        [3, 18, 25, 92, 15, 14, 21, 260, 36, 56, 72, 8, 164],
        [4, 18, 25, 98, 16, 15, 23, 282, 39, 61, 78, 8, 176],
        [5, 18, 25, 106, 17, 17, 24, 298, 41, 65, 82, 10, 188],
        // Sized from the printed underarm, not the printed body.
        [6, 18, 25, 114, 18, 19, 26, 322, 44, 71, 88, 14, 208],
        [2, 12, 17, 56, 9, 8, 14, 168, 23, 36, 46, 4, 104],
        [2, 14, 20, 64, 10, 10, 16, 192, 26, 42, 52, 6, 120],
        [2, 15, 21, 70, 11, 11, 17, 206, 28, 45, 56, 6, 128],
        [2, 16, 22, 76, 12, 12, 18, 220, 30, 48, 60, 6, 136],
        [2, 20, 28, 92, 15, 14, 23, 276, 38, 60, 76, 8, 172],
        [2, 22, 31, 100, 16, 16, 25, 300, 41, 66, 82, 10, 188],
        [2, 24, 34, 112, 18, 18, 28, 336, 46, 74, 92, 8, 204],
        // Rows much tighter: the smallest underarm, and the body still wider.
        [1, 14, 22, 58, 9, 9, 17, 194, 26, 43, 52, 2, 112],
    ]) {
        const r = rescaleSetupRaglan(SIZES[size! - 1]!, PATTERN, { sts: sts!, rows: rows! })!;
        const c = raglanCounts(r);
        assert.deepEqual([c.castOn, r.back, r.sleeve, r.increaseRounds, c.total, c.backHalf, c.sleeve, c.front, r.underarm, c.body], expected, `${NAMES[size! - 1]} at ${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's own gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        const { from, to, notes } = find(i + 1, PATTERN)!;
        assert.deepEqual(rescaleSetupRaglan(old, PATTERN, PATTERN), old);
        assert.deepEqual(to, from, NAMES[i]!);
        assert.equal(from.length, i + 1 === XXL ? 25 : 26, NAMES[i]!);
        assert.deepEqual(notes, []);
    }
});

test("2XL's body of 168, which its other numbers don't make, is left as printed", () => {
    for (const knitter of [PATTERN, { sts: 18, rows: 25 }, { sts: 12, rows: 17 }]) {
        const found = findResult(XXL, knitter)!;
        const { from } = find(XXL, knitter)!;
        assert.ok(!from.includes(168) && from.filter(n => n === 10).length === 4);
        // The body's part goes on from the body the knitter has.
        const fresh = rescaleSetupRaglan(SIZES[XXL - 1]!, PATTERN, knitter)!;
        assert.equal(found.counts.get(168), raglanCounts(fresh).body);
        assert.ok(!found.counts.has(172));
        assert.deepEqual(found.leftAsPrinted, [TEXT.indexOf("168) sts on your needles")]);
    }
});

test("every size knits out evenly and fits at any likely gauge", () => {
    for (const [i, old] of SIZES.entries()) {
        const was = raglanCounts(old);
        for (let sts = 8; sts <= 40; sts++) for (let rows = Math.round(sts * 1.1); rows <= Math.round(sts * 1.8); rows++) {
            const at = `${NAMES[i]}, ${sts}x${rows}`;
            const r = rescaleSetupRaglan(old, PATTERN, { sts, rows })!;
            const c = raglanCounts(r);
            // Set up, then 8 more stitches each increase round.
            assert.equal(c.castOn, 2 * r.back + r.sleeve + 1 + r.sleeve + 1 + 2 * r.back + 2, at);
            let stitches = c.castOn;
            for (let n = 0; n < r.increaseRounds; n++) stitches += 8;
            assert.equal(stitches, c.total, at);
            assert.equal(2 * c.backHalf + 2 * c.sleeve + c.front + 4, c.total, at);
            // Divide: the sleeves go to rest, the raglan stitches stay with the body.
            assert.equal(2 * c.knitBack + c.knitFront + 2 * r.underarm, c.body, at);
            assert.equal(c.body + 2 * c.sleeve, c.total + 2 * r.underarm, at);
            assert.ok(r.back >= 1 && r.sleeve >= 1 && r.increaseRounds >= 1 && r.underarm >= 2 && r.underarm % 2 === 0, at);
            const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
            // The body within half an underarm step, unless the yoke alone is wider.
            assert.ok(off(c.body, was.body) <= 2 / sts * 10 + 1e-9 || r.underarm === 2, at);
            const isLikely = sts >= 12 && sts <= 24 && rows === Math.round(sts * 1.4);
            if (isLikely) {
                // The sleeve and underarm worst at 2XL, 12x17: 1.8 cm.
                assert.ok(off(c.body, was.body) < 1.6 && off(c.castOn, was.castOn) < 1.7 && off(c.sleeve + r.underarm, was.sleeve + old.underarm) < 1.9, at);
                assert.ok(Math.abs(c.rounds / rows - was.rounds / PATTERN.rows) * 10 < 0.6, at);
            }
        }
    }
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["CO 64 (70, 76", "CO 64 (72, 76"], ["Knit 10 (11, 12", "Knit 10 (12, 12"], ["k 20 (22, 24", "k 20 (24, 24"], ["total of 16 (17, 18", "total of 16 (18, 18"],
        ["32 (34, 36", "32 (36, 36"], ["192 (206, 220", "192 (208, 220"], ["26 (28, 30, 32, 34, 37) sts (Back, left", "26 (29, 30, 32, 34, 37) sts (Back, left"],
        ["Knit 27 (29, 31", "Knit 27 (30, 31"], ["CO 4 (6, 6, 8, 8, 10) sts, knit 54", "CO 4 (8, 6, 8, 8, 10) sts, knit 54"], ["knit 54 (58, 62", "knit 54 (60, 62"],
        ["116 (128, 136", "116 (130, 136"], ["Move the 42 (45, 48", "Move the 42 (46, 48"], ["knit 4 (6, 6, 8, 8, 10 sts", "knit 4 (8, 6, 8, 8, 10 sts"],
        ["between the 4 (6, 6", "between the 4 (8, 6"], ["knit 64 (70, 76", "knit 64 (72, 76"],
        // In another size than the knitter's, on top of 2XL's.
        ["116 (128, 136, 148, 156, 168)", "116 (128, 136, 148, 158, 168)"], ["CO 4 (6, 6, 8, 8, 10) sts, knit 54", "CO 4 (6, 6, 8, 6, 10) sts, knit 54"],
        // Something new.
        ["Place a stm at the beginning of round.", "Place a stm at the beginning of round. Knit 3 rounds."], ["This will be your beginning of round.", "This will be your beginning of round. Knit 5 rounds."],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(2, { sts: 18, rows: 25 }, TEXT.replace(from, to)), null, to);
    }
});

test("one other size whose body isn't what its numbers make is accepted, but nothing more", () => {
    // A setup raglan with 2XL's body made to add up.
    const fixed = TEXT.replace("148, 156, 168)", "148, 156, 172)");
    const S = find(2, { sts: 18, rows: 25 })!;
    assert.equal(find(XXL, { sts: 18, rows: 25 }, fixed)!.from.length, 26);
    for (const [from, to, isAccepted] of [
        ["", "", true],
        // XL's body, but not one of its underarms.
        ["148, 156, 172)", "148, 158, 172)", true], ["CO 4 (6, 6, 8, 8, 10) sts, knit 54", "CO 4 (6, 6, 8, 6, 10) sts, knit 54", false],
        ["CO 4 (6, 6, 8, 8, 10) sts, knit 27", "CO 4 (6, 6, 8, 6, 10) sts, knit 27", false], ["the 4 (6, 6, 8, 8, 10) new", "the 4 (6, 6, 8, 6, 10) new", false],
        // XL's set-up, or two sizes.
        ["19, 20, 22) increase", "19, 21, 22) increase", false], ["234, 248, 270)", "234, 250, 270)", false], ["136, 148, 156, 172)", "136, 150, 158, 172)", false],
        // The knitter's own set-up or underarm.
        ["Knit 27 (29, 31", "Knit 27 (30, 31", false], ["CO 4 (6, 6, 8, 8, 10) sts, knit 54", "CO 4 (8, 6, 8, 8, 10) sts, knit 54", false],
    ] as const) {
        assert.ok(fixed.includes(from), from);
        const found = find(2, { sts: 18, rows: 25 }, fixed.replace(from, to));
        if (isAccepted) assert.deepEqual(found, S, to);
        else assert.equal(found, null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 18, rows: 0 }, { sts: 0, rows: 25 }, { sts: 1800, rows: 25 }, { sts: 18, rows: 2500 }]) assert.equal(find(2, knitter), null);
});

// What's drawn on the page for one size, given its printed cast-on and body.
async function drawn(size: string, knitter: Gauge, castOn: number, body: number) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([3000, 1600]);
    TEXT.split(/(?<=\.) /).forEach((line, n) => page.drawText(line, { x: 40, y: 1550 - 12 * n, size: 6, font }));
    const section = (name: string, source_quote: string, stitch_count: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 });
    const parsed = { stitches_per_4in: 15, rows_per_4in: 21, stitch_count: castOn, sections: { sections: [section("Yoke", "BLOUSE CO", castOn), section("Body", "Dividing for body and sleeves", body)] } };
    const pdf = Buffer.from(await doc.save());
    return stampPattern(pdf, knitter.sts, knitter.rows, 0, size, parsed);
}

test("every number worked out is drawn on the page, and nothing else", async () => {
    for (const knitter of [{ sts: 18, rows: 25 }, { sts: 12, rows: 17 }]) for (const [i, size] of NAMES.entries()) {
        const c = raglanCounts(SIZES[i]!);
        const { stamps } = await drawn(size, knitter, c.castOn, i + 1 === XXL ? 168 : c.body);
        const { from, to } = find(i + 1, knitter)!;
        assert.equal(new Set(stamps.map(s => s.numberOffset)).size, stamps.length, size);
        assert.deepEqual(stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]), from.map((n, j) => [n, to[j]]), `${size} at ${knitter.sts}x${knitter.rows}`);
    }
});

test("2XL's body of 168 is the one number in its part the knitter is told to check", async () => {
    for (const knitter of [{ sts: 18, rows: 25 }, { sts: 12, rows: 17 }]) {
        const { missed, notes } = await drawn("2XL", knitter, 94, 168);
        const inPart = (missed ?? []).filter(m => m.offset > TEXT.indexOf("BLOUSE CO") && m.offset < TEXT.indexOf("NECK I-cord") + 60);
        assert.deepEqual(inPart.map(m => [m.original, m.suggestion]), [["168", null]], `2XL at ${knitter.sts}x${knitter.rows}`);
        assert.deepEqual(notes, []);
    }
});
