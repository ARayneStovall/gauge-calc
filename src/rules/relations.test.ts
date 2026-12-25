// Relations between size lists are found by arithmetic alone, so these use
// invented garments with no wording a reader knows. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";
import { findRelations, scoreRelations } from "./relations.js";

const context = (text: string, sizes = 6): MatchContext => ({
    patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: sizes, labels: [], matchedLabel: null },
});

// A bag: a base, two sides that are each the base plus 6, and the round they make.
const bag = "Cast on 40 (46, 54, 58, 68, 70) sts for the base. Work each side over 46 (52, 60, 64, 74, 76) sts. Join: 92 (104, 120, 128, 148, 152) sts.";
const offsetOf = (text: string) => bag.indexOf(text);
const score = (stamped: Record<number, number>) => scoreRelations(findRelations(context(bag)), 1, 1.1, offset => stamped[offset]);

test("finds numbers that are a fixed distance apart", () => {
    const relations = findRelations(context(bag));
    assert.ok(relations.some(r => r.terms.length === 2 && Math.abs(r.constant) === 6));
});

// A shawl: two parts with no fixed distance between them, and a third that is both plus 6.
const shawl = "Cast on 40 (46, 54, 58, 68, 70) sts. Pick up 12 (14, 14, 18, 18, 22) sts. Join: 58 (66, 74, 82, 92, 98) sts.";

test("finds a number made of two others", () => {
    const relations = findRelations(context(shawl));
    assert.deepEqual(relations.map(r => [r.terms.length, Math.abs(r.constant)]), [[3, 6]]);
});

test("finds nothing among numbers that don't go together", () => {
    const text = "Use 40 (46, 54, 58, 68, 70) and 31 (33, 34, 40, 41, 47) and 90 (97, 99, 112, 117, 130).";
    assert.deepEqual(findRelations(context(text)), []);
});

test("needs five sizes", () => {
    assert.deepEqual(findRelations(context("Cast on 40 (46, 54, 58) sts, then 46 (52, 60, 64) sts.", 4)), []);
});

test("leaves out numbers far apart in the text", () => {
    const text = `Cast on 40 (46, 54, 58, 68, 70) sts. ${"Knit every round. ".repeat(60)}Work 46 (52, 60, 64, 74, 76) sts.`;
    assert.deepEqual(findRelations(context(text)), []);
});

test("a change to one number and not the other breaks a relation", () => {
    const result = score({ [offsetOf("40 (")]: 44 });
    assert.ok(result.broken.length > 0);
});

test("numbers changed together still hold, with the difference kept or rescaled", () => {
    for (const side of [50, 51]) {
        const result = score({ [offsetOf("40 (")]: 44, [offsetOf("46 (52")]: side, [offsetOf("92 (")]: 2 * side });
        assert.equal(result.broken.length, 0, `side ${side}`);
        assert.ok(result.held > 0);
    }
});

test("nothing changed counts as untouched, not held", () => {
    const result = score({});
    assert.deepEqual([result.held, result.broken.length], [0, 0]);
    assert.ok(result.untouched > 0);
});
