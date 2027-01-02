import { test } from "node:test";
import assert from "node:assert/strict";
import { plainRowsNotes } from "./plainRows.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

// Invented throughout, size L of 4: 14 rows, then 20 more, a stitch on the
// sleeve for each, then 8 rounds.
const FIRST = "Sizes: S (M, L, XL) Continue until 10 (12, 14, 16) rows have been worked. Now: sleeve 9 (9, 11, 11) sts, back 50 (52, 56, 60) sts. ";
const SECOND = "Continue until 20 (22, 20, 24) rows have been worked from here. Now: sleeve 29 (31, 31, 35) sts, back 50 (52, 56, 60) sts. ";
const THIRD = "Repeat these until 8 rounds have been worked. Now: sleeve 37 (39, 39, 43) sts, back 58 (60, 64, 68) sts. ";
const PART = /(sleeve|back) \d+ \(\d+, (\d+), \d+\) sts/dg;

// The notes as "text @ the number", for a pattern at 20 rows to 4in. Every
// number is settled, as `now` or as printed, except the ones in `missed`.
function notes(text: string, knitterRows: number, now: Record<string, number> = {}, missed: string[] = []) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const numbers = [...text.matchAll(PART)].map(m => ({ start: m.index, end: m.index + m[0].length, offset: m.indices![2]![0], value: Number(m[2]), parts: [m[1]!], weight: 1, fixed: false }));
    const runs = [0, 2, 4].flatMap(k => numbers[k] ? [{ start: numbers[k].start, end: numbers[k + 1]!.end, numbers: numbers.slice(k, k + 2) }] : []);
    const latest = new Map([...text.matchAll(/\d+/g)].map(m => [m.index, Number(m[0])]));
    for (const [near, to] of Object.entries(now)) latest.set(text.indexOf(near), to);
    for (const near of missed) latest.delete(text.lastIndexOf(near));
    return plainRowsNotes(context, runs, latest, new Set(), { rows: knitterRows / 20 }, knitterRows).map(n => `${n.text} @ ${/^\d+/.exec(text.slice(n.offset))![0]}`);
}

test("sections that come out short get the rows they lack after the last list", () => {
    // 42 rows are 52.5 at 25 to 4in.
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 25), ["then work 10 more rounds, no increases @ 64"]);
    assert.deepEqual(notes(FIRST + SECOND, 25), ["then work 8 more rows, no increases @ 56"]);
});

test("the rows already added count", () => {
    // 20 rows are now 24, and the sleeve 4 more.
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 25, { "20, 24) rows": 24, "31, 35) sts, back 50": 35, "39, 43)": 43 }), ["then work 6 more rounds, no increases @ 64"]);
});

test("half an inch short is the least that gets a note", () => {
    // 42 rows are 46.2 at 22, 4.2 short: 0.76 in. With 44 it's 2.2: 0.4 in.
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 22), ["then work 4 more rounds, no increases @ 64"]);
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 22, { "14, 16) rows": 16 }), []);
    // 52.5 at 25, with 49.375: exactly half an inch.
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 25, { "14, 16) rows": 21.375 }), ["then work 4 more rounds, no increases @ 64"]);
    // Right or too long.
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 20), []);
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 16), []);
});

test("no note where the knitter has rows to work out", () => {
    assert.deepEqual(notes(FIRST + SECOND + THIRD, 25, {}, ["14, 16) rows"]), []);
    assert.deepEqual(notes(FIRST + SECOND, 25, {}, ["20, 24) rows", "31, 35)", "56, 60) sts"]), []);
});

test("no note where the rows and the parts don't agree", () => {
    // Counted from the start, not from the last list.
    assert.deepEqual(notes(FIRST + SECOND.replace("20 (22, 20, 24)", "30 (34, 34, 40)"), 25), []);
    // The new rows aren't what the new sleeve gains.
    assert.deepEqual(notes(FIRST + SECOND, 25, { "20, 24) rows": 24 }), []);
});

test("no note where the pattern goes on to a length", () => {
    assert.deepEqual(notes(FIRST + SECOND + THIRD + "Knit until the yoke measures 20 cm.", 25), []);
});

test("a pattern with no row gauge gets no note", () => {
    const text = FIRST + SECOND;
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "L") };
    const numbers = [...text.matchAll(PART)].map(m => ({ start: m.index, end: m.index + m[0].length, offset: m.indices![2]![0], value: Number(m[2]), parts: [m[1]!], weight: 1, fixed: false }));
    const runs = [0, 2].map(k => ({ start: numbers[k]!.start, end: numbers[k + 1]!.end, numbers: numbers.slice(k, k + 2) }));
    const latest = new Map([...text.matchAll(/\d+/g)].map(m => [m.index, Number(m[0])]));
    assert.deepEqual(plainRowsNotes(context, runs, latest, new Set(), { rows: Infinity }, 25), []);
});
