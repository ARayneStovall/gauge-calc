// Splits spelled out as instructions, with no part named. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSplits } from "./countRuns.js";
import { settleSplits, splitMultiple } from "./links.js";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";

function splits(text: string, size = 1) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: size, totalSizes: 4, labels: ["S", "M", "L", "XL"], matchedLabel: null } };
    return findSplits(context);
}
const shape = (text: string) => splits(text).map(s => ({ total: s.total.value, copies: s.copies, parts: s.parts.map(p => [p.value, p.weight, p.fixed]) }));

test("counts worked one after another make a count printed before them", () => {
    assert.deepEqual(shape("Cast on 80 (88, 96, 104) sts. Next round: k20 (22, 24, 26), pm, k40 (44, 48, 52), pm, k20 (22, 24, 26)."),
        [{ total: 80, copies: 1, parts: [[20, 1, false], [40, 1, false], [20, 1, false]] }]);
});

test("parts worked twice, and a side repeated at the end of the round", () => {
    assert.deepEqual(shape("You have 68 (76, 84, 92) sts. Set-up: [k2, p8 (10, 12, 14), k2, PM, k22 (24, 26, 28), PM] twice."),
        [{ total: 68, copies: 2, parts: [[2, 1, true], [8, 1, false], [2, 1, true], [22, 1, false]] }]);
    assert.deepEqual(shape("Cast on 36 (40, 44, 52) sts. Set-up round: k3 (3, 4, 4), p12 (14, 14, 18), knit to end."),
        [{ total: 36, copies: 2, parts: [[3, 2, false], [12, 1, false]] }]);
});

test("counts that don't add up in every size, or aren't worked, are no split", () => {
    assert.deepEqual(shape("Cast on 80 (88, 96, 104) sts. k20 (22, 24, 26), pm, k40 (44, 48, 53), pm, k20 (22, 24, 26)."), []);
    assert.deepEqual(shape("Cast on 80 (88, 96, 104) sts. Work 20 (22, 24, 26) rows, 40 (44, 48, 52) cm, 20 (22, 24, 26) times."), []);
    // Nor with another instruction between them.
    assert.deepEqual(shape("Cast on 80 (88, 96, 104) sts. k20 (22, 24, 26) until the piece measures long enough, k40 (44, 48, 52), k20 (22, 24, 26)."), []);
});

const TEXT = "Cast on 80 (88, 96, 104) sts. Next round: k20 (22, 24, 26), pm, k40 (44, 48, 52), pm, k20 (22, 24, 26).";

test("the parts are split again from their total as stamped", () => {
    const found = splits(TEXT);
    const [first, middle, last] = found[0]!.parts.map(p => p.offset) as [number, number, number];
    const fixes = settleSplits(found, { stamped: new Map([[found[0]!.total.offset, 100]]), fixes: new Map() });
    assert.deepEqual([first, middle, last].map(offset => fixes.get(offset)), [25, 50, 25]);
    // Parts that already make it, or one held elsewhere, are left alone.
    assert.deepEqual(settleSplits(found, { stamped: new Map(), fixes: new Map() }), new Map());
    assert.deepEqual(settleSplits(found, { stamped: new Map([[found[0]!.total.offset, 100]]), fixes: new Map(), locked: new Set([middle]) }), new Map());
});

test("a part printed before the split takes its new number too", () => {
    const found = splits("Round 1: bind off 40 (44, 48, 52) sts. " + TEXT);
    assert.deepEqual(found[0]!.mentions.map(m => m.value), [40]);
});

test("a part printed again after it takes its new number", () => {
    const found = splits(TEXT + " Later, knit 40 (44, 48, 52) sts, then work 40 (44, 48, 52) rows.");
    assert.deepEqual(found[0]!.mentions.map(m => m.value), [40]);
    const fixes = settleSplits(found, { stamped: new Map([[found[0]!.total.offset, 100]]), fixes: new Map() });
    assert.equal(fixes.get(found[0]!.mentions[0]!.offset), 50);
});

test("a total keeps to what its parts can make", () => {
    assert.equal(splitMultiple(splits(TEXT)[0]!), 1);
    assert.equal(splitMultiple(splits("Cast on 36 (40, 44, 52) sts. k3 (3, 4, 4), p12 (14, 14, 18), knit to end.")[0]!), 2);
});

test("a count of rows or a length isn't a part printed again", () => {
    for (const unit of ["rows", "rounds even", "more rows", "times", "cm", "inches"]) {
        assert.deepEqual(splits(`${TEXT} Then knit 40 (44, 48, 52) ${unit}.`)[0]!.mentions, [], unit);
    }
});

test("a part can be named between its number and its stitches", () => {
    const neck = "K121 (135, 147, 159) Front sts. K33 (40, 46, 51) Left Front sts, bind off center 55 (55, 55, 57) Neck sts, k33 (40, 46, 51) Right Front sts. Left Front: Return 33 (40, 46, 51) Left Front sts to ndl.";
    assert.deepEqual(shape(neck), [{ total: 121, copies: 1, parts: [[33, 1, false], [55, 1, false], [33, 1, false]] }]);
    // The same stitches picked up again, past the bracket and two words.
    assert.deepEqual(splits(neck)[0]!.mentions.map(m => m.value), [33]);
});

test("stitches left for later still make a part", () => {
    for (const word of ["rem", "remaining"]) {
        const text = `Cast on 242 (270, 294, 318) sts. Separation Rnd: K121 (135, 147, 159) Front sts, place ${word} 121 (135, 147, 159) Back sts on hold.`;
        assert.deepEqual(shape(text), [{ total: 242, copies: 1, parts: [[121, 1, false], [121, 1, false]] }], word);
    }
});
