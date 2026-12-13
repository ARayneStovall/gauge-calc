// Hats closed with a square crown. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crownFor, readHatCrown } from "./hatCrown.js";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";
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
    assert.equal(find({ sts: 24, rows: 0 }), null);
});

test("the general rules leave the rest of the hat alone", () => {
    const { settled } = readHatCrown({ patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: null }, PATTERN, { sts: 24, rows: 32 })!;
    const [{ start, end }] = settled as [{ start: number; end: number }];
    assert.equal(TEXT.slice(start, start + 6), "92 sts");
    assert.equal(TEXT.slice(end), " stitches. Weave in ends.");
});
