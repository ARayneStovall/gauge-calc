import { test } from "node:test";
import assert from "node:assert/strict";
import { findPartLists, rescalePartCounts, settlePartTotals } from "./partCounts.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

const pattern = { sts: 20, rows: 28 };
const knitter = { sts: 22, rows: 30 };

function contextFor(text: string, size = "") {
    return { patternText: text, slots: findSizeListSlots(text), resolved: size ? resolveSizePosition(text, size) : null };
}

// Each change, as "printed>new", in order.
function changes(text: string, size = "", sections: any[] = [], ranges = new Map<number, { start: number; end: number }>()) {
    return rescalePartCounts(contextFor(text, size), sections, ranges, pattern, knitter).placed.map(p => `${p.from}>${p.to}`);
}

test("a total split into parts is split the same way at the new gauge", () => {
    // Pleione: "each" after a number ends it, and raglan lines stay as printed.
    const text = "Work rows 1 to 4 a total of 16 times. Fronts : 50 sts each Back : 102 sts Sleeves : 68 sts each Raglan : 3 sts each, 12 total Total : 350 sts Joining";
    const lists = findPartLists(contextFor(text), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 1);
    const values = [...lists[0]!.newValues.values()];
    // 2 fronts, a back, 2 sleeves and 4 raglan lines.
    assert.equal(values[0]! * 2 + values[1]! + values[2]! * 2 + values[3]! * 4, lists[0]!.newTotal);
    assert.equal(values[3], 3);
    assert.equal(lists[0]!.newTotal, 385);
});

test("a capital Each starts the next part", () => {
    // 393176.
    const text = "There are now a total of 144 sts, divided as follows: Back: 60 sts Each shoulder: 14 sts Front: 56 sts Row 6: knit.";
    assert.deepEqual(changes(text), ["60>66", "14>15", "56>62", "144>158"]);
});

test("parts in a set-up round add up to their section's count", () => {
    // Laura: no total printed, so the parts have to make the section's own count.
    const text = "Set-up Round: K20 sts (Back), PM, K4 sts (Sleeve), PM, K40 sts (Front), PM, K4 sts (Sleeve), PM, K20 sts (Back). SHORT ROWS";
    const sections = [{ name: "MOCK NECK", stitch_count: 88 }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    // 97 at this gauge, but the front has to stay as wide as the back.
    assert.deepEqual(changes(text, "", sections, ranges), []);
    settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    assert.equal((sections[0] as any).new_stitch_count, 96);
    assert.deepEqual(changes(text, "", sections, ranges), ["20>22", "40>44", "20>22"]);
    // Another section's count isn't enough without a printed total.
    assert.deepEqual(changes(text, "", sections, new Map([[0, { start: text.length, end: text.length + 10 }]])), []);
});

test("parts that don't add up are left alone", () => {
    assert.deepEqual(changes("[120 sts: 30 sts for each front, 20 sts for each sleeve, and 40 sts for back]"), []);
    // Nor do parts with no total and no section.
    assert.deepEqual(changes("[5 sts (each front), 2 sts (each shoulder seam), 44 sts (back)]"), []);
});

test("parts in pairs make an even total", () => {
    // Laura's 120 would be 132 at this gauge, which two fronts and two backs can make.
    const text = "(32 sts inc'd; 120 sts); 48 sts each Front/Back, 12 sts each sleeve. WORK RAGLAN";
    const sections = [{ name: "SHORT ROWS", stitch_count: 120 }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    // 121 at a gauge of 22 per 4 in, which pairs can't make.
    const odd = { sts: 22.2, rows: 30 };
    settlePartTotals(contextFor(text), sections, ranges, pattern, odd);
    assert.equal((sections[0] as any).new_stitch_count, 132);
});

test("later lists of the same parts grow by what the shaping adds", () => {
    // Turtle Dove: 8 sts increased a row, 2 to each part.
    const text = "[101 sts: 16 sts for each front, 17 sts for each sleeve, and 35 sts for back] Row 1: inc. Rep 4 times. [133 sts: 20 sts for each front, 21 sts for each sleeve, and 51 sts for back] Next";
    const lists = findPartLists(contextFor(text), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 2);
    const [first, second] = lists.map(l => [...l.newValues.values()]);
    // Each part gains about what it did in the pattern, scaled.
    const gain = (lists[1]!.newTotal - lists[0]!.newTotal) / (133 - 101);
    [4, 4, 16].forEach((printed, i) => assert.ok(Math.abs(second![i]! - first![i]! - printed * gain) <= 1));
    assert.equal(second![0]! * 2 + second![1]! * 2 + second![2]!, lists[1]!.newTotal);
});

test("plural parts count for both", () => {
    const text = "All sizes [349 sts: 58 sts for fronts, 59 sts for sleeves, and 115 sts for back] Cont";
    assert.equal(findPartLists(contextFor(text), [], new Map(), pattern, knitter).length, 1);
});

test("a part's count follows it to later steps", () => {
    const text = "Fronts : 50 sts each Back : 102 sts Sleeves : 72 sts each Total : 346 sts. Next row: place next 72 sts on hold, CO 11 sts. Sleeves: knit the 72 held sleeve sts. Work 72 rows.";
    const placed = rescalePartCounts(contextFor(text), [], new Map(), pattern, knitter).placed;
    const at = (phrase: string) => placed.find(p => p.offset === text.indexOf(phrase) + phrase.length - 2)?.to;
    const sleeves = at("Sleeves : 72");
    assert.ok(sleeves !== undefined && sleeves !== 72);
    assert.equal(at("place next 72"), sleeves);
    assert.equal(at("knit the 72"), sleeves);
    // A 72 that isn't the sleeves' stays.
    assert.equal(at("Work 72"), undefined);
});

test("the knitter's size is read from size lists", () => {
    const text = "Sizes S (M, L) Fronts : 20 (25, 30) sts each Back : 40 (50, 60) sts Total : 80 (100, 120) sts. CO 10 (12, 14) sts. K 4 (5, 6). Knit 2 (3, 4).";
    const placed = rescalePartCounts(contextFor(text, "M"), [], new Map(), pattern, knitter).placed;
    const to = (from: number) => placed.find(p => p.from === from)!.to;
    assert.deepEqual(placed.map(p => p.from), [25, 50, 100]);
    // 110 at this gauge, but two fronts as wide as the back make a multiple of 4.
    assert.equal(to(100), 108);
    assert.equal(to(25) * 2, to(50));
    assert.equal(to(25) * 2 + to(50), 108);
});
