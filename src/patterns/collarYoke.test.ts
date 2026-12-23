// Cardigans picked up from a garter collar. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { collarYokeCounts, pickUpRate, rescaleCollarYoke } from "./collarYoke.js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { findItemStamps } from "../pipeline/itemStamps.js";
import { stampPattern } from "../pipeline/extractStampText.js";
import type { StampDiagnostic } from "../pipeline/results.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { Placements, type Gauge } from "./placements.js";
import { findYoke } from "./yoke.js";

// A collar-yoke cardigan, shortened: seven child sizes, then adult XS to 6XL.
const EDGES = "8 (8, 10, 10, 12, 12, 12,  12, 12, 14, 14, 14, 14, 16, 16, 16, 16, 16, 16) sts at each garter edge";
const START = "[74 (84, 90, 98, 102, 106, 106,  106, 106, 120, 128, 126, 126, 130, 138, 144, 152, 156, 156) total sts";
const SLEEVE_START = "p14 (16, 16, 18, 18, 18, 18,  18, 18, 20, 22, 22, 22, 20, 22, 22, 22, 22, 20)";
const HALF_UNDERARM = "2 (2, 3, 3, 3, 4, 4,  4, 4, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8)";
const TEXT =
    "collar: cast on 10 (10, 12, 12, 14, 14, 14,  14, 14, 16, 16, 16, 16, 18, 18, 18, 18, 18, 18) sts provisionally. " +
    "Work rows 1-2 a total of 39 (46, 48, 48, 48, 50, 50, 50, 50, 57, 62, 61, 61, 57, 62, 66, 68, 70, 70) times; this creates the same number of garter ridges. " +
    "This is a total of 79 (93, 97, 97, 97, 101, 101,  101, 101, 115, 125, 123, 123, 115, 125, 133, 137, 141, 141) rows worked. " +
    "yoke: pick up and knit  a total of 52 (62, 64, 72, 72, 76, 76,  76, 76, 86, 94, 92, 92, 92, 100, 106, 114, 118, 118) sts along the edge of the collar. " +
    "This is a rate of approximately 2 (2, 2, 3, 3, 3, 3,  3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5) sts in every 3 (3, 3, 4, 4, 4, 4,  4, 4, 4, 4, 4, 4, 5, 5, 5, 6, 6, 6) rows. " +
    `${START}, ${EDGES}, 58 (68, 70, 78, 78, 82, 82,  82, 82, 92, 100, 98, 98, 98, 106, 112, 120, 124, 124) sts in between] ` +
    `Set-up row: p3, PM,  (front) ${SLEEVE_START}, PM,  (sleeve) p24 (30, 32, 36, 36, 40, 40,  40, 40, 46, 50, 48, 48, 52, 56, 62, 70, 74, 78), PM,  (back) ${SLEEVE_START}, PM,  (sleeve) p3, knit to end  (garter edge) ${START}] ` +
    "Row 3: [ 10 sts inc - 2 at each raglan marker, and 1 at each neckline ] Work rows 1-4 a total of 3 (3, 3, 3, 4, 4, 5,  4, 5, 5, 5, 6, 7, 6, 7, 8, 9, 8, 6) times. " +
    `[128 (138, 144, 152, 174, 178, 196,  178, 196, 210, 218, 234, 252, 238, 264, 288, 314, 300, 264) total sts, ${EDGES}, 12 (12, 12, 12, 15, 15, 18,  15, 18, 18, 18, 21, 24, 21, 24, 27, 30, 27, 21) sts at each front, ` +
    "26 (28, 28, 30, 34, 34, 38,  34, 38, 40, 42, 46, 50, 44, 50, 54, 58, 54, 44) sts at each sleeve, and 36 (42, 44, 48, 52, 56, 60,  56, 60, 66, 70, 72, 76, 76, 84, 94, 106, 106, 102) at back] " +
    "Child sizes: proceed to separate sleeves and body. Adult sizes: Row 5 (RS): knit to end [ 8 sts inc - 2 at each raglan marker ] Row 8 (WS): knit to end Work rows 5-8 a total of  1 (1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 5)  times. " +
    "[212 (230, 244, 252, 268, 286, 306, 332, 356, 382, 402, 434)  total sts, 12 (12, 14, 14, 14, 14, 16, 16, 16, 16, 16, 16)  sts at each garter edge, 20 (23, 23, 23, 26, 29, 31, 34, 37, 40, 42, 46)  sts at each front, " +
    "42 (46, 48, 50, 54, 58, 60, 66, 70, 74, 78, 84)  sts at each sleeve, and  64 (68, 74, 78, 80, 84, 92, 100, 110, 122, 130, 142)  at back] " +
    "Knit to marker  (left front), place the next 26 (28, 28, 30, 34, 34, 38,  42, 46, 48, 50, 54, 58, 60, 66, 70, 74, 78, 84) sts on hold  (left sleeve), " +
    "cast on 4 (4, 6, 6, 6, 8, 8,  8, 8, 8, 8, 10, 10, 12, 12, 14, 14, 16, 16) using backwards loop method  (left underarm), knit 36 (42, 44, 48, 52, 56, 60,  64, 68, 74, 78, 80, 84, 92, 100, 110, 122, 130, 142) sts  (back). " +
    "There are 84 (90, 100, 104, 118, 126, 136,  144, 154, 164, 168, 180, 190, 210, 224, 244, 262, 278, 298) body sts on the needles. " +
    "body: Work rows 1-4 a total of 2 (4, 3, 6, 3, 5, 5,  3, 3, 6, 6, 5, 5, 5, 5)  times. [88 (98, 106, 116, 124, 136, 146,  150, 160, 176, 180, 190, 200, 220, 234) sts] " +
    "3XL (4XL, 5XL, 6XL): Work rows 1-2 a total of  7 (10, 13, 15) times. [258 (282, 304, 328)  sts] " +
    `sleeves: pick up and knit ${HALF_UNDERARM} sts, knit around the held stitches, pick up and knit a further ${HALF_UNDERARM} sts at underarm, then join for working in the round. [30 (32, 34, 36, 40, 42, 46,  50, 54, 56, 58, 64, 68, 72, 78, 84, 88, 94, 100) sts] ` +
    "Work in the round  until sleeve measures 2 (3, 3, 5, 5, 6, 6,  6, 6, 6, 5, 5, 5, 5, 5, 5, 5, 4, 4)” from underarm. Decrease round: k1, ssk, k2tog, k1 [2 sts dec] Knit 6 (6, 6, 6, 7, 7, 8,  8, 8, 8, 8, 5, 5, 5, 5, 5, 4, 4, 4) rounds. Work these 7 (7, 7, 7, 8, 8, 9,  9, 9, 9, 9, 6, 6, 6, 6, 6, 5, 5, 5) rounds " +
    "a total of 2 (2, 2, 2, 3, 3, 4,  5, 6, 6, 7, 10, 11, 11, 11, 12, 14, 15, 14) times. [26 (28, 30, 32, 34, 36, 38,  40, 42, 44, 44, 44, 46, 50, 56, 60, 60, 64, 72) sts] " +
    "Work until sleeve measures 4.5 (5.5, 5.5, 7.5, 9, 10, 12,  14, 15, 15, 16, 16, 17, 17, 17, 17, 17, 17, 17) from underarm. " +
    "XL (XXL, 3XL, 4XL, 5XL, 6XL) cuff decrease: [k23 (5, 3, 3, 2, 2), k2tog] around [48 (48, 48, 48, 48, 54)  sts] Bind off all stitches loosely.";
const PATTERN = { sts: 18, rows: 24 };
const S = 9;
const COVERED = 13;

function find(position: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position, totalSizes: 19, labels: [], matchedLabel: null } };
    const found = findYoke(context, [], PATTERN, knitter);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes, settled: found.settled! };
}

test("size S matches the approved stamps at 20x28", () => {
    assert.deepEqual(find(S, { sts: 20, rows: 28 })!.to, [
        16, 58, 117, 84, 5, 7, 118, 14, 90, 20, 44, 20, 118, 6, 226, 14, 21, 44, 68,
        1, 260, 14, 26, 52, 76, 52, 8, 76, 172, 3, 178, 4, 4, 60, 8, 9, 7, 46,
    ]);
});

test("size S matches the approved gauge tables", () => {
    // Collar, pick-up, rows 1-4, rows 5-8, yoke total, underarm, full body,
    // sleeve, decreases, every, cuff, neck.
    for (const [sts, rows, expected] of [
        [18, 24, [14, 76, 5, 1, 230, 8, 160, 54, 6, 9, 42, 3]],
        [16, 20, [12, 68, 4, 1, 200, 8, 142, 48, 5, 9, 38, 3]],
        [18, 28, [14, 76, 7, 0, 232, 8, 162, 54, 6, 10, 42, 3]],
        [20, 24, [16, 84, 4, 2, 258, 8, 176, 60, 7, 7, 46, 3]],
        [20, 28, [16, 84, 6, 1, 260, 8, 178, 60, 7, 9, 46, 3]],
        [22, 28, [18, 92, 5, 2, 288, 8, 196, 66, 7, 9, 52, 4]],
        [22, 31, [18, 92, 7, 1, 290, 8, 196, 66, 7, 10, 52, 3]],
        [22, 36, [18, 90, 9, 0, 290, 8, 198, 66, 7, 11, 52, 4]],
        [24, 32, [18, 102, 7, 1, 300, 12, 212, 72, 8, 9, 56, 4]],
    ] as Array<[number, number, number[]]>) {
        const { to, notes } = find(S, { sts, rows })!;
        assert.deepEqual([0, 3, 13, 19, 20, 26, 30, 33, 36, 35, 37, 29].map(i => to[i]), expected, `${sts}x${rows}`);
        assert.deepEqual(notes, expected[3] === 0 ? [{ offset: TEXT.indexOf("Adult sizes: Row 5"), text: "skip rows 5-8", needed: true }] : []);
    }
});

test("nothing changes at the pattern's gauge, in any covered size", () => {
    for (let position = 1; position <= COVERED; position++) {
        const { from, to, notes } = find(position, PATTERN)!;
        assert.deepEqual(to, from);
        // Child sizes don't work rows 5-8.
        assert.equal(to.length, position <= 7 ? 32 : 38);
        assert.deepEqual(notes, []);
    }
});

test("sizes with a separate cuff decrease are left to the general rules", () => {
    for (let position = COVERED + 1; position <= 19; position++) assert.equal(find(position, { sts: 20, rows: 28 }), null);
});

test("child sizes never get rows 5-8, or a note about them", () => {
    for (const knitter of [{ sts: 22, rows: 28 }, { sts: 18, rows: 28 }, { sts: 22, rows: 36 }]) {
        for (let position = 1; position <= 7; position++) {
            const { to, notes } = find(position, knitter)!;
            assert.equal(to.length, 32);
            assert.deepEqual(notes, []);
        }
    }
});

test("every size stays close to the pattern's measurements", () => {
    // Inches of sleeve for the decreases, from the two lengths in the text.
    const room = [2.5, 2.5, 2.5, 2.5, 4, 4, 6, 8, 9, 9, 11, 11, 12];
    for (let position = 1; position <= COVERED; position++) {
        const child = position <= 7;
        // Where the front, sleeve, underarm, full body, sleeve with its
        // underarm and cuff are, with the furthest each may be off.
        const at: Array<[number, number]> = child ? [[16, 0.85], [19, 0.95], [20, 0.95], [24, 1], [27, 0.5], [31, 0.5]] : [[22, 0.85], [25, 0.95], [26, 0.95], [30, 1], [33, 0.5], [37, 0.5]];
        const cuff = at[5]![0];
        for (let sts = 14; sts <= 26; sts++) {
            for (const rows of [1.2, 1.33, 1.45, 1.6].map(n => Math.round(sts * n))) {
                const { from, to } = find(position, { sts, rows })!;
                for (const [i, most] of at) assert.ok(Math.abs(to[i]! / sts - from[i]! / PATTERN.sts) * 4 < most, `size ${position}, ${sts}x${rows}, ${from[i]} to ${to[i]}`);
                // The neck edge: closer at everyday gauges than at unusual ones.
                const usual = sts >= 16 && sts <= 22 && rows / sts >= 1.25 && rows / sts <= 1.45;
                assert.ok(Math.abs(to[3]! / sts - from[3]! / PATTERN.sts) * 4 < (usual ? 0.75 : 1.05), `size ${position}, ${sts}x${rows} neck edge, ${from[3]} to ${to[3]}`);
                const repeats = (counts: number[]) => counts[13]! + (child ? 0 : counts[19]!);
                assert.ok(Math.abs(4 * repeats(to) / rows - 4 * repeats(from) / PATTERN.rows) * 4 < 0.75, `size ${position}, ${sts}x${rows}`);
                assert.ok(to.every((n, i) => n > 0 || (!child && i === 19)));
                const decreases = (counts: number[], gauge: number) => counts[cuff - 1]! * counts[cuff - 2]! / gauge * 4;
                assert.ok(decreases(to, rows) <= Math.max(room[position - 1]!, decreases(from, PATTERN.rows)) + 0.251, `size ${position}, ${sts}x${rows} decreases`);
                // Following the rate picks up about the number it says to.
                assert.ok(Math.abs(to[4]! / to[5]! * to[2]! - to[3]!) <= 3.001, `size ${position}, ${sts}x${rows} rate`);
            }
        }
    }
});

test("a mistyped gauge is left to the general rules, not searched", () => {
    assert.ok(find(S, { sts: 20, rows: 200 }));
    for (const rows of [201, 280, 5000, 1e9]) assert.equal(find(S, { sts: 20, rows }), null);
    assert.equal(find(S, { sts: 2000, rows: 28 }), null);
});

test("rows 5-8 are kept unless the yoke would be too far off", () => {
    const old = { collar: 14, ridges: 50, sleeveStart: 18, backStart: 40, slow: 5, fast: 1, underarm: 8, neck: 3, decreases: 6, every: 9, decreaseLength: 9 };
    assert.equal(rescaleCollarYoke(old, PATTERN, { sts: 22, rows: 31 })!.fast, 1);
    assert.equal(rescaleCollarYoke(old, PATTERN, { sts: 16, rows: 26 })!.fast, 1);
    // Unless the page has no room to say so.
    assert.equal(rescaleCollarYoke(old, PATTERN, { sts: 18, rows: 28 }, true)!.fast, 1);
    assert.equal(rescaleCollarYoke(old, PATTERN, { sts: 18, rows: 28 })!.fast, 0);
    assert.equal(rescaleCollarYoke(old, PATTERN, { sts: 20, rows: 0 }), null);
    assert.deepEqual(collarYokeCounts(old).end, { front: 23, sleeve: 46, back: 68, total: 230 });
});

test("the note to skip rows 5-8 comes before them", () => {
    const noteAt = (text: string) => find(S, { sts: 18, rows: 28 }, text)!.notes.map(note => text.slice(note.offset, note.offset + 10));
    assert.deepEqual(noteAt(TEXT), ["Adult size"]);
    assert.deepEqual(noteAt(TEXT.replace("Adult sizes: Row 5", "Row 5")), ["Row 5 (RS)"]);
    // With the rows not written out, it stays by their number of times.
    assert.deepEqual(noteAt(TEXT.replace(/Adult sizes: Row 5.*?(?=Work rows 5-8)/, "")), ["1, 1, 1, 1"]);
});

test("rows 5-8 are kept when leaving them out wouldn't help", () => {
    // Size SM at 22x35 starts its back on 54 either way.
    const { to, notes } = find(10, { sts: 22, rows: 35 })!;
    assert.deepEqual([to[10], to[19]], [54, 1]);
    assert.deepEqual(notes, []);
});

test("the neck edge adds up, not just its parts", () => {
    // 6-8 yrs at 16x20 was 1.6" too long, and 6-12 mo 1.3" too short.
    for (const [position, printed] of [[6, 76], [2, 62]] as const) {
        const { from, to } = find(position, { sts: 16, rows: 20 })!;
        assert.equal(from[3], printed);
        assert.ok(Math.abs(to[3]! / 16 - printed / 18) * 4 < 0.75, `${to[3]}`);
    }
});

// The pattern on one page, with `margin` left above and below the text.
async function stampOnPage(margin: number) {
    const size = 6;
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const sizes = "sizing: 0-6 mo (6-12 mo, 1-2 yrs, 2-4 yrs, 4-6 yrs, 6-8 yrs, 8-10 yrs, Adult XS, S, SM, M, ML, L, XL, XXL, 3XL, 4XL, 5XL, 6XL). ";
    const lines: string[] = [""];
    for (const word of (sizes + TEXT.replaceAll("\u201d", '"')).split(/\s+/)) {
        const longer = `${lines.at(-1)} ${word}`.trim();
        if (font.widthOfTextAtSize(longer, size) > 500) lines.push(word);
        else lines[lines.length - 1] = longer;
    }
    // Page numbers and the like in the outer 8% aren't read as the pattern, so
    // the page is cropped to the text afterwards.
    const height = 1000;
    const page = doc.addPage([540, height]);
    const top = 800;
    const step = size * 1.1;
    lines.forEach((line, i) => page.drawText(line, { x: 20, y: top - step * i, size, font }));
    const bottom = top - step * (lines.length - 1);
    page.setCropBox(0, bottom - 2 - margin, 540, top + size + 2 + margin - (bottom - 2 - margin));
    const parsed = { stitches_per_4in: 18, rows_per_4in: 24, sections: { sections: [{ name: "collar", stitch_count: 14, row_count: 0, repeat_multiple: 1, source_quote: "collar:" }] } };
    return stampPattern(Buffer.from(await doc.save()), 18, 28, 0, "S", parsed);
}

test("a 0 always comes with its note, or rows 5-8 are kept", async () => {
    const timesOf = (stamps: StampDiagnostic[]) => stamps.filter(s => s.originalNumber === "1").map(s => s.rescaledNumber);
    const roomy = await stampOnPage(150);
    assert.deepEqual(timesOf(roomy.stamps), [0]);
    assert.deepEqual(roomy.notes.map(n => n.text), ["skip rows 5-8"]);
    const full = await stampOnPage(0);
    assert.deepEqual(timesOf(full.stamps), [1]);
    assert.deepEqual(full.notes, []);
    assert.equal(full.stamps.length, 38);
});

test("sleeve decreases only get closer when there's no room for them", () => {
    const old = { collar: 14, ridges: 50, sleeveStart: 18, backStart: 40, slow: 5, fast: 1, underarm: 8, neck: 3, decreases: 6, every: 9, decreaseLength: 9 };
    const every = (decreaseLength: number) => rescaleCollarYoke({ ...old, decreaseLength }, PATTERN, { sts: 20, rows: 24 })!.every;
    assert.equal(every(9), 7);
    assert.equal(every(10), 8);
    // With no length given, it's the length of the pattern's own decreases.
    assert.equal(every(0), 7);
});

test("the pick-up rate is the simplest that comes close", () => {
    assert.deepEqual(pickUpRate(76, 101), [3, 4]);
    assert.deepEqual(pickUpRate(84, 117), [5, 7]);
    assert.deepEqual(pickUpRate(100, 101), [1, 1]);
    // "1 in every 1" would pick up 7 too many.
    const [count, every] = pickUpRate(122, 129);
    assert.ok(Math.abs(count / every * 129 - 122) <= 3, `${count} in ${every}`);
});

test("numbers that don't add up in a covered size are left to the general rules", () => {
    for (const [from, to] of [
        ["(230, 244", "(232, 244"], ["(62, 64, 72", "(62, 66, 72"], ["[26 (28, 30", "[26 (28, 32"], ["79 (93", "79 (94"], ["4 (4, 6, 6, 6, 8", "4 (4, 6, 6, 8, 8"],
        ["(left front), place", "place"], ["using backwards loop method", "sts"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(S, { sts: 20, rows: 28 }, TEXT.replace(from, to)), null, to);
    }
});

test("the general rules leave the whole cardigan alone", () => {
    const [{ start, end }] = find(S, { sts: 20, rows: 28 })!.settled as [{ start: number; end: number }];
    assert.ok(TEXT.slice(start).startsWith("10 (10"));
    assert.ok(TEXT.slice(end).startsWith("Bind off"));
});

test("a placed number is only stamped as 0 when it counts times", () => {
    const text = "Work rows 5-8 a total of 1 (1, 2) times.";
    const offset = text.indexOf("(1") + 1;
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null };
    const stamps = (canBeZero: boolean) => findItemStamps([{ ptrnCnt: 0, knitterCnt: 0, repeatMultiple: 1, sectionName: "", sectionIndex: 0, type: "placed", numStsPtrn: 1, precomputedRescaled: 0, offset, canBeZero }], text, 0, new Map(), context).map(s => [s.index, s.rescaled]);
    assert.deepEqual(stamps(true), [[offset, 0]]);
    assert.deepEqual(stamps(false), []);

    const placements = new Placements();
    placements.addTimes({ value: 1, offset }, 1, 0);
    assert.deepEqual([placements.ok, placements.placed], [true, [{ offset, from: 1, to: 0, canBeZero: true }]]);
    placements.add({ value: 1, offset }, 1, 0);
    assert.equal(placements.ok, false);
});
