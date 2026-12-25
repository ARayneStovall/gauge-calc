// Marking the numbers the LLM labels. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markNumbers } from "./numberKinds.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

const contextFor = (patternText: string) => ({ patternText, slots: findSizeListSlots(patternText), resolved: resolveSizePosition(patternText, "M") });

test("a size list is marked once, at the knitter's size", () => {
    const text = "Sizes: S (M, L). Cast on 80 (90, 100) sts. Knit 4 rows.";
    const { text: marked, offsets } = markNumbers(contextFor(text));
    assert.equal(marked, "Sizes: S (M, L). Cast on 80 (90, 100)⟦0⟧ sts. Knit 4⟦1⟧ rows.");
    assert.deepEqual(offsets, [text.indexOf("90"), text.indexOf("4 rows")]);
});

test("decimals and stitch abbreviations aren't numbers to label", () => {
    const { text } = markNumbers(contextFor("Sizes: S (M, L). Use 4.5 mm needles. Work k2tog, then 3 sts."));
    assert.equal(text, "Sizes: S (M, L). Use 4.5 mm needles. Work k2tog, then 3⟦0⟧ sts.");
});
