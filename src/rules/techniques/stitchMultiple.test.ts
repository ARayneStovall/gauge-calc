import { test } from "node:test";
import assert from "node:assert/strict";
import { countWithEdges, remainder, validCount } from "./stitchMultiple.js";

test("valid counts keep the pattern's repeat and leftover", () => {
    assert.equal(remainder(90, 4), 2);
    assert.equal(validCount(91, 4, 90), 90);
    assert.equal(validCount(92, 4, 90), 94);
});

test("fixed edge stitches stay outside the repeat", () => {
    assert.equal(countWithEdges(72, 2, 4, 68), 72);
    assert.equal(countWithEdges(38, 2, 4, 40), 40);
});
