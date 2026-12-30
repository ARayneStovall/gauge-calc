// Links between a pattern's numbers, and the arithmetic that keeps them true. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSteps, nearestSplitTotal, settleLinks, solveSplit, solveSteps, solveTies, splitHolding, type Count, type SizeList, type SplitPart, type StepsLink } from "./links.js";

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

// 2 x 20 + 50 + 6 that stay = 96. The names mean nothing to the arithmetic.
const PARTS: SplitPart[] = [
    { offset: 0, value: 20, parts: ["a"], weight: 2, fixed: false },
    { offset: 1, value: 50, parts: ["b"], weight: 1, fixed: false },
    { offset: 2, value: 6, parts: ["edge"], weight: 1, fixed: true },
];

test("a split's parts add up to the new total, and fixed stitches stay", () => {
    // Shares of 120 - 6: 25.3 twice and 63.3.
    assert.deepEqual([...solveSplit(PARTS, 120)!], [[0, 25], [1, 64], [2, 6]]);
});

test("parts with as many stitches in all stay equal", () => {
    const equal = [PARTS[0]!, { ...PARTS[1]!, value: 40 }, PARTS[2]!];
    assert.deepEqual([...solveSplit(equal, 106)!], [[0, 25], [1, 50], [2, 6]]);
    // 101 is odd, and 102 is no pair of 2 x a.
    assert.equal(solveSplit(equal, 107), null);
    assert.equal(solveSplit(equal, 108), null);
    // 106 and 110 are as near: the lower.
    assert.equal(nearestSplitTotal(equal, 108), 106);
});

test("a held part keeps its count, and the others make up the rest", () => {
    assert.deepEqual([...splitHolding(PARTS, 120, n => n.offset === 0 ? 26 : undefined)!], [[0, 26], [1, 62], [2, 6]]);
    // 2 x 30 leaves 54, too far from the other's share of 63.
    assert.equal(splitHolding(PARTS, 120, n => n.offset === 0 ? 30 : undefined), null);
});

test("links that share numbers are solved together, the nearest first", () => {
    // c = a + b, and d = 100 - 2a + 2b + 1.
    const unknowns = { a: { printed: 20, ideal: 25.4, weight: 2, near: 25 }, b: { printed: 6, ideal: 7.5, weight: 2, near: 8 }, c: { printed: 26, ideal: 32.5, weight: 1 }, d: { printed: 73, ideal: 91, weight: 1, multiple: 4 }, start: { printed: 100, ideal: 125, weight: 0, known: 126 } };
    const ties = [{ end: "c", from: { a: 1, b: 1 }, fixed: 0 }, { end: "d", from: { start: 1, a: -2, b: 2 }, fixed: 1 }];
    const solutions = solveTies(unknowns, ties);
    assert.ok(solutions.length > 1);
    for (const { values: { a, b, c, d } } of solutions) {
        assert.equal(c, a! + b!);
        assert.equal(d, 127 - 2 * a! + 2 * b!);
        // Its stitch pattern's repeat of 4.
        assert.equal((d! - 73) % 4, 0);
    }
    assert.ok(solutions.every(({ cost }, i) => i === 0 || cost >= solutions[i - 1]!.cost));
    // One that's settled leaves only the counts that make it.
    const settled = solveTies({ ...unknowns, d: { ...unknowns.d, multiple: 1 }, c: { ...unknowns.c, known: 31 } }, ties);
    assert.ok(settled.length > 0 && settled.every(({ values }) => values.a! + values.b! === 31));
    assert.deepEqual(solveTies({ ...unknowns, c: { ...unknowns.c, known: 60 } }, ties), []);
});
