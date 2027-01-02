import { test } from "node:test";
import assert from "node:assert/strict";
import { rowsBetweenFixes } from "./rowsBetweenLists.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented throughout, size L of 4. The sleeves gain one a row. The fronts gain
// one in Rows 3, 7, 11, ...: by size 5, 5, 5 and 6 of them after the first rows.
// Two fronts are the back.
const FIRST = "Sizes: S (M, L, XL) Continue until 10 (12, 14, 16) rows have been worked. Now: left front 20 (21, 23, 24) sts, shoulder 9 (9, 11, 11) sts, back 50 (52, 56, 60) sts, shoulder 9 (9, 11, 11) sts, right front 20 (21, 23, 24) sts. ";
const ROWS = "Continue until 20 (22, 20, 24) rows have been worked from here. Work a neck increase in every 4th row, counting from Row 3";
const LIMIT = ", until 9 (10, 10, 12) increases have been worked";
const SECOND = ". Now: left front 25 (26, 28, 30) sts, sleeve 29 (31, 31, 35) sts, back 50 (52, 56, 60) sts, sleeve 29 (31, 31, 35) sts, right front 25 (26, 28, 30) sts. ";
const PART = /(front|shoulder|sleeve|back) \d+ \(\d+, (\d+), \d+\) sts/dg;

// Each change as "printed>new", in order, with the first rows and list as
// another rule left them.
function changes(text: string, rows = 16, parts = [26, 13, 62, 13, 26], ratio = { sts: 8 / 7, rows: 1.5 }, settled?: Set<number>) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const numbers = [...text.matchAll(PART)].map(m => ({ start: m.index, end: m.index + m[0].length, offset: m.indices![2]![0], value: Number(m[2]), parts: [m[1]!], weight: 1, fixed: false }));
    const runs = [numbers.slice(0, 5), numbers.slice(5)].map(own => ({ start: own[0]!.start, end: own.at(-1)!.end, numbers: own }));
    const stamped = new Map([[text.indexOf("14, 16) rows"), rows], ...runs[0]!.numbers.map((n, i) => [n.offset, parts[i]!] as [number, number])] as Array<[number, number]>);
    return [...rowsBetweenFixes(context, runs, stamped, new Map(), ratio, settled)].filter(([o]) => o > runs[0]!.end)
        .sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

test("the rows are as many as make the sleeves, and the fronts stop at half the back", () => {
    // 35.4 by the gauge: 13 + 22. Rows 19, 23, 27, 31 and 35 take 26 to 31.
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND), ["20>22", "10>11", "28>31", "31>35", "56>62", "31>35", "28>31"]);
    // A back of 60 needs one fewer, so the limit is the printed one.
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND, 16, [26, 13, 60, 13, 26]), ["20>22", "28>30", "31>35", "56>60", "31>35", "28>30"]);
});

test("the fronts take no more increases than there are rows for", () => {
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND, 16, [26, 13, 66, 13, 26]), ["20>22", "10>11", "28>31", "31>35", "56>66", "31>35", "28>31"]);
});

test("with no limit printed, the fronts have every increase the rows make", () => {
    assert.deepEqual(changes(FIRST + ROWS + SECOND, 16, [26, 13, 60, 13, 26]), ["20>22", "28>31", "31>35", "56>60", "31>35", "28>31"]);
});

test("nothing moves when it isn't clear which rows the increases are in", () => {
    // Even counts of rows fit Row 4 as well as Row 3.
    assert.deepEqual(changes(FIRST + ROWS.replace(", counting from Row 3", "") + LIMIT + SECOND), []);
    // And Row 5 isn't what was counted.
    assert.deepEqual(changes(FIRST + ROWS.replace("from Row 3", "from Row 5") + LIMIT + SECOND), []);
});

test("nothing moves when a part's gain isn't the rows' in every size", () => {
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND.replaceAll("29 (31, 31, 35)", "29 (31, 31, 34)")), []);
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND.replace("50 (52, 56, 60)", "50 (52, 57, 60)")), []);
});

test("at the pattern's gauge nothing changes", () => {
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND, 14, [23, 11, 56, 11, 23], { sts: 1, rows: 1 }), []);
});

test("a pattern with no row gauge changes nothing, and ends", () => {
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND, 16, [26, 13, 62, 13, 26], { sts: 8 / 7, rows: Infinity }), []);
});

test("numbers that are right as printed are still settled", () => {
    const settled = new Set<number>();
    assert.deepEqual(changes(FIRST + ROWS + LIMIT + SECOND, 14, [23, 11, 56, 11, 23], { sts: 1, rows: 1.2 }, settled), []);
    assert.ok(settled.has((FIRST + ROWS).indexOf("20, 24) rows")));
});
