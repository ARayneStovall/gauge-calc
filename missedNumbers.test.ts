// Numbers left at the pattern's gauge. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots } from "./matchRules.js";
import { findMissedNumbers } from "./missedNumbers.js";
import { resolveSizePosition, type ResolvedSize } from "./resolveSize.js";

const PATTERN = { sts: 14, rows: 23 };
const KNITTER = { sts: 22, rows: 31 };
const EIGHT: ResolvedSize = { position: 4, totalSizes: 8, labels: ["1", "2", "3", "4", "5", "6", "7", "8"], matchedLabel: "4" };

function find(text: string, { resolved = EIGHT as ResolvedSize | null, stamped = [] as string[], knitter = KNITTER } = {}) {
    const offsets = new Set(stamped.map(phrase => {
        const at = text.indexOf(phrase);
        assert.ok(at >= 0, phrase);
        return at;
    }));
    const missed = findMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved }, offsets, PATTERN, knitter);
    for (const { text: words, textIndex, original, offset } of missed ?? []) {
        assert.ok(words.slice(textIndex).startsWith(original), `${words} @${textIndex}`);
        assert.ok(text.slice(offset).startsWith(original));
    }
    return missed;
}
const brief = (missed: ReturnType<typeof find>) => missed!.map(({ original, kind, suggestion }) => [original, kind, suggestion]);

// Umber Cloud, shortened.
const UMBER = "COLLAR CO 88 (92) 96 (100) 100 (104) 104 (108) sts. YOKE "
    + "Short row 1 (increase round): M1R, PM, SM, k3, PM, M1L, k11 (12) 13 (14) 14 (15) 15 (16), M1R, PM, k1, turn. 8 sts increased. "
    + "Short row 2: Slip first stitch and create Double stitch, p1, SM, p13 (14) 15 (16) 16 (17) 17 (18), SM, p2, turn. "
    + "Repeat the short rows 5 (5) 5 (6) 6 (6) 8 (8) more times until a total of 14 (14) 14 (16) 16 (16) 18 (18) rows have been worked. "
    + "The stitch distribution: front – 67 (70) 73 (76) 78 (81) 83 (86) sts, 3 raglan sts. "
    + "BODY Work in knit stitches, place 51 (54) 57 (60) 62 (65) 67 (70) sleeve stitches on a strand, include the raglan stitches into the body, CO 6 (8) 10 (12) 16 (18) 22 (24) sts under each sleeve.";

test("lists what's left for the knitter's size, with a suggestion only for plain counts", () => {
    assert.deepEqual(brief(find(UMBER, { stamped: ["100) 100 (104"] })), [
        ["14", "stitches", null],
        ["16", "stitches", null],
        ["6", "times", null],
        ["16", "rows", null],
        ["76", "stitches", 119],
        ["60", "stitches", 94],
        ["12", "stitches", 19],
    ]);
});

test("the words around it only have the knitter's numbers", () => {
    const sleeve = find(UMBER)!.find(({ original }) => original === "60")!;
    assert.match(sleeve.text, /place 60 sleeve stitches on a strand, include/);
    const leading = find("Place (51) 54 (57) 60 (62) 65 (67) 70 sleeve stitches on hold.")!;
    assert.equal(leading[0]!.text, "Place 60 sleeve stitches on hold");
});

test("lengths, yarn, sizes and stitch repeats aren't counts", () => {
    for (const text of [
        "SIZE 1 (2) 3 (4) 5 (6) 7 (8) MEASUREMENTS",
        "Sizes 1 (2) 3 (4) – (-) – (-) only Rounds 1–4: Continue",
        "The sleeve should measure 35 (36) 37 (37) 38 (39) 40 (41) cm / 13.75 (14.25) 14.5 (14.5) 15 (15.25) 15.75 (16.25) inches",
        "MATERIALS Wool: 8 (9) 10 (10) 11 (12) 13 (14) skeins, color 8",
        "you need 80 (90) 100 (110) 120 (130) 140 (150) yards of yarn",
        "Work until sleeve measures 4 (5, 5, 6, 8, 11, 13, 14) from underarm",
        "work in garter stitch for 2 (2, 3, 3, 3, 3, 3, 4). Bind off",
        "Round 1: *P 6 (7) 7 (7) 7 (7) 7 (7), k1* rep *_* to end of round.",
        "Work 0 (0) 0 (0) 1 (1) 2 (2) more times",
    ]) assert.deepEqual(find(text), [], text);
    // A marker, not metres.
    assert.equal(find("knit 35 (39) 43 (47) 51 (55) 59 (63) M, knit 2")!.length, 1);
});

test("nothing is missed at the pattern's gauge, or where scaling changes nothing", () => {
    assert.deepEqual(find(UMBER, { knitter: PATTERN }), []);
    assert.deepEqual(brief(find(UMBER, { knitter: { sts: 14, rows: 31 } })), [["6", "times", null], ["16", "rows", null]]);
    assert.deepEqual(find("CO 2 (2) 2 (2) 4 (4) 4 (4) sts", { knitter: { sts: 15, rows: 23 } }), []);
});

test("a rate isn't scaled on its own", () => {
    assert.deepEqual(brief(find("Pick up 3 (3) 3 (4) 4 (4) 5 (5) sts in every 4 (4) 4 (5) 5 (5) 6 (6) rows.")), [["4", "stitches", null], ["5", "rows", null]]);
});

test("parts for some sizes go by their own heading", () => {
    const labels = ["S", "M", "L", "XL", "XXL"];
    const text = "All sizes: CO 60 (62, 64, 66, 68) sts. XL (XXL) cuff decrease: knit 40 (44) sts. All sizes: knit 50 (52, 54, 56, 58) sts.";
    const at = (position: number) => brief(find(text, { resolved: { position, totalSizes: 5, labels, matchedLabel: labels[position - 1]! } })).map(([original]) => original);
    assert.deepEqual(at(2), ["62", "52"]);
    assert.deepEqual(at(5), ["68", "44", "58"]);
    // The heading isn't one of its own numbers.
    const copper = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Sizes - (-) - (-) - (-) 7 (8) only Rounds 1–2: Continue.";
    assert.deepEqual(find(copper, { resolved: { ...EIGHT, position: 7, matchedLabel: "7" } }), []);
});

test("ranges count as one number", () => {
    const text = "You should have approximately 90-92 (94-96, 98-100) sts.";
    const resolved = { position: 2, totalSizes: 3, labels: ["S", "M", "L"], matchedLabel: "M" };
    assert.deepEqual(brief(find(text, { resolved })), [["94-96", "stitches", null]]);
    assert.deepEqual(find(text, { resolved, stamped: ["94-96"] }), []);
});

test("a pattern with no sizes can't be checked", () => {
    assert.equal(find("Cast on 80 sts.", { resolved: null }), null);
    assert.equal(resolveSizePosition("Cast on 80 sts.", "S"), null);
});
