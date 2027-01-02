import { test } from "node:test";
import assert from "node:assert/strict";
import { listTotalFixes } from "./listTotals.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented throughout, size L of 4.
const LIST = "Sizes: S (M, L, XL) Now 108 (116, 124, 132) sts: front 54 (58, 62, 66) sts, back 54 (58, 62, 66) sts. ";
const PART = /(front|back) \d+ \(\d+, (\d+), \d+\) sts/dg;

// Each change as "printed>new", with the total stamped as 142 and each part as
// 71, and then the parts set to `parts` by the rows before the list.
function changes(text: string, parts: number[], lists = 1) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const numbers = [...text.matchAll(PART)].map(m => ({ offset: m.indices![2]![0], value: Number(m[2]), parts: [m[1]!], weight: 1, fixed: false, at: m.index, end: m.index + m[0].length }));
    const total = { offset: text.indexOf("124, 132) sts: ") };
    const runs = Array.from({ length: lists }, (_, i) => ({ start: numbers[2 * i]!.at, end: numbers[2 * i + 1]!.end, numbers: numbers.slice(2 * i, 2 * i + 2), total }));
    const totals = [...text.matchAll(/108 \(116, (124), 132\)/dg)].map(m => m.indices![1]![0]);
    const stamped = new Map<number, number>([...totals.map((at): [number, number] => [at, 142]), ...numbers.map((n): [number, number] => [n.offset, 71])]);
    const set = new Map(parts.map((to, i) => [numbers[i]!.offset, to]));
    return [...listTotalFixes(context, runs, stamped, set, set)].sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

test("the total is what the parts make once the rows have set them", () => {
    assert.deepEqual(changes(LIST, [73, 73]), ["124>146"]);
    assert.deepEqual(changes(LIST, []), []);
});

test("the same total given again follows", () => {
    assert.deepEqual(changes(LIST + "Work 4 rounds. You still have 108 (116, 124, 132) sts. ", [73, 73]), ["124>146", "124>146"]);
    assert.deepEqual(changes(LIST + "Work 108 (116, 124, 132) rounds. ", [73, 73]), ["124>146"]);
});

test("a total two lists share is the first one's", () => {
    const second = "Later: front 54 (58, 62, 66) sts, back 54 (58, 62, 66) sts. ";
    assert.deepEqual(changes(LIST + second, [73, 73, 75, 75], 2), ["124>146"]);
});
