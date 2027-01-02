import { test } from "node:test";
import assert from "node:assert/strict";
import { setupRowFixes } from "./setupRows.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

const SIZES = "Sizes: S (M, L, XL) ";

// Each change as "printed>new", in order, with the total after "cast on" (or
// the one before "sts -") stamped as `total`.
function changes(body: string, total: number, totalAt: RegExp = /cast on \d+ \(\d+, (\d+)/i, size = "L") {
    const text = SIZES + body;
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, size) };
    const at = totalAt.exec(text)!;
    const offset = at.index + at[0].length - at[1]!.length;
    const fixes = setupRowFixes(context, new Map([[offset, total]]), new Set(), new Map());
    return [...fixes].sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

test("the sides take the change and the panel stays", () => {
    const text = "Cast on 62 (68, 74, 80) sts. Set up Row: K22 (25, 28, 31), pm, p1, k16, p1, pm, knit to end.";
    // 74 is two sides of 28 and 18 in the middle.
    assert.deepEqual(changes(text, 80), ["28>31"]);
});

test("a repeated panel stays, and rows that name a side follow it", () => {
    const text = "Cast on 118 (134, 160, 176) sts. Row 1: P9 (17, 9, 17), PM, (k16, p5) 4 (4, 6, 6) times, k16, PM, p9 (17, 9, 17). Row 2: P9 (17, 9, 17), SM, work the cable to last 9 (17, 9, 17) sts, SM, p9 (17, 9, 17).";
    assert.deepEqual(changes(text, 146, /cast on \d+ \((\d+)/i, "M"), ["17>23", "17>23", "17>23", "17>23", "17>23"]);
});

test("a run the same in every size stays, with the total printed after", () => {
    const text = "Place markers: K 5 (8, 11, 14) sts, PM, K53 sts (all sizes), PM, K 6 (9, 12, 15) sts. - 64 (70, 76, 82) sts";
    assert.deepEqual(changes(text, 78, /- \d+ \(\d+, (\d+)/), ["11>12", "12>13"]);
});

test("a row that doesn't add up to the total in every size is left alone", () => {
    const text = "Cast on 62 (68, 75, 80) sts. Set up Row: K22 (25, 28, 31), pm, p1, k16, p1, pm, knit to end.";
    assert.deepEqual(changes(text, 80), []);
});

test("a row with stitches that can't be counted is left alone", () => {
    const text = "Cast on 62 (68, 74, 80) sts. Row 1: P1fb, yo, K22 (25, 28, 31), pm, p18, pm, k22 (25, 28, 31).";
    assert.deepEqual(changes(text, 80), []);
});

// A change set with more than a total: other rules' fixes, and this rule's own
// from an earlier pass.
function run(body: string, total: number, extra: { stamped?: Array<[RegExp, number]>; fixes?: Array<[RegExp, number]>; ours?: RegExp[] } = {}) {
    const text = SIZES + body;
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    // The offset of a pattern's first group.
    const offsetOf = (pattern: RegExp) => new RegExp(pattern.source, pattern.flags + "d").exec(text)!.indices![1]![0];
    const totalAt = offsetOf(/cast on \d+ \(\d+, (\d+)/i);
    const pairs = (list: Array<[RegExp, number]> = []) => list.map(([p, v]) => [offsetOf(p), v] as [number, number]);
    const fixes = setupRowFixes(context, new Map([[totalAt, total], ...pairs(extra.stamped)]), new Set((extra.ours ?? []).map(offsetOf)), new Map(pairs(extra.fixes)));
    return [...fixes].sort(([a], [b]) => a - b).map(([o, to]) => `${/^\d+/.exec(text.slice(o))![0]}>${to}`);
}

const CAST_ON = "Cast on 62 (68, 74, 80) sts. Row: ";

test("one matching end that can't share leaves the row alone", () => {
    assert.deepEqual(run(CAST_ON + "K22 (25, 28, 31), pm, p18, pm, k21 (24, 27, 30), k1.", 90), []);
});

test("a panel another rule has changed counts as stamped", () => {
    const body = CAST_ON + "K18 (21, 24, 27), pm, k16, p10, pm, k18 (21, 24, 27).";
    // 90 less 20 and 10 is 30 a side.
    assert.deepEqual(run(body, 90, { stamped: [[/k(16),/, 20]] }), ["24>30", "24>30"]);
});

test("later rows with other marker spellings follow", () => {
    const body = "Cast on 152 (156, 160, 164) sts. Row 1: P22 (24, 26, 28), slm, k108, slm, p22 (24, 26, 28). Row 2: P22 (24, 26, 28), sl m, work the cable to last 22 (24, 26, 28) sts, slip marker, purl 22 (24, 26, 28).";
    assert.deepEqual(run(body, 176), Array(5).fill("26>34"));
});

test("a decrease isn't read as a run", () => {
    assert.deepEqual(run(CAST_ON + "K22 (25, 28, 31), pm, p18, pm, k20 (23, 26, 29) k2tog.", 90), []);
});

test("a number another rule set is left to it, and so is its row", () => {
    const body = CAST_ON + "K28 (31, 28, 31), pm, p18, pm, k28 (31, 28, 31).";
    assert.deepEqual(run(body.replaceAll("K28 (31, 28, 31)", "K22 (25, 28, 31)").replaceAll("k28 (31, 28, 31)", "k22 (25, 28, 31)"), 90,
        { fixes: [[/K22 \(25, (28)/, 40]] }), []);
});

test("its own earlier fix doesn't lock the row, and a newer total wins", () => {
    const body = CAST_ON + "K22 (25, 28, 31), pm, p18, pm, k22 (25, 28, 31).";
    const ours = [/K22 \(25, (28)/, /k22 \(25, (28)/];
    const extra = { stamped: [[ours[0]!, 36], [ours[1]!, 36]] as Array<[RegExp, number]>, ours };
    assert.deepEqual(run(body, 90, { ...extra, fixes: [[/cast on \d+ \(\d+, (\d+)/i, 80]] }), ["28>31", "28>31"]);
    // Back to the printed total: nothing to change.
    assert.deepEqual(run(body, 90, { ...extra, fixes: [[/cast on \d+ \(\d+, (\d+)/i, 74]] }), []);
});

test("a row after a lead-in comma is read", () => {
    assert.deepEqual(run("Cast on 62 (68, 74, 80) sts. Next row (RS), K22 (25, 28, 31), pm, p18, pm, k22 (25, 28, 31).", 90), ["28>36", "28>36"]);
});

test("a row ending in a plain number and a period is read", () => {
    assert.deepEqual(run("Cast on 68 (71, 74, 77) sts. Row: K22 (25, 28, 31), pm, p18, pm, k28.", 90), ["28>44"]);
});
