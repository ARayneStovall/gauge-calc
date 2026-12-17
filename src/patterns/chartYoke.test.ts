// Round yokes worked from a chart. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAdds, afterRound, chartYokeCounts, rescaleChartYoke, setupAdds, setupRound, type ChartYoke, type ChartYokeShape } from "./chartYoke.js";
import { stampPattern } from "../pipeline/extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { findYoke } from "./yoke.js";

// Lavender Field, shortened.
const TEXT = [
    "YOKE SET UP CO 102 (108, 114, 116, 120) (120, 126, 132, 132) sts with the smaller needles.",
    "Size 1 only Next Round: K all.",
    "Sizes 2, 3 and 6 only Increase Round: *K- (17, 18, -, -) (3, -, -, -), kfb; repeat from * until end. - (6, 6, -, -) (30, -, -, -) sts inc'd, - (114, 120, -, -) (150, -, -, -) sts on needles.",
    "Size 4 only Increase Round: *(K11, kfb) x 2, k10, kfb; repeat from * until 11 sts remain, k10, kfb. 10 sts inc'd, 126 sts on needles.",
    "Size 5 only Increase Round: *(K6, kfb) x 2, k5, kfb; repeat from * until end. 18 sts inc'd, 138 sts on needles.",
    "Size 7 only Increase Round: *K3, kfb, k2, kfb; repeat from * until end. 36 sts inc'd, 162 sts on needles.",
    "Size 8 only Increase Round: *(K2, kfb) x 6, k3, kfb; repeat from * until end. 42 sts inc'd, 174 sts on needles.",
    "Size 9 only Increase Round: *(K1, kfb, k2, kfb) x 4, k1, kfb; repeat from * until end. 54 sts inc'd, 186 sts on needles.",
    "YOKE All sizes resume: There are now 102 (114, 120, 126, 138) (150, 162, 174, 186) sts on needles. Start working as instructed on the Yoke chart. The chart repeats 17 (19, 20, 21, 23) (25, 27, 29, 31) times on each round. At the end of the chart there are 255 (285, 300, 315, 345) (375, 405, 435, 465) sts on needles. Change to larger needles and knit 1 round on all sts. Lavender field - T-shirt | No. 2573-262-3675 | © Hobbii 2026 |  hobbii-pattern-sku:2573-262-3675 Powered by TCPDF (www.tcpdf.org)",
    "Sizes 1, 4, 5, 6 and 7 only Increase Round: K12 (-, -, 3, 12) (7, 0, -, -), *m1L, k9 (-, -, 8, 9) ( 8, 9, -, -); repeat from * until end. 27 (-, -, 39, 37) (47, 45, -, -) sts inc'd, 282 (-, -, 354, 382) (422, 450, -, -) sts on needles.",
    "Size 2 only Increase round: K15, m1L, *k13, m1L, k14, m1L; repeat from * until end. 21 sts inc'd, 306sts on needles.",
    "Size 3 only Increase round: K1, *k11, m1L, k12, m1L; repeat from * until end. 26 sts inc'd, 326 sts on needles.",
    "Size 8 only Increase round: K10, m1L, *k8, m1L, k9, m1L; repeat from * until end. 51 sts inc'd, 486 sts on needles.",
    "Size 9 only Increase round: K9, m1L, *k10, m1L, k9, m1L; repeat from * until end. 49 sts inc'd, 514 sts on needles.",
    "All sizes resume Work in Stockinette stitch until the yoke measures 26 (26, 26, 26, 26) (27, 27, 27, 27) cm / 10.25 (10.25, 10.25, 10.25, 10.25) (10.75, 10.75, 10.75, 10.75) inches from the cast on edge.",
    "SEPARATE BODY AND SLEEVES Next Round: K37 (42, 46, 51, 55) (60, 64, 69, 74), put the next 66 (68, 70, 74, 80) (90, 96, 104, 108) sts on hold for the right sleeve, CO 6 (6, 8, 8, 10) (10, 12, 12, 12) sts for underarm, k75 (85, 93, 103, 111) (121, 129, 139, 149), put the next 66 (68, 70, 74, 80) (90, 96, 104, 108) sts on hold for the left sleeve, CO 6 (6, 8, 8, 10) (10, 12, 12, 12) sts for underarm, k until end. The BOR marker is now at the center back. Continue working in the round. (162 (182, 202, 222, 242) (262, 282, 302, 322) sts on needles for the body)",
    "SHORT-ROW SHAPING FOR THE BACK Work 1 round of Stockinette stitch.",
    "Short-row 1 (RS): K37 (42, 46, 51, 55) (60, 64, 69, 74), turn the work.",
    "Short-row 2 (WS): Sl1 wyif and yo at the same time, purl to BOR, sm, p38 (43, 47, 52, 56) (61, 65, 70, 75), turn the work.",
    "Short-row 3 (RS): Sl1 wyif and yo at the same time, pull the yarn as above, knit to BOR, sm, knit until the next stitch pair, work the stitch pair as k2tog, k2, turn the work.",
    "Short-row 4 (WS): Sl1 wyif and yo at the same time, pull the yarn as above, purl to BOR, sm, purl until the next stitch pair, work the stitch pair as p2tog, p2, turn the work. Repeat Short-rows 3-4 another 2 (2, 3, 3, 4) (4, 4, 4, 4) times.",
    "Short-row 5 (RS): Sl1 wyif and yo at the same time, pull the yarn as above, knit to BOR. Next Round: Resume working in the round. Work in Stockinette stitch and work the remaining stitch pairs as k2tog at the same time.",
    "BODY Work in Stockinette stitch until the body measures 25 (25, 25, 25, 28) (28, 28, 28, 30) cm / 9.75 (9.75, 9.75, 9.75, 11) (11, 11, 11, 11.75)” from the underarm, or 3 cm / 1.25” less than the desired length. HEM Ribbing Round: *K1 tbl, p1; repeat from * until end.",
    "SLEEVES Take the stitches held for the left sleeve back on your larger needles. Starting at the middle of the underarm CO edge and pick up and knit 3 (3, 4, 4, 5) (5, 6, 6, 6) sts along the side of the CO edge, then pick up and knit 1 st in the gap between the underarm CO edge and the sleeve. K the sleeve sts, then pick up and knit 1 st in the gap between the sleeve and the underarm CO edge and 3 (3, 4, 4, 5) (5, 6, 6, 6) sts along the second half of the underarm CO edge. Pm for BOR and continue working in the round. (74 (76, 80, 84, 92) (102, 110, 118, 122) sts on needles for the sleeve) Work 3 rounds in Stockinette stitch.",
    "Sleeve Decrease Round: K1, k2tog, k until 3 sts rem, ssk, k1. (2 sts dec'd, 72 (74, 78, 82, 90) (100, 108, 116, 120) sts on needles)",
    "Repeat the Sleeve Decrease Round every 3 cm / 1.25” another 1 (1, 1, 1, 1) (1, 2, 2, 2) times. (70 (72, 76, 80, 88) (98, 106, 114, 118) sts on needles) Work in Stockinette stitch until the sleeve measures 6 (6, 8, 8, 8) (8, 10, 10, 10) cm / 2.25 (2.25, 3.25, 3.25, 3.2) (3.25, 4, 4, 4)” from the underarm, or 2 cm / 0.75” less than the desired sleeve length. CUFFS Change to smaller needles. Work ribbing on all stitches: Ribbing Round: *K1 tbl, p1; repeat from * until end. Continue as established until the cuff measures 2 cm / 0.75” or the desired length for the sleeve. Work the second sleeve accordingly.",
    "NECKBAND Using the smaller needles and starting at the middle of the back neck, pick up and knit 102 (108, 114, 116, 120) (120, 126, 132, 132) sts (=1 st per cast on stitch).",
].join(" ");
const PATTERN = { sts: 21, rows: 30 };
const SIZES = ([
    ["none", [], 102, 17, "each", [12, 9, 27], 66, 75, 6, 2, 1, 2.25],
    ["each", [17, 6], 108, 19, "ledPair", [15, 13, 14, 21], 68, 85, 6, 2, 1, 2.25],
    ["each", [18, 6], 114, 20, "pair", [1, 11, 12, 26], 70, 93, 8, 3, 1, 3.25],
    ["groupEnd", [11, 2, 10, 11, 10, 10], 116, 21, "each", [3, 8, 39], 74, 103, 8, 3, 1, 3.25],
    ["group", [6, 2, 5, 18], 120, 23, "each", [12, 9, 37], 80, 111, 10, 4, 1, 3.2],
    ["each", [3, 30], 120, 25, "each", [7, 8, 47], 90, 121, 10, 4, 1, 3.25],
    ["pair", [3, 2, 36], 126, 27, "each", [0, 9, 45], 96, 129, 12, 4, 2, 4],
    ["group", [2, 6, 3, 42], 132, 29, "ledPair", [10, 8, 9, 51], 104, 139, 12, 4, 2, 4],
    ["pairs", [1, 2, 4, 1, 54], 132, 31, "ledPair", [9, 10, 9, 49], 108, 149, 12, 4, 2, 4],
] as Array<[ChartYokeShape["setup"], number[], number, number, ChartYokeShape["after"], number[], number, number, number, number, number, number]>)
    .map(([setupShape, setup, castOn, repeats, afterShape, after, sleeve, front, underarm, shortRepeats, decreases, length]) => ({
        shape: { setup: setupShape, after: afterShape }, length: { length, every: 1.25 },
        old: { castOn, setup, repeats, after, sleeve, front, underarm, shortRepeats, plainRounds: 3, decreases } satisfies ChartYoke,
    }));

function findResult(size: number, knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: size, totalSizes: 9, labels: [], matchedLabel: null } };
    return findYoke(context, [], PATTERN, knitter);
}

function find(size: number, knitter: Gauge, patternText = TEXT) {
    const found = findResult(size, knitter, patternText);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { from: placed.map(p => p.from), to: placed.map(p => p.to), notes: found.notes.map(note => note.text) };
}

test("matches the approved stamps for size 3 at 24x32", () => {
    const { to, notes } = find(3, { sts: 24, rows: 32 })!;
    assert.deepEqual(to, [130, 64, 2, 132, 132, 22, 330, 0, 7, 8, 44, 374, 53, 80, 8, 107, 80, 8, 230, 53, 54, 3, 4, 4, 90, 3, 88, 1, 86, 130]);
    assert.deepEqual(notes, []);
});

test("matches the approved gauge table", () => {
    // Cast on, first increase round, repeats, after the chart, second increase
    // round, total, front, sleeve, underarm, body, sleeve picked up, cuff.
    for (const [sts, rows, ...expected] of [
        [21, 30, 114, 18, 6, 20, 300, 1, 11, 12, 26, 326, 93, 70, 8, 202, 80, 76],
        [16, 22, 88, 10, 8, 16, 240, 0, 40, 40, 6, 246, 71, 52, 6, 154, 60, 56],
        [18, 24, 96, 7, 12, 18, 270, 0, 27, 27, 10, 280, 80, 60, 6, 172, 68, 64],
        [20, 28, 108, 8, 12, 20, 300, 0, 37, 38, 8, 308, 88, 66, 8, 192, 76, 72],
        [22, 30, 118, 58, 2, 20, 300, 1, 6, 7, 46, 346, 99, 74, 8, 214, 84, 80],
        [24, 32, 130, 64, 2, 22, 330, 0, 7, 8, 44, 374, 107, 80, 8, 230, 90, 86],
        [26, 36, 142, 70, 2, 24, 360, 3, 8, 9, 42, 402, 115, 86, 10, 250, 98, 94],
        [28, 38, 152, 37, 4, 26, 390, 0, 7, 8, 52, 442, 125, 96, 10, 270, 108, 102],
    ] as Array<[number, number, ...number[]]>) {
        const { old, shape, length } = SIZES[2]!;
        const y = rescaleChartYoke(old, shape, length, PATTERN, { sts, rows })!;
        const c = chartYokeCounts(y);
        assert.deepEqual([y.castOn, ...y.setup, y.repeats, c.end, ...y.after, c.total, y.front, y.sleeve, y.underarm, c.body, c.top, c.cuff], expected, `${sts}x${rows}`);
    }
});

test("at the pattern's stitch gauge only its own mistakes are put right", () => {
    for (let size = 1; size <= 9; size++) {
        const { from, to, notes } = find(size, PATTERN)!;
        // Sizes 7 to 9 print a cuff two stitches over what the decreases leave.
        const expected = [...from];
        if (size >= 7) expected[expected.length - 2]! -= 2;
        assert.deepEqual(to, expected, `size ${size}`);
        // Size 6's round makes 46 increases, not 47.
        assert.deepEqual(notes, size === 6 ? ["then m1L once more"] : []);
    }
    assert.equal(afterAdds("each", [7, 8, 47], 375), 46);
    // More rows only change what's counted in rows.
    const { old, shape, length } = SIZES[4]!;
    assert.deepEqual(rescaleChartYoke(old, shape, length, PATTERN, { sts: 21, rows: 40 }), { ...old, shortRepeats: 6, plainRounds: 4 });
    // At another gauge size 6's numbers work without the note.
    assert.deepEqual(find(6, { sts: 24, rows: 32 })!.notes, []);
});

// A round knit one stitch at a time, as it's written. Returns the stitches on
// the needles afterwards, or fails if the last repeat doesn't come out even.
function knit(stitches: number, first: string[], repeat: string[], last: string[] = []): number {
    let left = stitches, made = 0;
    const work = (steps: string[]) => {
        for (const step of steps) {
            if (step === "m1L") made++;
            else if (step === "kfb") { left--; made += 2; }
            else { left -= Number(step); made += Number(step); }
            assert.ok(left >= 0, "ran out of stitches");
        }
    };
    const uses = last.reduce((sum, step) => sum + (step === "kfb" ? 1 : Number(step)), 0);
    work(first);
    while (left > uses) work(repeat);
    assert.equal(left, uses);
    work(last);
    assert.equal(left, 0);
    return made;
}
const times = (n: number, steps: string[]) => Array.from({ length: n }, () => steps).flat();

test("every size's rounds come out even and the sweater adds up at any likely gauge", () => {
    for (const [i, { old, shape, length }] of SIZES.entries()) {
        for (let sts = 16; sts <= 30; sts++) {
            // Its misprinted round is the note's job at this gauge.
            if (sts === 21 && i === 5) continue;
            for (let rows = Math.round(sts * 1.25); rows <= Math.round(sts * 1.6); rows += 2) {
                const at = `size ${i + 1}, ${sts}x${rows}`;
                const y = rescaleChartYoke(old, shape, length, PATTERN, { sts, rows })!;
                assert.ok(y, at);
                const c = chartYokeCounts(y), was = chartYokeCounts(old);
                const [a, b, n, d, e] = y.setup.map(String);
                const before = {
                    none: () => knit(y.castOn, [], ["1"]),
                    each: () => knit(y.castOn, [], [a!, "kfb"]),
                    pair: () => knit(y.castOn, [], [a!, "kfb", b!, "kfb"]),
                    group: () => knit(y.castOn, [], [...times(Number(b), [a!, "kfb"]), n!, "kfb"]),
                    groupEnd: () => { assert.equal(Number(d), Number(e) + 1, at); return knit(y.castOn, [], [...times(Number(b), [a!, "kfb"]), n!, "kfb"], [e!, "kfb"]); },
                    pairs: () => knit(y.castOn, [], [...times(Number(n), [a!, "kfb", b!, "kfb"]), d!, "kfb"]),
                }[shape.setup]();
                assert.equal(before, 6 * y.repeats, at);
                const [lead, one, two] = y.after.map(String);
                const total = {
                    each: () => knit(c.end, [lead!], ["m1L", one!]),
                    pair: () => knit(c.end, [lead!], [one!, "m1L", two!, "m1L"]),
                    ledPair: () => knit(c.end, [lead!, "m1L"], [one!, "m1L", two!, "m1L"]),
                }[shape.after]();
                assert.equal(total, c.total, at);
                assert.equal(c.total, 2 * (y.front + y.sleeve), at);
                assert.equal(c.total - c.end, y.after.at(-1), at);
                // Rib all the way around, and half an underarm on each side.
                for (const even of [y.castOn, c.body, c.cuff, y.underarm]) assert.equal(even % 2, 0, at);
                assert.equal(c.half + c.otherHalf, y.front, at);
                assert.ok(y.decreases >= 1 && 0.4 + y.decreases * 1.25 <= length.length, at);
                const off = (count: number, printed: number) => Math.abs(count / sts - printed / 21) * 4;
                assert.ok(off(c.body, was.body) < 0.7 && off(c.top, was.top) < 0.4 && off(y.underarm, old.underarm) < 0.6 && off(y.castOn, old.castOn) < 1.8 && off(c.end, was.end) < 5.1, at);
            }
        }
    }
});

test("increase rounds that can't come out even aren't used", () => {
    assert.deepEqual(setupRound("each", 130, 2)!.numbers, [64, 2]);
    assert.equal(setupRound("each", 130, 8), null);
    assert.equal(setupRound("pair", 126, 35), null);
    assert.equal(setupRound("none", 102, 6), null);
    // Two at a time can't add an odd number, and one more than that can't be even.
    assert.equal(afterRound("pair", 345, 27), null);
    assert.equal(afterRound("ledPair", 330, 44), null);
    assert.ok(Number.isNaN(setupAdds("each", [17, 6], 110)));
    assert.equal(setupAdds("pairs", [1, 2, 4, 1, 54], 132), 54);
});

test("a chart that's deeper than the yoke gets a note", () => {
    assert.deepEqual(find(3, { sts: 16, rows: 22 })!.notes, ["the chart makes it about 10.7 inches at your gauge"]);
    assert.deepEqual(find(3, { sts: 18, rows: 24 })!.notes, []);
    const [note] = findResult(3, { sts: 16, rows: 22 })!.notes;
    assert.ok(TEXT.slice(0, note!.offset).endsWith("10.25 (10.25, "));
    // Size 6 can need both.
    assert.equal(find(6, { sts: 21, rows: 20 })!.notes.length, 2);
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["CO 102 (108, 114", "CO 102 (108, 116"], ["*K- (17, 18", "*K- (17, 19"], ["repeats 17 (19, 20", "repeats 17 (19, 21"], ["K1, *k11, m1L, k12", "K1, *k11, m1L, k13"], ["26 sts inc'd", "28 sts inc'd"],
        ["k75 (85, 93", "k75 (85, 95"], ["(162 (182, 202", "(162 (182, 204"], ["p38 (43, 47", "p38 (43, 46"], ["(70 (72, 76", "(70 (72, 74"], ["Work 1 round of", "Work 8 rounds of"], ["every 3 cm", "every 5 cm"],
        // In another size than the knitter's.
        ["45, -, -) sts inc'd", "44, -, -) sts inc'd"], ["(K2, kfb) x 6", "(K2, kfb) x 5"], ["until 11 sts remain", "until 12 sts remain"],
        ["All sizes resume Work in Stockinette", "All sizes resume Work 12 rounds in Stockinette"],
        // Around the increase rounds.
        ["Size 1 only Next", "Work 8 rounds in ribbing. Size 1 only Next"], ["knit 1 round on all sts.", "knit 1 round on all sts. Work 8 more rounds."],
        ["Sizes 1, 4, 5, 6 and 7 only", "Work 8 rounds. Sizes 1, 4, 5, 6 and 7 only"], ["YOKE All sizes resume:", "YOKE All sizes resume: Work 8 rounds."],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find(3, { sts: 24, rows: 32 }, TEXT.replace(from, to)), null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 24, rows: 0 }, { sts: 0, rows: 32 }, { sts: 240, rows: 32 }, { sts: 24, rows: 3200 }]) assert.equal(find(3, knitter), null);
});

test("the general rules leave the sweater alone, and a second piece keeps its own counts", () => {
    const text = TEXT + " COWL CO 102 (108, 114, 116, 120) (120, 126, 132, 132) sts. Work 20 rounds.";
    const found = findResult(3, { sts: 24, rows: 32 }, text)!;
    const cowl = text.indexOf("COWL");
    assert.ok(found.placed.every(p => p.offset < cowl));
    assert.ok(found.settled!.every(s => s.end < cowl) && found.countsWithin!.end < cowl);
});

// Prints the text a sentence to a line and stamps it for one size.
async function stampText(size: number, knitter: Gauge) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([3000, 1200]);
    `SIZES 1 (2, 3, 4, 5) (6, 7, 8, 9). ${TEXT}`.split(/(?<=\.) /).forEach((line, i) => page.drawText(line, { x: 40, y: 1150 - 15 * i, size: 6, font }));
    const section = (name: string, source_quote: string, stitch_count: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 });
    const parsed = { stitches_per_4in: PATTERN.sts, rows_per_4in: PATTERN.rows, stitch_count: SIZES[size - 1]!.old.castOn, sections: { sections: [section("YOKE SET UP", "YOKE SET UP CO", SIZES[size - 1]!.old.castOn)] } };
    const { stamps } = await stampPattern(Buffer.from(await doc.save()), knitter.sts, knitter.rows, 0, String(size), parsed);
    return stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [Number(s.originalNumber), s.rescaledNumber]);
}

test("every number worked out is drawn on the page, even over a printed 0", async () => {
    for (let size = 1; size <= 9; size++) {
        const { from, to } = find(size, { sts: 24, rows: 32 })!;
        assert.deepEqual(await stampText(size, { sts: 24, rows: 32 }), from.map((n, i) => [n, to[i]]), `size ${size}`);
    }
    // Size 7 starts its second increase round with K0.
    assert.ok((await stampText(7, { sts: 24, rows: 32 })).some(([from, to]) => from === 0 && to === 2));
});

test("the cuff's count is found by the number that's printed", () => {
    for (const [size, printed] of [[3, 76], [7, 106], [8, 114], [9, 118]] as const) {
        const { placed, counts } = findResult(size, { sts: 24, rows: 32 })!;
        const cuff = placed.filter(p => p.from === printed).at(-1)!;
        assert.equal(counts.get(printed), cuff.to, `size ${size}`);
    }
});
