// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";
import { stitchNumbers } from "./stitchNumbers.js";

const context = (text: string): MatchContext => ({
    patternText: text, slots: findSizeListSlots(text), resolved: { position: 2, totalSizes: 6, labels: [], matchedLabel: null },
});
const convert = (text: string, keepUpTo = 0) => stitchNumbers(context(text), 1.5, () => 1, keepUpTo).map(n => [n.from, n.to]);

test("converts the knitter's size and plain numbers that say stitches", () => {
    assert.deepEqual(convert("Cast on 40 (46, 54, 58, 68, 70) sts. Pick up 20 sts."), [[46, 69], [20, 30]]);
});

test("leaves numbers that don't say stitches", () => {
    assert.deepEqual(convert("Work 40 (46, 54, 58, 68, 70) rows, then 12 cm. Repeat 20 times."), []);
});

test("leaves the pattern's gauge line", () => {
    assert.deepEqual(convert("Gauge: 18 stitches and 24 rows. 21 sts x 28 rows = 10 cm. Cast on 20 sts."), [[20, 30]]);
});

test("can keep small numbers", () => {
    assert.deepEqual(convert("Knit 2 sts, place a marker, knit 20 sts.", 8), [[20, 30]]);
});

test("leaves tied numbers to the solver", () => {
    assert.deepEqual(convert("Cast on 40 (46, 54, 58, 68, 70) sts for the back and 46 (52, 60, 64, 74, 76) sts for the front."), []);
});
