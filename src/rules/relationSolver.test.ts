// The solver works from arithmetic and units alone, so these use invented
// garments with no wording a reader knows. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";
import { solveRelations } from "./relationSolver.js";

const context = (text: string): MatchContext => ({
    patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 6, labels: [], matchedLabel: null },
});
const one = () => 1;

// A shawl: two parts with no fixed distance between them, and a third that is both plus 6.
const shawl = "Cast on 40 (46, 54, 58, 68, 70) sts. Pick up 12 (14, 14, 18, 18, 22) sts. Join: 58 (66, 74, 82, 92, 98) sts.";
const newValues = (text: string, ratio: number, multipleOf: (value: number) => number = one, known = new Map<number, number>()) =>
    solveRelations(context(text), ratio, multipleOf, known).answers.sort((a, b) => a.offset - b.offset).map(a => a.to);

test("keeps the parts adding up", () => {
    const [cast, picked, join] = newValues(shawl, 1.2);
    assert.equal(join, cast! + picked! + 6);
    assert.ok(Math.abs(cast! - 48) <= 2 && Math.abs(picked! - 14.4) <= 2, `${cast} and ${picked}`);
});

test("keeps each count on its stitch repeat", () => {
    const [cast] = newValues(shawl, 1.2, v => v === 40 ? 4 : 1);
    assert.equal(cast! % 4, 0);
});

test("agrees with what's already worked out", () => {
    const [cast, picked, join] = newValues(shawl, 1.2, one, new Map([[shawl.indexOf("40 ("), 46]]));
    assert.equal(cast, 46);
    assert.equal(join, 46 + picked! + 6);
});

test("leaves a group as printed rather than contradict what's worked out", () => {
    // No whole join is the parts plus 6 with 80 cast on and the join near its own size.
    const result = solveRelations(context(shawl), 1.2, one, new Map([[shawl.indexOf("40 ("), 80]]));
    assert.deepEqual(result.answers, []);
    assert.equal(result.unsolved.length, 3);
});

test("leaves a group with no answer as printed", () => {
    // The two must stay 20 apart on repeats of 100, but 1.5 times the gauge needs 30.
    const text = "Cast on 40 (46, 54, 58, 68, 70) sts. Work 60 (66, 74, 78, 88, 90) sts.";
    const result = solveRelations(context(text), 1.5, () => 100);
    assert.deepEqual(result.answers, []);
    assert.equal(result.unsolved.length, 2);
});

test("finds nothing among numbers that don't go together", () => {
    const text = "Use 40 (46, 54, 58, 68, 70) sts, 31 (33, 34, 40, 41, 47) sts and 90 (97, 99, 112, 117, 130) sts.";
    assert.deepEqual(solveRelations(context(text), 1.2, one), { answers: [], unsolved: [], groups: 0 });
});

test("leaves rows alone", () => {
    assert.deepEqual(newValues(shawl.replaceAll("sts", "rows"), 1.2), []);
});

test("leaves a zero as zero", () => {
    assert.deepEqual(newValues("Cast on 0 (2, 4, 6, 8, 10) sts. Join: 6 (8, 10, 12, 14, 16) sts.", 1.2), [0, 6]);
});
