// Rounding a rescaled count to one that fits the stitch pattern. Run with
// `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ordinal, rescaleCount, rescaleLoneCount, roundToValidCount } from "./rescale.js";

test("rounds to the nearest count, not always up", () => {
    assert.equal(roundToValidCount(87.4, 1, 0, "", "stitches"), 87);
    assert.equal(roundToValidCount(87.6, 1, 0, "", "stitches"), 88);
});

test("an exact tie goes to the larger count", () => {
    assert.equal(roundToValidCount(87.5, 1, 0, "", "stitches"), 88);
    assert.equal(roundToValidCount(90, 4, 0, "", "stitches"), 92);
});

test("lands on the nearest multiple of the stitch repeat", () => {
    // 2x2 rib in the round: 85 is nearer 84 than 88.
    assert.equal(roundToValidCount(85, 4, 0, "", "stitches"), 84);
    assert.equal(roundToValidCount(86.2, 4, 0, "", "stitches"), 88);
});

test("keeps the pattern's edge stitches beyond whole repeats", () => {
    // Flat 2x2 rib written for 90 sts = 4 x 22 + 2: stays 4n + 2.
    assert.equal(rescaleCount(20, 22, 90, 4, "", "stitches"), 98);
    assert.equal(rescaleCount(20, 18, 90, 4, "", "stitches"), 82);
});

test("keeps an odd row count odd, so the section ends on the same side", () => {
    // 25 rows of a 2-row pattern, knitter has fewer rows per inch: 21.4 -> 21, not 22.
    assert.equal(rescaleCount(28, 24, 25, 2, "", "rows"), 21);
});

test("never rounds a real count down to nothing", () => {
    assert.equal(roundToValidCount(0.3, 1, 0, "", "rows"), 1);
    assert.equal(roundToValidCount(1, 4, 0, "", "stitches"), 4);
    assert.equal(roundToValidCount(1, 4, 2, "", "stitches"), 2);
});

test("a count of 0 stays 0 (it means not stated)", () => {
    assert.equal(rescaleCount(28, 32, 0, 1, "", "rows"), 0);
});

test("a multiple of 1 is plain rounding to the nearest whole number", () => {
    assert.equal(rescaleCount(20, 22, 92, 1, "", "stitches"), 101); // 101.2
});

test("a stitch count on its own stays odd or even", () => {
    assert.equal(rescaleLoneCount(20, 22, 92, 1, "", "stitches"), 102); // 101.2
    assert.equal(rescaleLoneCount(20, 22, 93, 1, "", "stitches"), 103); // 102.3
    // 3n + 1 and odd: 6n + 1, so 40.7 goes to 43, not 40.
    assert.equal(rescaleLoneCount(20, 22, 37, 3, "", "stitches"), 43);
});

test("only stitch counts keep odd or even", () => {
    assert.equal(rescaleLoneCount(20, 22, 92, 1, "", "rows"), 101);
});

test("a gauge that's missing gives 0, not Infinity", () => {
    assert.equal(rescaleCount(0, 28, 24, 1, "", "rows"), 0);
    assert.equal(rescaleCount(20, 0, 24, 1, "", "rows"), 0);
    assert.equal(rescaleCount(NaN, 28, 24, 1, "", "rows"), 0);
});

test("ordinal endings match the copies yoke.ts and ribRaglan.ts used to keep", () => {
    const yokeCopy = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
    const ribCopy = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
    for (let n = 0; n <= 1000; n++) {
        assert.equal(ordinal(n), yokeCopy(n));
        assert.equal(ordinal(n), ribCopy(n));
    }
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 111, 112].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "111th", "112th"]);
});
