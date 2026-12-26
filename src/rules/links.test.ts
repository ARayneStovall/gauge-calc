// Links between a pattern's numbers, and the arithmetic that keeps them true. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSteps, settleLinks, solveSteps, type Count, type SizeList, type StepsLink } from "./links.js";

const list = (values: Array<number | null>): SizeList => ({ start: 0, end: 1, values, own: 0 });
const count = (offset: number, all: number[]): Count => ({ offset, all, value: all[0]! });

test("a link holds in at least 4 sizes, whatever the others leave out", () => {
    const start = [10, 20, 30, 40, null], times = [1, 2, 4, 5, 6];
    // 4 stitches a time, and 2 more.
    assert.deepEqual(fitSteps(list([16, 30, 48, 62, 90]), list(start), list(times)), { perTime: 4, perExtra: 0, fixed: 2 });
    assert.equal(fitSteps(list([16, 30, 48, null, 90]), list(start), list(times)), null);
    assert.equal(fitSteps(list([16, 30, 48, 63, 90]), list(start), list(times)), null);
});

test("the times take the start as near the aim as they can, but at least once", () => {
    const link = { times: count(1, [5, 6, 7, 8]), perTime: 4, end: { value: 30 }, fixed: 0 };
    assert.deepEqual(solveSteps(link, 10, 33), { times: 6, end: 34 });
    assert.deepEqual(solveSteps(link, 10, 8), { times: 1, end: 14 });
    // None where a size has none.
    assert.deepEqual(solveSteps({ ...link, times: count(1, [5, 0, 7, 8]) }, 10, 8), { times: 0, end: 10 });
    // Decreases.
    assert.deepEqual(solveSteps({ ...link, perTime: -2 }, 30, 19), { times: 5, end: 20 });
});

test("an end that keeps the stitch pattern's repeat comes first, and one that isn't allowed not at all", () => {
    const link = { times: count(1, [5, 6, 7, 8]), perTime: 4, end: { value: 30 }, fixed: 0 };
    // 42 is a repeat of 12 on from 30; 38 is nearer but isn't.
    assert.deepEqual(solveSteps(link, 10, 37, 12), { times: 8, end: 42 });
    assert.deepEqual(solveSteps(link, 10, 33, 1, end => end !== 34), { times: 5, end: 30 });
    assert.equal(solveSteps(link, 10, 33, 1, () => false), null);
});

test("a link's new end is where the next one starts", () => {
    const a = count(0, [40, 44, 48, 52]), b = count(1, [5, 6, 7, 8]), c = count(2, [60, 68, 76, 84]), d = count(3, [72, 80, 88, 96]);
    const links: StepsLink[] = [
        { kind: "steps", start: a, times: b, perTime: 4, end: c, fixed: 0 },
        { kind: "steps", start: c, times: null, perTime: 0, end: d, fixed: 12 },
    ];
    // 60 x 1.25 is 75: 50 + 4 x 6 = 74, then 86.
    assert.deepEqual([...settleLinks(links, { stamped: new Map([[0, 50]]), fixes: new Map(), ratio: 1.25 })], [[1, 6], [2, 74], [3, 86]]);
});
