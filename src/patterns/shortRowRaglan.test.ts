// Raglans with short rows at the back neck. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractPatternText } from "../pipeline/pdfText.js";
import { stampPattern } from "../pipeline/extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { cuffMade, raglanCounts, rescaleShortRowRaglan, type RaglanShape, type ShortRowRaglan } from "./shortRowRaglan.js";
import { findYoke } from "./yoke.js";

// Real Easy Raglan, shortened.
const FOOTER = "Real Easy Raglan V1.2 | Designed by Emily Bolduan © Maker Maker 2021";
const TEXT = [
    "Sizes: XS (S, SM, M, L, XL, XXL) To Fit Bust: 74 (80, 86, 94, 103, 110, 118) cm.",
    "Collar Using smaller 40cm needles, cast on 92 (96, 100, 104, 108, 110, 114) sts and join to work in the round* making sure to not twist your stitches. R1: [k1, p1] repeat to end. Repeat this row until ribbing measures 4cm from cast on edge, or desired length.",
    "Yoke Change to larger needles in 80-100cm circular length.",
    "Setup Round: k17 (18, 18, 19, 20, 20, 21) for half of back, place marker, k12 (12, 13, 13, 14, 14, 15) for left sleeve, pm, k34 (36, 37, 39, 40, 41, 42) for front, pm, k12 (12, 13, 13, 14, 14, 15) for right sleeve, pm, k17 (18, 19, 20, 20, 21, 21) for half of back, ending at CB marker.",
    "One round worked. You should have 1 marker to indicate Center Back/beginning of round, and 4 markers for the raglan lines.",
    FOOTER, "Short Rows (optional) We will now work short rows to raise the back neck slightly.",
    "R1 (left RS): [Knit to 2 sts before marker, kfb, k1, sm, kfb] twice, k3, turn. (4 sts increased) R2 (left WS): Work 1 DS, purl to CB marker, do not turn.",
    "R3 (right WS): [Purl to 2 sts before marker, pfb, p1, sm, pfb] twice, p3, turn. (4 sts increased) R4 (right RS): Work 1 DS, knit to CB marker, do not turn.",
    "R5 (left RS): [Knit to 2 sts before marker, kfb, k1, sm, kfb] twice, k to ds from previous row, knit the ds like a k2tog, k3, turn. (4 sts increased) R6 (left WS): Work same as R2.",
    "R7 (right WS): [Purl to 2 sts before marker, pfb, p1, sm, pfb] twice, p to ds from previous row, purl the ds like a p2tog, p3, turn. (4 sts increased) R8 (right RS): Work same as R4.",
    "Repeat rows R5 to R8 2 (2, 2, 3, 3, 3, 4) more times. You will now resume working in the round. 124 (128, 132, 144, 148, 150, 162) total stitches Raglan Increases",
    "R1: [Knit to 2 sts before marker, kfb, k1, sm, kfb] four times, knit to CB marker. (8 sts increased) R2: Knit to end of round, slipping raglan markers.",
    "Repeat these two rounds until you have 268 (288, 308, 328, 340, 358, 378) stitches. [56 (60, 65, 69, 72, 76, 81) for each sleeve, 78 (84, 89, 95, 98, 103, 108) for both front and back] Now you will increase on the body stitches only.",
    "R1: [Knit to 2 sts before marker, kfb, k1, sm, knit to marker, sm, kfb] twice, knit to CB marker. (4 sts increased) R2: Knit to end of round, slipping raglan markers.",
    "Work these two rounds a total of 1 (1, 2, 3, 5, 6, 6) times, or until you have 272 (292, 316, 340, 360, 382, 402) stitches. [56 (60, 65, 69, 72, 76, 81) for each sleeve, 80 (86, 93, 101, 108, 115, 120) for both front and back]",
    "Next: Knit to end of round, slipping raglan markers. Repeat this round until the yoke measures 20 (22, 24, 26, 27, 28, 30) cm, measured from cast on at center back.",
    FOOTER, "Next: [Knit to marker, rm, slip next 56 (60, 65, 69, 72, 76, 81) sleeve stitches onto scrap yarn, using backwards loop method cast on 8 sts onto right needle, rm] twice, knit to end. 176 (188, 202, 218, 232, 246, 256) body stitches.",
    "Body Next: Knit to end. Repeat this round until the body measures 24 (26, 27, 29, 32, 35, 37) cm from armhole, or 6cm less than desired length. Next: [k1, p1] repeat to end. Repeat this row until ribbing measures 6cm, or desired length. Sleeves Use short 23cm or 30cm circular needles.",
    "Setup: With 4mm needles, transfer 56 (60, 65, 69, 72, 76, 81) held sleeve stitches to needle. Join yarn and knit across these stitches, then pick up and knit 2 sts in the gap between the right needle and the underarm cast on on the body, then pick up and knit 4 stitches along the underarm cast on.",
    "Place a new beginning-of-round marker on your needle, and pick up the remaining 4 stitches along the underarm cast on, plus an additional 2 stitches in the gap before the left needle. Join for working in the round and knit to beginning-of-round marker.",
    "(12* stitches picked up) *2 stitches picked up in the first corner, 8 stitches cast on to match the body, and 2 stitches from the 2nd corner. You have increased 12 stitches in total. The 4 total stitches picked up for the corners will be decreased in the following rounds.",
    "R1: k3, ssk, k to 5sts before marker, k2tog, k to end. R2: k to end. Repeat R1 once more (4 sts decreased) Sizes SM, M and XXL: k1, k2tog, k to end. (1 st decreased) All sizes: knit one more round. 64 (68, 72, 76, 80, 84, 88) sleeve stitches.",
    "Sleeve Decreases Decrease: k1, k2tog, k to last 3 sts, ssk, k1. (2 sts decreased) Knit 4 more plain rounds. Continue working Decrease round every 5th round 7 (7, 7, 8, 8, 9, 9) more times, until 48 (52, 56, 58, 62, 64, 68) sts remain.",
    "Knit without decreasing until sleeve measures 32 (34, 36, 38, 40, 40, 40) cm from underarm, or 6cm less than desired length Cuff Instructions are written per garment size.",
    "Size XS: [k4, k2tog] to end. (8 sts decreased) Size S: [k5, k2tog, k4, k2tog] to end. (8 sts decreased) Size SM: [k5, k2tog] to end. (8 sts decreased)",
    "Size M: [k4, k2tog] 4 times, k3, k2tog, [k4, k2tog] 4 times, k3, k2tog. (10 sts decreased) Size L: [k4, k2tog] 4 times, k5, k2tog, [k4, k2tog] 4 times, k5, k2tog. (10 sts decreased)",
    "Size XL: [k6, k2tog] to end. (8 sts decreased) Size XXL: [k4, k2tog, k4, k2tog, k3, k2tog] to end. (12 sts decreased) 40 (44, 48, 48, 52, 56, 56) sleeve stitches. Change to smaller needles. Next: [k1, p1] repeat to end.",
    "Repeat this row until ribbing measures 6cm, or desired length.",
].join(" ");
const PATTERN = { sts: 20, rows: 27 };
const NAMES = ["XS", "S", "SM", "M", "L", "XL", "XXL"];
const SIZES = ([
    [12, 34, 2, 18, 1, 7, "each", [4], 0], [12, 36, 2, 20, 1, 7, "two", [5, 4], 0], [13, 37, 2, 22, 2, 7, "each", [5], 1], [13, 39, 3, 23, 3, 8, "halves", [4, 4, 3], 1],
    [14, 40, 3, 24, 5, 8, "halves", [4, 4, 5], 0], [14, 41, 3, 26, 6, 9, "each", [6], 0], [15, 42, 4, 27, 6, 9, "three", [4, 4, 3], 1],
] as Array<[number, number, number, number, number, number, RaglanShape["cuff"], number[], 0 | 1]>)
    .map(([sleeve, front, shortRepeats, raglan, bodyOnly, decreases, cuff, numbers, extra]) => ({
        shape: { cuff, extra }, old: { sleeve, front, shortRepeats, raglan, bodyOnly, underarm: 8, decreases, every: 5, cuff: numbers } satisfies ShortRowRaglan,
    }));

function findResult(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 7, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const found = findResult(size, knitter, patternText);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes.map(note => note.text) };
}

test("matches the approved stamps for size SM at 24x32", () => {
    const { to, notes } = find(3, { sts: 24, rows: 32 })!;
    assert.deepEqual(to, [120, 22, 15, 45, 15, 23, 3, 160, 368, 77, 107, 2, 376, 77, 111, 77, 10, 242, 77, 5, 5, 14, 10, 14, 4, 6, 86, 4, 5, 9, 66, 9, 6, 60]);
    assert.deepEqual(notes, []);
});

test("matches the approved gauge table", () => {
    for (const [sts, rows, ...expected] of [
        [20, 27, 100, 13, 37, 2, 132, 308, 65, 89, 2, 316, 93, 8, 202, 72, 7, 5, 56, 5, 48],
        [16, 22, 78, 10, 29, 1, 102, 246, 52, 71, 2, 254, 75, 6, 162, 57, 5, 5, 45, 7, 40],
        [18, 24, 90, 12, 33, 2, 122, 274, 58, 79, 2, 282, 83, 8, 182, 65, 7, 4, 49, 5, 42],
        [20, 30, 100, 13, 37, 2, 132, 308, 65, 89, 2, 316, 93, 8, 202, 72, 7, 6, 56, 5, 48],
        [22, 30, 110, 14, 41, 2, 142, 342, 72, 99, 2, 350, 103, 8, 222, 79, 7, 6, 63, 5, 54],
        [24, 32, 120, 15, 45, 3, 160, 368, 77, 107, 2, 376, 111, 10, 242, 86, 9, 5, 66, 9, 60],
        [26, 36, 128, 17, 47, 3, 168, 400, 85, 115, 3, 412, 121, 10, 262, 94, 10, 5, 72, 7, 64],
        [28, 38, 140, 18, 52, 4, 188, 428, 90, 124, 3, 440, 130, 12, 284, 101, 11, 5, 77, 5, 66],
    ] as Array<[number, number, ...number[]]>) {
        const { old, shape } = SIZES[2]!;
        const r = rescaleShortRowRaglan(old, shape, PATTERN, { sts, rows })!;
        const c = raglanCounts(r, shape);
        assert.deepEqual([c.castOn, r.sleeve, r.front, r.shortRepeats, c.afterShortRows, c.raglanTotal, c.sleeve, c.front, r.bodyOnly, c.total, c.widest, r.underarm, c.body, c.top, r.decreases, r.every, c.wrist, ...r.cuff, c.afterCuff], expected, `${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's own gauge", () => {
    for (let size = 1; size <= 7; size++) {
        const { from, to } = find(size, PATTERN)!;
        assert.deepEqual(to, from, `size ${NAMES[size - 1]}`);
        assert.deepEqual(rescaleShortRowRaglan(SIZES[size - 1]!.old, SIZES[size - 1]!.shape, PATTERN, PATTERN), SIZES[size - 1]!.old);
    }
});

// The stitches between the markers: half the back, sleeve, front, sleeve, half
// the back. Works a round or short row that increases at some of the markers.
function increase(parts: number[], markers: number[], sleeves = true): void {
    for (const m of markers) for (const i of [m, m + 1]) if (sleeves || i % 2 === 0) parts[i]!++;
}

test("every size knits out evenly and fits at any likely gauge", () => {
    for (const [i, { old, shape }] of SIZES.entries()) {
        const was = raglanCounts(old, shape);
        for (let sts = 8; sts <= 40; sts++) for (let rows = Math.round(sts * 1.2); rows <= Math.round(sts * 1.5); rows += 2) {
            const at = `${NAMES[i]}, ${sts}x${rows}`;
            const r = rescaleShortRowRaglan(old, shape, PATTERN, { sts, rows })!;
            const isLikely = sts >= 16 && sts <= 28;
            // Very bulky yarn can't always get close.
            if (!r && sts < 9) continue;
            assert.ok(r, at);
            const c = raglanCounts(r, shape);
            const parts = [c.backStart, r.sleeve, r.front, r.sleeve, c.backEnd];
            const total = () => parts.reduce((sum, n) => sum + n, 0);
            assert.equal(total(), c.castOn, at);
            // Each set of short rows turns this far past the marker on the front.
            let turned = 0;
            for (let set = 0; set < r.shortRepeats + 2; set++) {
                increase(parts, [0, 1]);
                increase(parts, [3, 2]);
                turned = set === 0 ? 2 + 3 : turned + 1 + 3;
            }
            assert.equal(total(), c.afterShortRows, at);
            assert.ok((parts[2]! - 2 * turned) / sts * 10 >= 2, at);
            while (total() < c.raglanTotal) increase(parts, [0, 1, 2, 3]);
            assert.deepEqual([total(), parts[1], parts[3], parts[2], parts[0]! + parts[4]!], [c.raglanTotal, c.sleeve, c.sleeve, c.front, c.front], at);
            for (let n = 0; n < r.bodyOnly; n++) increase(parts, [0, 1, 2, 3], false);
            assert.deepEqual([total(), parts[2], parts[0]! + parts[4]!], [c.total, c.widest, c.widest], at);
            assert.equal(parts[0]! + parts[2]! + parts[4]! + 2 * r.underarm, c.body, at);
            // Picked up from both sides of the underarm, then four and any extra lost.
            assert.equal(2 * (c.half + 2), c.pickedUp, at);
            let sleeve = c.sleeve + c.pickedUp - 4 - shape.extra;
            assert.equal(sleeve, c.top, at);
            for (let n = 0; n <= r.decreases; n++) sleeve -= 2;
            assert.equal(sleeve, c.wrist, at);
            assert.equal(cuffMade(shape.cuff, r.cuff, sleeve), c.afterCuff, at);
            for (const even of [c.castOn, c.body, c.afterCuff!]) assert.equal(even % 2, 0, at);
            assert.ok(r.every >= 4 && r.every <= 20 && r.cuff.every(n => n >= 2), at);
            const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
            assert.ok(off(c.body, was.body) <= 3.001 && off(c.top, was.top) <= 2.001 && off(c.castOn, was.castOn) <= 5.001, at);
            if (isLikely) assert.ok(off(c.body, was.body) < 1.1 && off(c.top, was.top) < 0.8 && off(r.underarm, 8) < 1.1 && off(c.afterCuff!, was.afterCuff!) < 2.1 && off(c.castOn, was.castOn) < 3.4, at);
            // The decreases fit in the sleeve.
            assert.ok((r.decreases + 1) * r.every / rows * 10 < 30, at);
        }
    }
});

test("with bulky yarn the last short rows may not be worked again", () => {
    const { old, shape } = SIZES[0]!;
    const r = rescaleShortRowRaglan(old, shape, PATTERN, { sts: 10, rows: 12 })!;
    assert.equal(r.shortRepeats, 0);
    // 50 cm around the neck, where the pattern has 46.
    assert.equal(raglanCounts(r, shape).castOn, 50);
    const { from, to } = find(1, { sts: 10, rows: 12 })!;
    assert.deepEqual([from[6], to[6]], [2, 0]);
});

test("a sweater that can't be made to fit is left to the general rules", () => {
    assert.equal(find(1, { sts: 8, rows: 8 }), null);
    // However odd the gauge, nothing is let through that's far off.
    for (const { old, shape } of SIZES) for (let sts = 8; sts <= 40; sts += 4) for (const ratio of [0.6, 0.8, 1, 1.1, 1.6, 2]) {
        const r = rescaleShortRowRaglan(old, shape, PATTERN, { sts, rows: Math.round(sts * ratio) });
        if (!r) continue;
        const c = raglanCounts(r, shape), was = raglanCounts(old, shape);
        const off = (count: number, printed: number) => Math.abs(count / sts - printed / PATTERN.sts) * 10;
        assert.ok(off(c.castOn, was.castOn) <= 5.001 && off(c.body, was.body) <= 3.001 && off(c.top, was.top) <= 2.001, `${sts} x ${ratio}`);
    }
});

test("a cuff's round has to use up every stitch", () => {
    assert.equal(cuffMade("each", [5], 56), 48);
    assert.equal(cuffMade("two", [5, 4], 52), 44);
    assert.equal(cuffMade("halves", [4, 4, 3], 58), 48);
    assert.equal(cuffMade("three", [4, 4, 3], 68), 56);
    assert.equal(cuffMade("each", [5], 57), null);
    assert.equal(cuffMade("halves", [4, 4, 3], 116), null);
});

test("a yoke well past the length it's meant to measure gets a note", () => {
    assert.deepEqual(NAMES.filter((_, i) => find(i + 1, PATTERN)!.notes.length), ["L", "XL", "XXL"]);
    assert.deepEqual(find(5, PATTERN)!.notes, ["the increases make it about 29.6 cm at your gauge"]);
    const [note] = findResult(5, PATTERN)!.notes;
    assert.ok(TEXT.slice(0, note!.offset).endsWith("yoke measures 20 (22, 24, 26, "));
    // It goes in the margin if there's no room by the number.
    assert.equal(note!.needed, true);
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["cast on 92 (96, 100", "cast on 92 (96, 102"], ["R8 2 (2, 2", "R8 2 (2, 3"], ["268 (288, 308", "268 (288, 310"], ["a total of 1 (1, 2", "a total of 1 (1, 3"], ["cast on 8 sts", "cast on 10 sts"],
        ["remaining 4 stitches", "remaining 5 stitches"], ["k3, ssk", "k4, ssk"], ["Knit 4 more", "Knit 5 more"], ["Size SM: [k5", "Size SM: [k6"], ["twice, k3, turn", "twice, k4, turn"],
        // In another size than the knitter's.
        ["Size L: [k4, k2tog] 4 times", "Size L: [k4, k2tog] 5 times"], ["(12 sts decreased) 40", "(10 sts decreased) 40"], ["Sizes SM, M and XXL: k1", "Sizes SM and M: k1"],
        // Something new.
        ["One round worked.", "Work 6 rounds."], ["Body Next: Knit to end.", "Body Next: Knit 10 rounds."], ["Instructions are written", "Knit 3 rounds. Instructions are written"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(3, { sts: 24, rows: 32 }, TEXT.replace(from, to)), null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 24, rows: 0 }, { sts: 0, rows: 32 }, { sts: 240, rows: 32 }, { sts: 24, rows: 3200 }]) assert.equal(find(3, knitter), null);
});

test("every number worked out is drawn on the page, and nothing else", async () => {
    // XS at the second has "0 more times".
    for (const knitter of [{ sts: 24, rows: 32 }, { sts: 10, rows: 12 }]) for (const [i, size] of NAMES.entries()) {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const other = await doc.embedFont(StandardFonts.HelveticaOblique);
        const page = doc.addPage([3000, 1600]);
        TEXT.split(/(?<=\.) /).forEach((line, n) => {
            // The PDF has XL's first "76" as "7" and then "6, 81)". Another font
            // keeps the two from being read as one.
            const split = line.includes("78 (84, 89") ? line.indexOf("76") + 1 : line.length;
            page.drawText(line.slice(0, split), { x: 40, y: 1550 - 15 * n, size: 6, font });
            if (split < line.length) page.drawText(line.slice(split), { x: 40 + font.widthOfTextAtSize(line.slice(0, split), 6) + 0.3, y: 1550 - 15 * n, size: 6, font: other });
        });
        const section = (name: string, source_quote: string, stitch_count: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 });
        const c = raglanCounts(SIZES[i]!.old, SIZES[i]!.shape);
        const parsed = { stitches_per_4in: 20, rows_per_4in: 27, stitch_count: c.castOn, sections: { sections: [section("Collar", "Collar Using smaller", c.castOn), section("Cuff", "Cuff Instructions are", c.afterCuff!)] } };
        const pdf = Buffer.from(await doc.save());
        const { pageTextInfoArrays } = await extractPatternText(pdf);
        assert.ok(pageTextInfoArrays.flat().some(item => item.text.startsWith("6, 81) for each sleeve, 78")));
        const { stamps } = await stampPattern(pdf, knitter.sts, knitter.rows, 0, size, parsed);
        const { from, to } = find(i + 1, knitter)!;
        assert.equal(new Set(stamps.map(s => s.numberOffset)).size, stamps.length, size);
        assert.deepEqual(stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]), from.map((n, j) => [n, to[j]]), size);
    }
});
