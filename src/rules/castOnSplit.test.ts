import { test } from "node:test";
import assert from "node:assert/strict";
import { readCastOnSplit } from "./castOnSplit.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";

const pattern = { sts: 22, rows: 30 };
const knitter = { sts: 18, rows: 24 };

const split = "Sizes S (M, L, XL). Back: Cast on 80 (88, 96, 104) sts as follows: cast on 20 (23, 26, 29) sts, PM, cast on 40 (42, 44, 46) sts (= neck), PM, cast on 20 (23, 26, 29) sts. ";
const front = (grown: string) => "Left front: pick up and knit 20 (23, 26, 29) sts along the left shoulder. Pick up 1 st in each st along the shoulder. "
    + `Increase 1 st a total of 4 (4, 5, 5) times = ${grown} sts. Cast on 2 sts. Cast on 3 sts. Place the 29 (32, 36, 39) sts on hold. `
    + "Right front: pick up and knit 20 (23, 26, 29) sts along the right shoulder. Increase 1 st a total of 4 (4, 5, 5) times = 24 (27, 31, 34) sts. "
    + "Cast on 2 sts. Cast on 3 sts = 29 (32, 36, 39) sts. Cast on 22 (24, 24, 26) sts, knit the left front = a total of 80 (88, 96, 104) sts.";

function read(text: string, size = "M", at = knitter) {
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, size) };
    return readCastOnSplit(context, pattern, at);
}

const changes = (text: string) => read(text).placed.map(p => `${p.from}>${p.to}`);

test("a shoulder, neck, shoulder cast-on carries its shoulder through the front", () => {
    // 88 is 72: shoulders 19 and the neck 34. The front's halves are 19, then
    // 23 and 28, and the middle 72 - 2 x 28.
    assert.deepEqual(changes(split + front("24 (27, 31, 34)")), [
        "88>72", "23>19", "42>34", "23>19",
        "23>19", "27>23", "32>28",
        "23>19", "27>23", "32>28", "24>16", "88>72",
    ]);
});

test("a count that doesn't add up in every size ends that half", () => {
    // Size XL's increases come to 34, not 35.
    const found = changes(split + front("24 (27, 31, 35)"));
    assert.deepEqual(found.slice(4), ["23>19", "23>19", "27>23", "32>28", "24>16", "88>72"]);
});

test("parts that don't make the total are left alone", () => {
    assert.deepEqual(changes(split.replace("80 (88, 96, 104)", "80 (88, 96, 106)")), []);
});

const shortRows = "Row 1: K 5 (6, 7, 8) sts. Turn. Row 3: K until 5 (5, 6, 6) sts past the previous turn. Turn. Work row 3-4 a total of 3 (3, 3, 3) times. ";
const backShortRows = "Work row 3-4 a total of 3 (3, 3, 3) times. ";
const frontShortRows = front("24 (27, 31, 34)").replace("shoulder. ", `shoulder. ${shortRows}`);
const withShortRows = split + backShortRows + frontShortRows;

test("a shoulder too narrow for its short rows gets a note", () => {
    // Size M's short rows use 6 + 3 x 5 = 21 of 23 stitches, and 72 sts
    // leaves a shoulder of 19: 2 turns fit.
    assert.deepEqual(read(withShortRows).notes.map(n => n.text), ["shoulder is 19 sts: on back and front work short rows 3-4 2 times, not 3"]);
    assert.deepEqual(read(withShortRows, "M", pattern).notes, []);
});

test("the note sits where the back says how often to turn", () => {
    assert.equal(read(withShortRows).notes[0]!.offset, split.length + backShortRows.indexOf("3 (3") + "3 (".length);
    // With no rows on the back, it sits with the front's and speaks of them only.
    const [note] = read(split + frontShortRows).notes;
    assert.equal(note!.text, "shoulder is 19 sts: work short rows 3-4 2 times, not 3");
    assert.ok(note!.offset > split.length);
});

test("one turn is said as once", () => {
    // 88 is 56: a shoulder of 15 holds 6 stitches and one turn of 5.
    assert.deepEqual(read(withShortRows, "M", { sts: 14, rows: 24 }).notes.map(n => n.text),
        ["shoulder is 15 sts: on back and front work short rows 3-4 once, not 3 times"]);
});

test("nothing changes when the halves leave no middle", () => {
    // 88 is 32: a shoulder of 7 grows to 16 with the 9 stitches added as
    // printed, and two of those are all of the front already.
    const found = read(split + front("24 (27, 31, 34)"), "M", { sts: 8, rows: 24 });
    assert.deepEqual(found, { placed: [], kept: [], notes: [] });
});

test("a shoulder that is the same in every size is still carried to the front", () => {
    const text = "Sizes S (M). Cast on 80 (90) sts as follows: cast on 20 sts, PM, cast on 40 (50) sts, PM, cast on 20 sts. "
        + "Left front: pick up and knit 20 sts along the left shoulder. ";
    assert.deepEqual(changes(text), ["90>74", "20>16", "50>42", "20>16", "20>16"]);
});

test("a count that comes out as printed is kept", () => {
    // 80 is 78: shoulders 19, and the neck stays 40.
    const text = "Sizes S (M). Cast on 80 (80) sts as follows: cast on 20 (20) sts, PM, cast on 40 (40) sts, PM, cast on 20 (20) sts. ";
    const found = read(text, "M", { sts: 21.45, rows: 24 });
    assert.equal(found.placed.map(p => `${p.from}>${p.to}`).join(), "80>78,20>19,20>19");
    assert.deepEqual(found.kept, [text.indexOf("40 (40)") + "40 (".length]);
});

test("a shoulder narrower than the first turn is said to be", () => {
    // Size M: 20 + 3 x 1 is all 23 printed stitches, and 19 is left.
    const text = withShortRows.replace("K 5 (6, 7, 8)", "K 17 (20, 23, 26)").replace("5 (5, 6, 6) sts past", "1 (1, 1, 1) sts past");
    assert.deepEqual(read(text).notes.map(n => n.text),
        ["shoulder is 19 sts: too few for the first short row turn, leave out the short rows on back and front"]);
});
