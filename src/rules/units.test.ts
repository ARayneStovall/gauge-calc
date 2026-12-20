import { test } from "node:test";
import assert from "node:assert/strict";
import { gaugeScale, rowsToCm, rowsToInches, stitchesToCm, stitchesToInches } from "./units.js";

test("stitch and row counts convert through one gauge rule", () => {
    const gauge = { sts: 20, rows: 28 };
    assert.equal(stitchesToInches(20, gauge), 4);
    assert.equal(stitchesToCm(20, gauge), 10);
    assert.equal(rowsToInches(28, gauge), 4);
    assert.equal(rowsToCm(28, gauge), 10);
});

test("gauge scale handles both dimensions", () => {
    assert.deepEqual(gaugeScale({ sts: 20, rows: 28 }, { sts: 22, rows: 30 }), { stitches: 1.1, rows: 30 / 28 });
});
