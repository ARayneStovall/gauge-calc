import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "../types.js";
import { readBottomUpBody, readStitchRepeat } from "./body.js";
import { classifyConstruction } from "./construction.js";
import { readSplitBody as readLegacySplitBody } from "../patterns/splitBody.js";

const PATTERN: Gauge = { sts: 20, rows: 28 };
const LEGACY_TEXT =
    "Body: Cast on 104 (120) sts. Repeat from round 1 to round 4 a total of 10 (12) times. Round 5: *yo, k4* repeat. " +
    "Place a marker after the 52nd and 60th sts. Place the 52 (60) back sts on a stitch wire. " +
    "There are now 46 (54) sts. Repeat from row 9 to row 12 a total of 6 (7) times. " +
    "Pick up and knit 104 (120) sts along the lower edge. Round 1: *P 3 (3), k1* repeat. Repeat row 1 a total of 3 times.";
const GENERAL_TEXT =
    "Body: Cast on 104 (120) stitches. Work rounds 1 through 4 for 10 (12) times. Round 5: *k4, yo* repeat. " +
    "Place a marker after the 52nd and 60th stitches. Put 52 (60) stitches on hold for the back. " +
    "Leaving 46 (54) stitches. Work rows 9 through 12 for 6 (7) times. " +
    "Pick up 104 (120) stitches along the lower edge. Round 1: *k1, purl 3 (3)* repeat. Work row 1 for 3 times.";

function context(text: string, position: number): MatchContext {
    return {
        patternText: text,
        slots: findSizeListSlots(text),
        resolved: { position, totalSizes: 2, labels: [], matchedLabel: null },
    };
}

function placed(result: ReturnType<typeof readBottomUpBody>) {
    return result?.placed.sort((a, b) => a.offset - b.offset).map(({ to }) => to) ?? null;
}

test("bottom-up construction routes through the body reader entry point", () => {
    assert.equal(classifyConstruction("Worked bottom up from the hem and split for the body and sleeves."), "bottom-up-body");
    assert.equal(readBottomUpBody({
        patternText: "",
        slots: new Map(),
        resolved: null,
    }, { sts: 20, rows: 28 }, { sts: 20, rows: 28 }), null);
});

test("the construction reader preserves the previous split-body results", () => {
    for (const position of [1, 2]) {
        for (const knitter of [{ sts: 20, rows: 28 }, { sts: 22, rows: 30 }]) {
            const text = LEGACY_TEXT;
            const previous = readLegacySplitBody(context(text, position), PATTERN, knitter);
            const current = readBottomUpBody(context(text, position), PATTERN, knitter);
            assert.deepEqual(placed(current), placed(previous), `size ${position}, gauge ${knitter.sts}x${knitter.rows}`);
        }
    }
});

test("the construction reader handles common bottom-up wording variants", () => {
    assert.equal(readLegacySplitBody(context(GENERAL_TEXT, 1), PATTERN, { sts: 22, rows: 30 }), null);
    assert.deepEqual(
        placed(readBottomUpBody(context(GENERAL_TEXT, 1), PATTERN, { sts: 22, rows: 30 })),
        [112, 11, 56, 56, 50, 7, 112, 3],
    );
});

test("a bare k or p in a stitch repeat counts as one stitch", () => {
    const read = (text: string) => readStitchRepeat({ patternText: text } as MatchContext, 0, text.length);
    assert.equal(read("*k, p2*"), 3);
    assert.equal(read("*k2, p2*"), 4);
    assert.equal(read("*k1, yo, k1*"), 2);
});
