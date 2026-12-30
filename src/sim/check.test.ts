import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPattern } from "./check.js";
import { membersOf } from "./sizeBlocks.js";

const verdicts = (text: string) => checkPattern(text).counts.map(c => c.verdict);

test("a cast-on, repeated rows and the total they make, in every size", () => {
    const text = "Cast on 20 (24) sts. Row 1 (RS): k1, m1l, k to last st, m1r, k1. Row 2: purl to end. "
        + "Repeat rows 1-2 another 2 (3) more times. You should now have 26 (32) sts.";
    assert.deepEqual(verdicts(text), ["confirmed"]);
});

test("a wrong total fails", () => {
    const text = "Cast on 20 sts. Row 1: k1, m1l, k to end. Row 2: purl to end. Work rows 1-2 a total of 4 times. [25 sts]";
    assert.deepEqual(verdicts(text), ["failed"]);
});

test("a row's note is checked with no cast-on to start from", () => {
    assert.deepEqual(verdicts("Round 1: [kfb, k to 1 st before marker, kfb, sm] 4 times. (8 sts increased)"), ["confirmed"]);
    assert.deepEqual(verdicts("Round 1: [kfb, k to marker, sm] 4 times. (8 sts increased)"), ["failed"]);
});

test("shaping the rows don't show leaves a total unchecked", () => {
    const text = "Cast on 20 sts. Row 1: knit to end. Bind off 4 sts at each side. Row 2: purl to end. [12 sts]";
    assert.deepEqual(verdicts(text), ["unchecked"]);
});

test("a repeat still works after a total has been printed part way", () => {
    const text = "Cast on 40 sts. Round 1: [k1, ssk, knit to 3 sts before marker, k2tog, k1, sm] 2 times. (4 sts dec) Round 2: knit. "
        + "Work rounds 1-2 a total of 3 times. [28 sts] Work round 1 a further 1 times. [24 sts]";
    assert.ok(!verdicts(text).includes("failed"));
});

test("\"until 2 sts remain\" is where to stop, not a total", () => {
    assert.deepEqual(verdicts("Cast on 20 sts. Row 1: k2, m1r, k until 2 sts remain, m1l, k2. 2 sts inc'd."), ["confirmed"]);
});

test("rows for some sizes only aren't followed", () => {
    const text = "Cast on 20 (20) sts. Size 2 only Increase Round: [kfb] 20 times. There are now 20 (40) sts.";
    assert.ok(!verdicts(text).includes("failed"));
});

test("knitting to a length, or joining in the round, keeps the count", () => {
    const text = "Cast on 20 sts. Join in the round. Knit until the piece measures 3 cm. Round 1: [kfb] 20 times. [40 sts]";
    assert.deepEqual(verdicts(text), ["confirmed"]);
});

test("a block for some sizes is followed for those sizes only", () => {
    const text = "Cast on 20 (20, 20) sts. Size 2 only Increase Round: [kfb, k9] 2 times. (- (22, -) sts on needles) "
        + "All sizes resume. Round 1: [kfb] - (22, 20) times, k to end. You should now have 20 (44, 40) sts.";
    assert.deepEqual(verdicts(text), ["confirmed", "confirmed"]);
});

test("which sizes a phrase means", () => {
    const members = (list: string, labels: string[] = []) => membersOf(list, 5, labels);
    assert.deepEqual(members("2, 3 and 5"), new Set([1, 2, 4]));
    assert.deepEqual(members("2 to 4"), new Set([1, 2, 3]));
    assert.deepEqual(members("1 (-) 3 (-) -"), new Set([0, 2]));
    assert.deepEqual(members("M (L)", ["XS", "S", "M", "L", "XL"]), new Set([2, 3]));
    assert.equal(members("is"), null);
});

test("\"until 11 sts remain\" isn't a total of 1", () => {
    assert.deepEqual(verdicts("Cast on 20 sts. Round 1: [kfb, k9] 2 times. Repeat until 11 sts remain."), []);
});

test("shaping in the same sentence as a repeat isn't lost", () => {
    const rows = "Cast on 40 sts. Row 1: knit to end. Row 2: purl to end. Repeat rows 1-2 2 more times";
    assert.deepEqual(verdicts(`${rows}, then bind off 4 sts. Row 3: knit to end. You now have 36 sts.`), ["unchecked"]);
    assert.deepEqual(verdicts(`${rows}, then bind off 4 sts and you have 36 sts.`), ["unchecked"]);
    assert.deepEqual(verdicts(`${rows}. You now have 40 sts.`), ["confirmed"]);
});

test("a dash in a total or cast-on is no figure for that size, not 0 stitches", () => {
    const row = " Row 1: knit to end. ";
    assert.deepEqual(verdicts(`Cast on 40 (44, 48) sts.${row}You now have - (44, 48) sts.`), ["unchecked"]);
    assert.deepEqual(verdicts(`Cast on - (44, 48) sts.${row}You now have 40 (44, 48) sts.`), ["unchecked"]);
    assert.deepEqual(verdicts(`Cast on 40 (44, 48) sts.${row}You now have - (44, 50) sts.`), ["failed"]);
});

test("a row note has to match in direction as well as size", () => {
    const up = "Row 1: k2, m1l, k to last 2 sts, m1r, k2.";
    const down = "Row 1: k1, ssk, k to last 3 sts, k2tog, k1.";
    assert.deepEqual(verdicts(`${up} (2 sts increased)`), ["confirmed"]);
    assert.deepEqual(verdicts(`${up} (2 sts decreased)`), ["failed"]);
    assert.deepEqual(verdicts(`${down} (2 sts dec'd)`), ["confirmed"]);
    assert.deepEqual(verdicts(`${down} (2 sts inc'd)`), ["failed"]);
});

test("a single spaced dash is a range, not a size left out", () => {
    assert.deepEqual(membersOf("1 - 3", 3, []), new Set([0, 1, 2]));
    assert.deepEqual(membersOf("2 – 4", 4, []), new Set([1, 2, 3]));
    assert.deepEqual(membersOf("1 (-) 3", 3, []), new Set([0, 2]));
    assert.deepEqual(membersOf("1, -, 3", 3, []), new Set([0, 2]));
});
