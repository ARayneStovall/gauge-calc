import { test } from "node:test";
import assert from "node:assert/strict";
import { symmetricSplit } from "./shortRows.js";

test("short-row sides keep the pattern's parity", () => {
    assert.equal(symmetricSplit(40, 19), 20);
    assert.equal(symmetricSplit(40, 20), 20);
    assert.equal(symmetricSplit(39, 19), 19);
    assert.equal(symmetricSplit(1, 1), null);
});
