import { test } from "node:test";
import assert from "node:assert/strict";
import { dividingRowFixes } from "./dividingRows.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented throughout, size L of 4. 26 + 38 + 52 + 38 + 26 = 180 before, and
// 26 + 8 + 52 + 8 + 26 = 120 after.
const YOKE = "Sizes: S (M, L, XL) You now have 160 (170, 180, 190) sts. ";
const ROW = "Knit 22 (24, 26, 28) sts, place 34 (36, 38, 40) sts to rest, CO 6 (8, 8, 10) sts, knit 48 (50, 52, 54) sts, place 34 (36, 38, 40) sts to rest, CO 6 (8, 8, 10) sts, knit 22 (24, 26, 28) sts. ";
const AFTER = "= 104 (114, 120, 130) sts.";

// Each change as "printed>new", in order. `given` is what other rules stamped,
// by the printed number's place among all of that number.
function changes(text: string, given: Array<[RegExp, number]> = [], ratio = 1.2, size = "L") {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, size) };
    const stamped = new Map(given.map(([at, to]): [number, number] => [at.exec(text)!.indices![1]![0], to]));
    return [...dividingRowFixes(context, stamped, new Map(), { sts: ratio })]
        .sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}
const TOTAL: [RegExp, number] = [/170, (180)/d, 216];
const SLEEVES: Array<[RegExp, number]> = [[/36, (38)(?=, 40\) sts to rest, CO[^.]*knit 48)/d, 46], [/36, (38)(?=, 40\) sts to rest, CO 6 \(8, 8, 10\) sts, knit 22)/d, 46]];

test("the held parts keep their new count and the others share the rest of the total", () => {
    // 216 - 92 = 124 shared 26 : 52 : 26, and 31 + 10 + 62 + 10 + 31 after.
    assert.deepEqual(changes(YOKE + ROW + AFTER, [TOTAL, ...SLEEVES]), ["26>31", "8>10", "52>62", "8>10", "26>31", "120>144"]);
});

test("the underarm picked up again follows", () => {
    const again = " Sleeve: pick up 6 (8, 8, 10) sts. Place a marker between the 6 (8, 8, 10) new cast on sts.";
    assert.deepEqual(changes(YOKE + ROW + again, [TOTAL, ...SLEEVES]).slice(-2), ["8>10", "8>10"]);
});

test("stitches outside the pieces stay as they are", () => {
    const band = YOKE.replace("160 (170, 180, 190)", "163 (173, 183, 193)");
    assert.deepEqual(changes(band + ROW, [[/173, (183)/d, 219], ...SLEEVES]).slice(0, 2), ["26>31", "8>10"]);
});

test("one size's misprinted total after doesn't stop it, two do", () => {
    assert.equal(changes(YOKE + ROW + AFTER.replace("130", "126"), [TOTAL]).at(-1)?.split(">")[0], "120");
    assert.notEqual(changes(YOKE + ROW + AFTER.replace("114, 120, 130", "112, 120, 126"), [TOTAL]).at(-1)?.split(">")[0], "120");
});

test("a row whose pieces don't make a total before it is left alone", () => {
    assert.deepEqual(changes(YOKE.replace("190", "192") + ROW + AFTER), []);
});

test("a label starts a new row", () => {
    const row = "Girl: K22 (24, 26, 28), place 34 (36, 38, 40) on holder, K22 (24, 26, 28) sts. ";
    const twice = "Sizes: S (M, L, XL) You now have 78 (84, 90, 96) sts. Boy: " + row.slice(6) + row;
    assert.equal(changes(twice, [[/84, (90)/d, 108]]).filter(c => c === "38>46").length, 2);
});

test("a stitch or two beside a piece is shared as part of it", () => {
    // Fronts of 25 either way round: K1, K2 tog, yo and 22, or 25 on their own.
    const row = "K1, K2 tog, YO, K19 (20, 22, 24), place 34 (36, 38, 40) on holder, K40 (42, 44, 46), place 34 (36, 38, 40) on holder, K22 (23, 25, 27) sts. ";
    const text = "Sizes: S (M, L, XL) You now have 152 (160, 170, 180) sts. " + row;
    const given: Array<[RegExp, number]> = [[/160, (170)/d, 204]];
    const out = changes(text, given);
    assert.equal(Number(out[0]!.split(">")[1]) + 3, Number(out.at(-1)!.split(">")[1]));
});

test("a size that casts on none still casts on none", () => {
    const none = YOKE + ROW.replaceAll("CO 6 (8, 8, 10)", "CO 0 (2, 4, 6)");
    assert.deepEqual(changes(none, [], 1, "S"), []);
});

test("rounds and lengths after the row aren't stitches", () => {
    const plain = changes(YOKE + ROW);
    for (const next of ["Work 4 rounds.", "Knit 3 cm.", "Work 10 (11, 12, 13) rounds."]) assert.deepEqual(changes(YOKE + ROW + next), plain);
});

test("a numbered label starts a new row", () => {
    const after = changes(YOKE + "Rnd 13: knit 20 sts. Rnd 14: " + ROW);
    assert.deepEqual(after, changes(YOKE + ROW));
});

test("stitches between a knitted piece and a held one stay with the knitted one", () => {
    const row = "K19 (20, 22, 24), K1, K2 tog, YO, place 34 (36, 38, 40) on holder, K40 (42, 44, 46), place 34 (36, 38, 40) on holder, K22 (23, 25, 27) sts. ";
    const out = changes("Sizes: S (M, L, XL) You now have 152 (160, 170, 180) sts. " + row);
    const to = (printed: string) => Number(out.find(c => c.startsWith(printed + ">"))!.split(">")[1]);
    assert.equal(to("22") + 3, to("25"));
});

test("a pick-up another rule has set is left to it", () => {
    const text = YOKE + ROW + "Sleeve: pick up 6 (8, 8, 10) sts.";
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const pickUp = /pick up 6 \(8, (8)/d.exec(text)!.indices![1]![0];
    assert.equal(dividingRowFixes(context, new Map(), new Map(), { sts: 1.2 }).get(pickUp), 10);
    assert.equal(dividingRowFixes(context, new Map(), new Map([[pickUp, 12]]), { sts: 1.2 }).has(pickUp), false);
});

test("rounds or a length that happen to match aren't the total after", () => {
    const plain = changes(YOKE + ROW);
    assert.equal(changes(YOKE + ROW + "You have 112 (122, 128, 138) sts.").length, plain.length + 1);
    for (const next of ["Work 112 (122, 128, 138) rounds.", "Knit 112 (122, 128, 138) cm."]) assert.deepEqual(changes(YOKE + ROW + next), plain);
});
