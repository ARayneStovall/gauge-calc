import { test } from "node:test";
import assert from "node:assert/strict";
import { splitEven } from "./stitchSplits.js";

test("even stitch splits preserve a whole repeat in each part", () => {
    assert.deepEqual(splitEven(80, 4), [40, 40]);
    assert.equal(splitEven(82, 4), null);
});
