// Finding the knitter's size in a pattern's own list. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSizePosition, sizesToChooseFrom } from "./resolveSize.js";

const position = (text: string, size: string) => resolveSizePosition(text, size)?.position ?? null;
const LETTERS = "Sizes: A (B, C, D) (E, F, G) Throughout the pattern, use the values in the position of the size you have decided to make.";
const BABY = "Sizes: NB (6 Month, 12 Month) Supplies: DK yarn 154 yards (200 yards, 250 yards) Size 7 needles";

test("lettered sizes are found in order", () => {
    assert.deepEqual([..."ABCDEFG"].map(size => position(LETTERS, size)), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(resolveSizePosition(LETTERS, "E")?.totalSizes, 7);
    assert.equal(position(LETTERS, "e"), 5);
    assert.equal(position(LETTERS, "size E"), 5);
    assert.equal(position(LETTERS, "5"), 5);
});

test("baby sizes are found however they're spelled", () => {
    assert.deepEqual(["NB", "newborn", "6 Month", "6 months", "6mo", "12 Month"].map(size => position(BABY, size)), [1, 1, 2, 2, 2, 3]);
    assert.equal(resolveSizePosition(BABY, "NB")?.totalSizes, 3);
});

test("a list without brackets keeps its last size", () => {
    const resolved = resolveSizePosition("Sizes: A, B, C Throughout the pattern", "C");
    assert.deepEqual(resolved?.labels, ["A", "B", "C"]);
});

test("a size these lists don't have isn't guessed", () => {
    assert.equal(position(LETTERS, "S"), null);
    assert.equal(position(BABY, "S"), null);
});

test("letters that aren't a list of sizes are ignored", () => {
    assert.equal(position("Size: A sweater for everyone, B is next", "B"), null);
    assert.equal(position("Sizes: 140 cm x 24 cm sample", "1"), null);
});

test("the usual sizes still work, and 2XL is XXL", () => {
    const text = "Sizes: XS (S, M, L, XL, XXL) To fit";
    assert.deepEqual(["XS", "M", "XXL", "2XL"].map(size => position(text, size)), [1, 3, 6, 6]);
});

test("a size the pattern doesn't have gets the list to choose from", () => {
    const sock = "Sizes: S (M, L) To fit. Cast on 56 (64, 72) sts. Work 28 (32, 36) sts.";
    assert.equal(sizesToChooseFrom(sock, "m"), null);
    for (const size of ["XL", "", "3"]) assert.deepEqual(sizesToChooseFrom(sock, size), ["S", "M", "L"]);
    const numbered = "Sizes: 1 (2, 3, 4) To fit. Cast on 80 (84, 88, 92) sts. Work 10 (12, 14, 16) rows.";
    assert.equal(sizesToChooseFrom(numbered, "3"), null);
    assert.deepEqual(sizesToChooseFrom(numbered, "M"), ["1", "2", "3", "4"]);
});

test("a one-size pattern takes anything, whatever its needles look like", () => {
    for (const needles of ["", "Circular needles - 4mm, DPNs - 4mm.", "Needles: US size 7/8.", "S - 4mm hook, M - 5mm hook."]) {
        for (const size of ["", "M", "3"]) assert.equal(sizesToChooseFrom(`One size. ${needles} Cast on 60 sts.`, size), null);
    }
});

test("Adult and Child pick between sizes with the same label", () => {
    const lists = "Cast on 40 (44, 48, 56, 60, 64) sts. Work 20 (22, 24, 28, 30, 32) sts.";
    const both = `sizing: Child S (M, L, Adult S, M, L) ${lists}`;
    assert.equal(position(both, "Child M"), 2);
    assert.equal(position(both, "adult m"), 5);
    assert.equal(sizesToChooseFrom(both, "Adult S"), null);
    assert.deepEqual(sizesToChooseFrom(both, "S"), ["Child S", "Child M", "Child L", "Adult S", "Adult M", "Adult L"]);
    // RYE: only the adult sizes are marked, and nothing repeats.
    const rye = "sizing: Newborn (Baby, Toddler, Child, Adult S, M, L) Cast on 36 (40, 44, 52, 60, 64, 72) sts. Work 18 (20, 22, 26, 30, 32, 36) sts.";
    for (const size of ["Adult S", "S", "Size adult s"]) assert.equal(position(rye, size), 5);
    assert.equal(position(rye, "Child"), 4);
    assert.deepEqual(sizesToChooseFrom(rye, "Child S"), ["Newborn", "Baby", "Toddler", "Child", "S", "M", "L"]);
});
