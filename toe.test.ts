// Where a sock toe's decreases can end. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rescaleToeEnd } from "./toe.js";

test("Atherley size S: 40 stitches end on 8, not 5 or 4", () => {
    assert.equal(rescaleToeEnd(64, 8, 40, 32, 20), 8);
});

test("the end is the nearest count the decreases can land on", () => {
    // Petty Harbour: 15 stitches' width, from a round of 36.
    assert.equal(rescaleToeEnd(56, 24, 36, 32, 20), 16);
    // Broken Record: 12.5 stitches' width.
    assert.equal(rescaleToeEnd(56, 20, 36, 32, 20), 12);
    // RYE: 12.5 again, but 38 can only reach 14 or 10.
    assert.equal(rescaleToeEnd(60, 20, 38, 32, 20), 14);
});

test("at the pattern's own gauge nothing changes", () => {
    for (const [start, end] of [[64, 8], [56, 24], [56, 20], [60, 20]] as const) assert.equal(rescaleToeEnd(start, end, start, 32, 32), end);
});

test("anything that isn't a 4-stitch wedge toe is refused", () => {
    assert.equal(rescaleToeEnd(64, 10, 40, 32, 20), null);
    assert.equal(rescaleToeEnd(24, 64, 16, 32, 20), null);
    assert.equal(rescaleToeEnd(64, 8, 35, 32, 20), null);
});
