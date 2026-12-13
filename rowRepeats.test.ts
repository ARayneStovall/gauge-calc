import assert from "node:assert/strict";
import { test } from "node:test";
import { findSizeListSlots } from "./matchRules.js";
import { checkRowMultiple, rescaleSpelledRepeats } from "./rowRepeats.js";

const check = (patternText: string, rows: number, multiple: number, position = 3, totalSizes = 6) => checkRowMultiple(rows, multiple, { start: 0, end: patternText.length }, {
    patternText, slots: findSizeListSlots(patternText), resolved: { position, totalSizes, labels: [], matchedLabel: null },
});

test("sizes that end at different points of the repeat rule it out", () => {
    // Edinburgh, size S: 5 and 7 rows can't be 2-row repeats.
    const ribbing = "Back ribbing Work 5 (5) 6 (6) 7 (7) rows in rib (K1, P1)";
    assert.equal(check(ribbing, 6, 2), 1);
    assert.equal(check(ribbing, 6, 1), 1);
    // Whole repeats apart, so there's nothing wrong with it, odd or even.
    assert.equal(check("Work 14 (16) 18 (20) 24 (26) rounds even", 18, 2), 2);
    assert.equal(check("together must be 29 (29) 31 (31) 33 (33) rows", 31, 2), 2);
    assert.equal(check("Work 14 (16) 18 (20) 24 (26) rounds even", 18, 4), 2);
});

test("plain rib in rounds is the same every round", () => {
    assert.equal(check("Work in rib stitch pattern [k1, p1] until 20 rounds have been completed", 20, 2), 1);
    assert.equal(check("in rounds in rib stitch (k2, p2). Continue until 10 rounds have been worked", 10, 2), 1);
    // Flat, it has a right and a wrong side.
    assert.equal(check("Continue in rib stitch pattern [k1, p1] until 20 rows have been completed", 20, 2), 2);
    // Broken rib and the like do repeat.
    assert.equal(check("Round 1: [k1, p1]. Round 2: knit. Work 20 rounds in broken rib", 20, 2), 2);
    assert.equal(check("Work 20 rounds in lace", 20, 4), 4);
});

const GAUGE = { sts: 32, rows: 48 };
const repeats = (text: string, rows: number) => rescaleSpelledRepeats(text, GAUGE, { sts: 20, rows }).map(({ offset, from, to }) => {
    assert.ok(/^(?:\d+|[a-z-]+)/.test(text.slice(offset)));
    return [from, to];
});

test("a spelled-out repeat agrees with the total beside it", () => {
    // Broken Record, with the "ti" of "times" missing from its font.
    const cuff = "Repeat Round 1 nineteen more �mes (20 rounds total).";
    const leg = "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total), or until";
    assert.deepEqual(repeats(cuff, 28), [[19, 11], [20, 12]]);
    assert.deepEqual(repeats(leg, 28), [[29, 17], [60, 36]]);
    for (let rows = 5; rows <= 80; rows++) {
        const [[, more], [, total]] = repeats(leg, rows) as [[number, number], [number, number]];
        assert.equal(total, 2 * (more + 1));
        assert.ok(more >= 1);
        assert.ok(total === 4 || Math.abs(total - 60 * rows / 48) <= 1, `${rows}: ${total}`);
    }
    assert.deepEqual(repeats(leg, 48), [[29, 29], [60, 60]]);
});

test("a spelled-out repeat that doesn't add up is left alone", () => {
    assert.deepEqual(repeats("Repeat Rounds 1 and 2 nineteen more times (20 rounds total)", 28), []);
    assert.deepEqual(repeats("Repeat Round 1 nineteen more times", 28), []);
    assert.deepEqual(rescaleSpelledRepeats("Repeat Round 1 nineteen more times (20 rounds total)", GAUGE, { sts: 20, rows: 0 }), []);
});
