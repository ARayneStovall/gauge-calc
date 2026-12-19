// Hats closed with a square crown. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "../pipeline/extractStampText.js";
import { readHatCrown, readRib } from "./hatCrown.js";
import { crownFor } from "../rules/techniques/crown.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { findYoke } from "./yoke.js";

// My Baker's Hat, shortened.
const TEXT =
    'Gauge 20 sts & 27 rounds / 4" in stockinette. Adult: 7.5" tall. Instructions: CO 92 sts, PM, and join for working in the round. ' +
    'Brim: [k1, p1] around for 3". Knit 1 round. [p1, k1] around for 2". Body: Knit around until hat measures 8.5" from cast-on edge. ' +
    "Decrease: Set-up round: [k1, k2tog, k18, ssk, PM] around. (8 sts dec) Markers now separate the crown into 4 equal sections. " +
    "Round 1: Knit around, slipping markers as you come to them. Round 2: [SM, k1, k2tog, knit to 2 sts before marker, ssk] around. (8 sts dec) " +
    'Repeat Rounds 1 & 2 until 12 sts remain. Finishing: Cut yarn, leaving an 8" tail, and thread through the remaining 12 stitches. Weave in ends.';
const PATTERN = { sts: 20, rows: 27 };

function find(knitter: Gauge, patternText = TEXT, pattern = PATTERN) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: null };
    const found = findYoke(context, [92, 92, 12], pattern, knitter);
    return found && found.placed.map(p => {
        assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
        return p.to;
    });
}

// Works the rounds as written, until no section has the stitches for another.
function knitCrown(castOn: number, plain: number): number {
    const worked = 1 + 2 + plain + 2;
    assert.equal(castOn % worked, 0, `${castOn} isn't whole sections of ${worked}`);
    const sections = castOn / worked;
    let section = worked - 2;
    while (section >= 1 + 2 + 2) section -= 2;
    return sections * section;
}

test("matches the approved table", () => {
    for (const [sts, rows, castOn, plain, left] of [
        [24, 32, 112, 23, 16], [16, 22, 72, 13, 16], [18, 24, 84, 16, 12], [21, 29, 96, 19, 16], [22, 31, 100, 20, 12], [26, 36, 120, 25, 16],
    ] as const) {
        assert.deepEqual(find({ sts, rows }), [castOn, plain, left, left], `${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's gauge", () => {
    assert.deepEqual(find(PATTERN), [92, 18, 12, 12]);
});

test("the crown closes at any gauge, and the hat fits", () => {
    for (let sts = 8; sts <= 40; sts += 0.5) {
        const [castOn, plain, left, remaining] = find({ sts, rows: 28 }) as [number, number, number, number];
        assert.equal(knitCrown(castOn, plain), left, `${sts}`);
        assert.equal(remaining, left);
        assert.equal(castOn % 4, 0);
        // Never more than half a step of 4 stitches off.
        assert.ok(Math.abs(castOn - 92 * sts / 20) <= 2, `${sts}`);
    }
});

test("sections too small to decrease have no crown", () => {
    assert.deepEqual(crownFor(28, 4), { castOn: 28, sections: 4, plain: 2, left: 12 });
    assert.equal(crownFor(24, 4), null);
    assert.equal(crownFor(90, 4), null);
    assert.equal(find({ sts: 4, rows: 28 }), null);
});

test("the cast-on fits the rib as well as the crown", () => {
    // Five sections have to be an even number of stitches for a k1, p1 rib.
    const text = TEXT.replace("CO 92", "CO 100").replace("k18", "k15").replaceAll("8 sts dec", "10 sts dec").replaceAll("12 st", "20 st");
    assert.deepEqual(find(PATTERN, text), [100, 15, 20, 20]);
    assert.deepEqual(find({ sts: 21, rows: 28 }, text), [110, 17, 20, 20]);
    const wide = TEXT.replace("[k1, p1]", "[k5, p5]");
    assert.equal(find({ sts: 24, rows: 32 }, wide), null);
});

test("ribs are read however they're written", () => {
    for (const [text, stitches] of [
        ["[k2, p2] around", 4], ["*k2, p2* around", 4], ["*k2, p2; rep from * to end", 4], ["[k2, p2] to end", 4], ["(k1, p1) around", 2], ["k1p1 rib", 2], ["Knit 2, purl 2 around", 4],
        ["2x2 rib", 4], ["[k3, p1, k1, p1] around", 6], ["[k1, p1] around, then [k2, p1] around", 6],
        ["Knit every round for 3 inches", 1], ["work in rib", null], ["[k2tog, yo] around", null], ["purl every other stitch", null],
        ["Knit around until hat measures 8.5\" from cast-on edge. Purl 1 round. Slip marker and repeat this round.", 1],
        ["Work chart A (12-st repeat) around", null], ["(k2tog, yo, k4) around", null], ["a multiple of 12", null], ["C4F, k4 around", null], ["[k1, sl1] around", null],
        ["[k1, p1] around, then work 3x3 twisted rib", null], ["[k2, p2, yo, k2tog] around", null], ["[k1, p1tbl] around", null], ["[k2, p2tog] around", null], ["CO 84 (92) sts", null],
    ] as const) assert.equal(readRib(text), stitches, text);
    // 96 stitches in six sections: 102 wouldn't fit a k2, p2 rib.
    for (const rib of ["[k2, p2] around", "*k2, p2* around", "[k2, p2] to end"]) {
        const text = TEXT.replace("CO 92", "CO 96").replace("k18", "k11").replaceAll("8 sts dec", "12 sts dec").replaceAll(/12 (sts remain|stitches)/g, "24 $1")
            .replace("[k1, p1] around", rib).replace("[p1, k1] around", rib);
        assert.deepEqual(find({ sts: 21, rows: 28 }, text), [96, 11, 24, 24], rib);
    }
});

test("a hat that can't come out close to its size is left alone", () => {
    // k3, p2 and four sections only share multiples of 20: 120 for 110 is 1.8" big.
    const text = TEXT.replace("CO 92", "CO 100").replace("k18", "k20").replace("[k1, p1]", "[k3, p2]").replace("[p1, k1]", "[p3, k2]");
    assert.deepEqual(find(PATTERN, text), [100, 20, 12, 12]);
    assert.equal(find({ sts: 22, rows: 30 }, text), null);
});

test("stitch totals along the way change too", () => {
    const knitter = { sts: 24, rows: 32 };
    const setUp = TEXT.replace("(8 sts dec) Markers", "(84 sts) Markers");
    assert.deepEqual(find(knitter, setUp), [112, 23, 16, 104, 16]);
    assert.deepEqual(find(knitter, setUp.replace("(84 sts)", "(84)")), [112, 23, 16, 104, 16]);
    assert.deepEqual(find(knitter, TEXT.replace("(8 sts dec) Repeat", "76 stitches remain. Repeat")), [112, 23, 16, 96, 16]);
    assert.deepEqual(find(knitter, TEXT.replace("Body: Knit", "Body (92 sts): Knit")), [112, 23, 16, 112, 16]);
    // Not a total this crown ever has.
    assert.equal(find(knitter, setUp.replace("(84 sts)", "(80 sts)")), null);
    assert.equal(find(knitter, TEXT.replace("Body: Knit", "Increase to 96 sts. Body: Knit")), null);
});

test("a needle size that looks like two sizes doesn't get in the way", () => {
    const patternText = `US size 7/8 needles. ${TEXT}`;
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: { position: 2, totalSizes: 2, labels: ["7", "8"], matchedLabel: null } };
    assert.deepEqual(findYoke(context, [92, 12], PATTERN, { sts: 24, rows: 32 })!.placed.map(p => p.to), [112, 23, 16, 16]);
});

test("another piece after the hat is left alone", () => {
    const plainEnd = TEXT.replace("remaining 12 stitches", "remaining stitches");
    for (const after of [" Mittens: thread through remaining 8 sts.", " Mittens: CO 40 sts. Thread through the remaining 12 sts.", " Mittens: CO 40 (44) sts. Thread through the remaining 12 sts.", " Mittens: Cast on 40. Thread through the remaining 12 sts."]) {
        assert.deepEqual(find({ sts: 24, rows: 32 }, plainEnd + after), [112, 23, 16], after);
        assert.deepEqual(find({ sts: 24, rows: 32 }, TEXT + after), [112, 23, 16, 16], after);
    }
});

test("a hat needs no row gauge", () => {
    assert.deepEqual(find({ sts: 24, rows: 32 }, TEXT, { sts: 20, rows: 0 }), [112, 23, 16, 16]);
    assert.equal(find({ sts: 0, rows: 32 }), null);
});

test("a hat with lace, cables or a chart is left to the general rules", () => {
    const body = "Knit around until hat measures";
    for (const stitch of ["Work chart A (12-st repeat) around", "(k2tog, yo, k4) around", "[k4, C4F] around", "work 3x3 twisted rib"]) {
        assert.equal(find({ sts: 24, rows: 32 }, TEXT.replace(body, `${stitch} until hat measures`)), null, stitch);
    }
});

test("stitches can be spelled out", () => {
    assert.deepEqual(find({ sts: 24, rows: 32 }, TEXT.replaceAll(/\bsts\b/g, "stitches")), [112, 23, 16, 16]);
});

// Prints the text a sentence to a line and stamps it at 24x32.
async function stampText(text: string, sections: object[]) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([900, 800]);
    text.split(/(?<=\.) /).forEach((line, i) => page.drawText(line, { x: 40, y: 700 - 20 * i, size: 8, font }));
    const parsed = { stitches_per_4in: 20, rows_per_4in: 27, stitch_count: 92, sections: { sections } };
    const { stamps } = await stampPattern(Buffer.from(await doc.save()), 24, 32, 0, "S", parsed);
    return stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [s.originalNumber, s.rescaledNumber]);
}
const section = (name: string, source_quote: string, stitch_count: number, row_count = 0) => ({ name, source_quote, stitch_count, row_count, repeat_multiple: 1, row_repeat_multiple: 1 });

test("rounds in the brim and body are still rescaled", async () => {
    const text = TEXT.replace('Knit around until hat measures 8.5" from cast-on edge', "Knit 30 rounds");
    const stamps = await stampText(text, [section("Brim", "Brim: [k1, p1] around", 92), section("Body", "Body: Knit 30 rounds", 92, 30), section("Decrease", "Decrease: Set-up round", 12)]);
    assert.deepEqual(stamps, [["92", 112], ["30", 36], ["18", 23], ["12", 16], ["12", 16]]);
});

test("a second piece keeps its own counts", async () => {
    const hat = [["92", 112], ["18", 23], ["12", 16], ["12", 16]];
    const sections = [section("Brim", "Brim: [k1, p1] around", 92), section("Decrease", "Decrease: Set-up round", 12)];
    for (const castOn of ["CO 40 sts", "CO 40 (44) sts"]) {
        const text = `${TEXT} Mittens: ${castOn}. Work until 12 sts remain.`;
        assert.deepEqual(await stampText(text, [...sections, section("Mittens", "Mittens: CO 40", 12)]), [...hat, ["12", 14]], castOn);
        // The parser can miss the mittens, which leaves them in the hat's last section.
        assert.deepEqual(await stampText(text, sections), hat, castOn);
    }
});

test("a swatch before the hat isn't its cast-on", () => {
    assert.deepEqual(find({ sts: 24, rows: 32 }, `CO 30 sts for a swatch. ${TEXT}`), [112, 23, 16, 16]);
});

test("the last line doesn't have to repeat the count", () => {
    assert.deepEqual(find({ sts: 24, rows: 32 }, TEXT.replace("remaining 12 stitches", "remaining stitches")), [112, 23, 16]);
});

test("numbers that don't add up are left to the general rules", () => {
    for (const [from, to] of [
        ["CO 92", "CO 96"], ["k18", "k17"], ["until 12", "until 16"], ["until 12", "until 8"], ["remaining 12", "remaining 8"], ["(8 sts dec) Markers", "(4 sts dec) Markers"],
        ["knit to 2 sts before marker, ssk", "knit to marker"], ["k2tog, k18, ssk", "k18"], ["CO 92 sts", "CO 92 (100) sts"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find({ sts: 24, rows: 32 }, TEXT.replace(from, to)), null, to);
    }
});

test("the general rules leave the rest of the crown alone", () => {
    const { settled } = readHatCrown({ patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: null }, PATTERN, { sts: 24, rows: 32 })!;
    const [{ start, end }] = settled as [{ start: number; end: number }];
    assert.equal(TEXT.slice(start, start + 6), "[k1, k");
    assert.equal(TEXT.slice(end), TEXT.slice(TEXT.indexOf(" sts remain")));
});
