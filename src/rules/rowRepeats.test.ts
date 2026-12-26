import assert from "node:assert/strict";
import { test } from "node:test";
import { findSizeListSlots } from "./matchRules.js";
import { numberAt, readNumber } from "./numberWords.js";
import { checkRowMultiple } from "./rowRepeats.js";

const check = (patternText: string, rows: number, multiple: number, position = 3, totalSizes = 6) => checkRowMultiple(rows, multiple, { start: 0, end: patternText.length }, {
    patternText, slots: findSizeListSlots(patternText), resolved: { position, totalSizes, labels: [], matchedLabel: null },
});

test("sizes that end at different points of the repeat rule it out", () => {
    // The dog sweater, size S: 5 and 7 rows can't be 2-row repeats.
    const ribbing = "Back ribbing Work 5 (5) 6 (6) 7 (7) rows in rib (K1, P1)";
    assert.equal(check(ribbing, 6, 2), 1);
    assert.equal(check(ribbing, 6, 1), 1);
    // Whole repeats apart, so there's nothing wrong with it, odd or even.
    assert.equal(check("Work 14 (16) 18 (20) 24 (26) rounds even", 18, 2), 2);
    assert.equal(check("together must be 29 (29) 31 (31) 33 (33) rows", 31, 2), 2);
    assert.equal(check("Work 14 (16) 18 (20) 24 (26) rounds even", 18, 4), 2);
});

test("a chart keeps its repeat when rib before it has the same count", () => {
    const rib = "Work in rib (k1, p1) for 24 rounds.", chart = "Work the lace chart for 24 rounds.";
    assert.equal(check(`${rib} ${chart}`, 24, 8), 8);
    assert.equal(check(`${chart} ${rib}`, 24, 8), 8);
    assert.equal(check(`${rib} Change to the lace chart. Work 24 rounds.`, 24, 8), 8);
    assert.equal(check(`${rib} Work 24 rounds in pattern.`, 24, 8), 8);
    // Plain knitting and mentions of the rib don't have a repeat.
    for (const other of [rib, "When 24 rounds have been worked, change needles.", "Knit 24 rounds.", "After 24 rounds of rib pattern, stop."]) {
        assert.equal(check(`${rib} ${other}`, 24, 2), 1, other);
    }
});

test("only lists of rows or repeats say how long the repeat is", () => {
    const first = (text: string, rows: number, multiple: number) => check(text, rows, multiple, 1, 3);
    assert.equal(first("Place a marker after 24 (28, 30), then work the lace chart for 24 (32, 40) rounds", 24, 8), 8);
    assert.equal(first("Place a marker after 24 (28, 30), then work the lace chart", 24, 8), 8);
    assert.equal(first("Work 24 (28, 32) rounds of the chart", 24, 8), 4);
    // A split-body top counts repeats, not rows. A count of rows comes first.
    assert.equal(first("Repeat from row 9 to row 12 a total of 11 (12, 13) times", 11, 4), 1);
    assert.equal(first("Repeat from round 5 to round 8 a total of 16 (17, 18) Example Pattern - Top | © Example Co 2026 times", 16, 4), 1);
    assert.equal(first("Repeat 24 (25, 26) times. Work 24 (32, 40) rounds", 24, 8), 8);
});

test("plain rib in rounds is the same every round", () => {
    assert.equal(check("Work in rib stitch pattern [k1, p1] until 20 rounds have been completed", 20, 2), 1);
    assert.equal(check("in rounds in rib stitch (k2, p2). Continue until 10 rounds have been worked", 10, 2), 1);
    // Flat, it has a right and a wrong side.
    assert.equal(check("Continue in rib stitch pattern [k1, p1] until 20 rows have been completed", 20, 2), 2);
    assert.equal(check("Work 10 rnds in 1x1 rib (k1, p1)", 10, 2), 1);
    assert.equal(check("Work 1x1 rib (k1, p1) for 10 rounds", 10, 2), 1);
    // Broken rib and the like do repeat.
    for (const name of ["broken", "twisted", "fisherman's", "half", "broken 1x1"]) {
        assert.equal(check(`Work in ${name} rib (k1, p1) pattern for 20 rounds`, 20, 2), 2, name);
        assert.equal(check(`Work 20 rounds in ${name} rib (k1, p1)`, 20, 2), 2, name);
    }
    assert.equal(check("Round 1: [k1, p1]. Round 2: knit. Work 20 rounds in broken rib", 20, 2), 2);
    assert.equal(check("Work 20 rounds in lace", 20, 4), 4);
});

test("rib nearby doesn't make the next stitch pattern rib", () => {
    assert.equal(check("Work 1 inch in rib [k2, p2]. Change to the lace chart and work 24 rounds.", 24, 8), 8);
    assert.equal(check("Work in rib (k1, p1) for 2 inches, then work the cable chart for 24 rounds.", 24, 8), 8);
    assert.equal(check("Work the chart for 24 rounds, then finish in rib (k1, p1).", 24, 8), 8);
});

const GAUGE = { sts: 32, rows: 48 };
