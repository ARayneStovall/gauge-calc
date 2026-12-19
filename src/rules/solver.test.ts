import { test } from "node:test";
import assert from "node:assert/strict";
import { bestCandidate, considerCandidate, evenRange, integerRange, nearestIntegers } from "./solver.js";

test("bounded integer candidates stay around the ideal", () => {
    assert.deepEqual(integerRange(8.4, 2, 5), [6, 7, 8, 9, 10]);
    assert.deepEqual(evenRange(8.4, 2, 4), [6, 8, 10]);
});

test("nearest integers include the lower side and respect a minimum", () => {
    assert.deepEqual(nearestIntegers(10.7, 2, 1, 9), [9, 10, 11]);
});

test("the shared candidate choice picks the lowest finite error", () => {
    assert.deepEqual(bestCandidate([
        { value: "A", error: 4 },
        { value: "B", error: 2 },
        { value: "C", error: 1 },
    ])?.value, "C");
});

test("incremental construction search keeps a strict lower-error candidate", () => {
    let best = considerCandidate<number>(null, 3, 4);
    best = considerCandidate(best, 5, 2);
    assert.deepEqual(best, { value: 5, error: 2 });
});
