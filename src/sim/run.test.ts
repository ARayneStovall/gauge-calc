import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRow } from "./parseRow.js";
import { runRow, type Needle, type Size } from "./run.js";

function run(row: string, segments: number[], round = false, size?: Size) {
    const parsed = parseRow(row);
    assert.ok(parsed.ok, row);
    return runRow(parsed.nodes, { segments, round } as Needle, size);
}
const after = (row: string, segments: number[], round = false, size?: Size) => {
    const ran = run(row, segments, round, size);
    assert.ok(ran.status === "ok", ran.status === "ok" ? "" : `${row}: ${ran.reason}`);
    return ran.needle.segments;
};
const why = (row: string, segments: number[], round = false) => {
    const ran = run(row, segments, round);
    return ran.status === "ok" ? "ok" : `${ran.status}: ${ran.reason}`;
};

test("increases and decreases change the count", () => {
    assert.deepEqual(after("k1, m1l, k to last st, m1r, k1", [20]), [22]);
    assert.deepEqual(after("k1, ssk, k to last 3 sts, k2tog, k1", [20]), [18]);
});

test("a repeat has to come out even", () => {
    assert.deepEqual(after("*k2, p2; rep from * to end", [16]), [16]);
    assert.equal(why("*k2, p2; rep from * to end", [18]), "fails: not enough stitches");
    assert.deepEqual(after("*k2, p2; rep from * to last 2 sts, k2", [18]), [18]);
});

test("a row has to use every stitch", () => {
    assert.equal(why("k4, p4", [10]), "fails: 2 stitches left unworked");
    assert.equal(why("k4, p4", [6]), "fails: not enough stitches");
});

test("markers are placed, slipped and removed", () => {
    assert.deepEqual(after("k3, pm, k4, pm, k3", [10]), [3, 4, 3]);
    assert.deepEqual(after("k to 1 st before marker, kfb, sm, kfb, k to end", [5, 5]), [6, 6]);
    assert.deepEqual(after("k to marker, rm, k to end", [5, 5]), [10]);
    assert.equal(why("k6, sm, k4", [5, 5]), "fails: runs into a marker it doesn't slip");
});

test("a repeat over markers, in the round", () => {
    const row = "(k to 1 st before marker, m1r, k1, sm, k1, m1l) 2 times, k to end";
    assert.deepEqual(after(row, [10, 6, 10], true), [11, 8, 11]);
    // The round's own marker is slipped first and reached last.
    assert.deepEqual(after("sm, k to marker, sm, k to BOR, sm", [4, 4], true), [4, 4]);
});

test("a short row stops where it turns", () => {
    const ran = run("k5, turn", [20]);
    assert.ok(ran.status === "ok" && ran.turned && ran.change === 0);
});

test("each size takes its own number", () => {
    assert.deepEqual(after("k 2 (3, 4), kfb, k to end", [10], false, { index: 2, sizes: 3 }), [11]);
    assert.equal(run("k 2 (3), k to end", [10], false, { index: 0, sizes: 3 }).status, "cant-check");
});

test("what it can't know isn't called wrong", () => {
    assert.equal(why("k to DS, turn", [10]), 'cant-check: where "DS" is');
});

test("a marker can't be slipped before the row gets to it", () => {
    assert.equal(why("k2, sm, k to end", [5, 5]), "fails: slips a marker it hasn't reached");
});
