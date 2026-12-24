import assert from "node:assert/strict";
import { test } from "node:test";
import { findSizeListSlots } from "./matchRules.js";
import { numberAt, readNumber } from "./numberWords.js";
import { checkRowMultiple, findSpelledRepeats } from "./rowRepeats.js";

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
const repeats = (text: string, rows: number) => findSpelledRepeats(text, GAUGE, { sts: 20, rows }).filter(r => r.canChange).map(({ word, total }) => {
    assert.ok(text.slice(total.offset).startsWith(String(total.from)));
    assert.equal(readNumber(numberAt(text, word.offset)!), word.from);
    return [word.from, word.to, total.from, total.to];
});

test("a spelled-out repeat agrees with the total beside it", () => {
    // Sock C, with the "ti" of "times" missing from its font.
    const cuff = "Round 1: *k1, p1; repeat from * across round. Repeat Round 1 nineteen more \uFFFDmes (20 rounds total).";
    const leg = "Round 1: k2, *p1, k3; repeat from *. Round 2: Knit. Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total), or until";
    assert.deepEqual(repeats(cuff, 28), [[19, 11, 20, 12]]);
    assert.deepEqual(repeats(leg, 28), [[29, 17, 60, 36]]);
    for (let rows = 5; rows <= 80; rows++) {
        const [[, more, , total]] = repeats(leg, rows) as [[number, number, number, number]];
        assert.equal(total, 2 * (more + 1));
        assert.ok(more >= 1);
        assert.ok(total === 4 || Math.abs(total - 60 * rows / 48) <= 1, `${rows}: ${total}`);
    }
    assert.deepEqual(repeats(leg, 48), [[29, 29, 60, 60]]);
    assert.deepEqual(repeats(cuff.toUpperCase().replace("\uFFFDMES", "TIMES"), 28), [[19, 11, 20, 12]]);
    assert.deepEqual(repeats("Rnd 1: k1, p1. Repeat Rnd 1 nineteen more times (20 rnds total)", 28), [[19, 11, 20, 12]]);
});

test("rounds that work their last stitches aren't short rows", () => {
    for (const round of ["knit to last 5 (6, 7) sts, purl 5 (6, 7)", "knit to last 5 (5) 6 (6) sts, p5", "knit to last 5 sts, purl last 5 sts", "k5, knit remaining 55 sts", "k2, p1, repeat to last 2 sts, k2"]) {
        assert.deepEqual(repeats(`Round 1: ${round}. Round 2: knit. Repeat Rounds 1 and 2 nine more times (20 rounds total)`, 28), [[9, 5, 20, 12]], round);
    }
});

test("flat knitting ends on the same side", () => {
    for (let rows = 1; rows <= 80; rows++) {
        for (const [text, parity, repeated] of [
            ["Row 1: knit. Repeat Row 1 nineteen more times (20 rows total)", 0, 1],
            ["Row 1: knit. Repeat Row 1 eighteen more times (19 rows total)", 1, 1],
            ["Rows 1-3: knit. Repeat Rows 1-3 eight more times (27 rows total)", 1, 3],
            ["Row 1: knit. Row 2: purl. Repeat Rows 1 and 2 nine more times (20 rows total)", 0, 2],
        ] as const) {
            const [[, more, from, total]] = repeats(text, rows) as [[number, number, number, number]];
            assert.equal(total % 2, parity, `${rows}: ${text}`);
            assert.equal(total, repeated * (more + 1));
            assert.ok(more >= 1);
            assert.ok(total <= 3 * repeated || Math.abs(total - from * rows / 48) <= Math.max(repeated, 1), `${rows}: ${total}`);
        }
    }
    assert.deepEqual(repeats("Row 1: knit. Repeat Row 1 nineteen more times (20 rows total)", 30), [[19, 11, 20, 12]]);
});

test("a spelled-out repeat that isn't clearly even knitting is left as printed", () => {
    const leftAlone = (text: string, rows = 28) => {
        const found = findSpelledRepeats(text, GAUGE, { sts: 20, rows });
        assert.deepEqual(found.map(f => f.canChange), [false], text);
    };
    leftAlone("Round 1: knit. Round 2: purl. Repeat Rounds 1 and 2 nineteen more times (20 rounds total)");
    leftAlone("Round 1: knit. Repeat Round 1 nineteen more times (20 rounds total)", 0);
    for (const shaping of ["k2tog, knit to end", "knit to last 3 sts, SSK, k1", "(4 sts decreased)", "kfb, knit to end", "M1L, knit", "increase 1 st at each end",
        "knit 2 together, knit", "k2 together, knit", "k2togtbl, knit", "dec1, knit", "inc1, knit", "k1f&b, knit", "slip, slip, knit", "knit into front and back", "k1, p1 in next st, knit", "k1, yo, knit", "work the chart"]) {
        leftAlone(`Round 1: ${shaping}. Round 2: knit. Repeat Rounds 1 and 2 nine more times (20 rounds total)`);
        // Round 2 can say "as Round 1" without hiding what Round 1 is.
        for (const mention of ["Round 2: work as for Round 1 to end.", "Round 2: work as for Round 1.", "Round 2: knit. Work Rounds 1-2 once.", "Round 2: knit. Work Rounds 1-2: once."]) {
            leftAlone(`Round 1: ${shaping}. ${mention} Repeat Rounds 1 and 2 nine more times (20 rounds total)`);
        }
    }
    leftAlone("SWATCH Cast on 30. Row 1: knit. Row 2: purl. Repeat Rows 1 and 2 nineteen more times (40 rows total)");
    // Short rows, which go by the stitches.
    for (const row of ["knit to last 5 sts", "k to the last 5 (6, 7) s\uFFFDtches", "knit to last 5", "knit to last 5 (5) 6 (6) sts", "knit to 5 sts from end"]) {
        leftAlone(`Row 1: ${row}. Row 2: purl to last 5 sts. Repeat Rows 1 and 2 nine more times (20 rows total)`);
        leftAlone(`Row 1: purl. Row 2: ${row}. Repeat Rows 1 and 2 nine more times (20 rows total)`);
    }
    // The rounds aren't written out, so they could be anything.
    leftAlone("Repeat Round 1 nineteen more times (20 rounds total)");
    leftAlone("Round 1: knit. Repeat Rounds 1 and 2 nine more times (20 rounds total)");
    assert.deepEqual(findSpelledRepeats("Round 1: knit. Repeat Round 1 nineteen more times", GAUGE, GAUGE), []);
});

test("a repeat that drops to one takes the s off times", () => {
    const line = "Round 1: knit. Repeat Round 1 three more times (4 rounds total)";
    const [found] = findSpelledRepeats(line, GAUGE, { sts: 20, rows: 28 });
    assert.deepEqual([found!.word.to, found!.total.to, found!.canChange], [1, 2, true]);
    assert.equal(line.slice(0, found!.extraS) + line.slice(found!.extraS! + 1), line.replace("times", "time"));
    assert.equal(findSpelledRepeats(line, GAUGE, GAUGE)[0]!.extraS, undefined);
});
