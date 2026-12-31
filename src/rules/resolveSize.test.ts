// Finding the knitter's size in a pattern's own list. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSizePosition, sizesToChooseFrom, findSizeSubsetClauses, sizeFromCounts } from "./resolveSize.js";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";

test("a size is read from matching counts in size lists", () => {
    const patternText = "Cast on 72 (84, 96) sts. Back 272 (284, 296) sts. Sleeve 180 (192, 204) sts.";
    const context: MatchContext = {
        patternText,
        slots: findSizeListSlots(patternText),
        resolved: null,
    };
    assert.deepEqual(sizeFromCounts(context, [72, 272, 180]), { position: 1, totalSizes: 3 });
});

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

test("square brackets group sizes, and a note before the list is skipped", () => {
    // A sample pattern.
    const text = "Finished Sizes: (Intended to fit with some positive ease. Please also refer to schematic on the last page.) XS (S M L) [XL XXL XXXL] chest/bust (inches): 32 36 40";
    assert.deepEqual(resolveSizePosition(text, "XL")?.labels, ["XS", "S", "M", "L", "XL", "XXL", "XXXL"]);
    assert.equal(position(text, "XL"), 5);
    // A clause for some of the sizes can use square brackets too.
    const clause = text + " Sizes XL [XXL XXXL] only: work 2 more rows.";
    assert.deepEqual(findSizeSubsetClauses(clause, resolveSizePosition(clause, "XXL")!).map(c => [c.isMember, c.localPosition, c.subsetSize]), [[true, 2, 3]]);
    // A bracket of sizes straight after the keyword is still the list.
    assert.deepEqual(resolveSizePosition("Sizes: (S, M, L) To fit", "M")?.labels, ["S", "M", "L"]);
});

test("sizes named by a measurement can have decimals", () => {
    // A sample sweater.
    const text = "by: A. Designer Sizes 31 (33.25, 36, 38.5, 41.25, 45.25)  [48, 52, 56, 60, 64]\" circumfer- ence at bust. Sample shown is size 36\u201d worn";
    assert.deepEqual(resolveSizePosition(text, "36")?.labels, ["31", "33.25", "36", "38.5", "41.25", "45.25", "48", "52", "56", "60", "64"]);
    assert.equal(position(text, "38.5"), 4);
    // A decimal doesn't start a list, follow a needle size, or carry numbered sizes into measurements.
    assert.equal(resolveSizePosition("needle size 4.5 (5) mm", "5")?.labels.length ?? 0, 0);
    const oneSize = "One size. Needles: US size 7 (4.5 mm) circular. Knit 6 (15 cm). Work 10 (25 cm) more.";
    assert.equal(resolveSizePosition(oneSize, "M"), null);
    assert.equal(sizesToChooseFrom(oneSize, "M"), null);
    assert.deepEqual(resolveSizePosition("Sizes 1 (2, 3, 4) 32.5 (36, 40, 44) in", "2")?.labels, ["1", "2", "3", "4"]);
    // Nor does one in centimetres after the list in inches has closed.
    assert.deepEqual(resolveSizePosition("Sizes 36 (40, 44) 91.5 (101.5, 112) cm", "40")?.labels, ["36", "40", "44"]);
    // A clause for some of the sizes can name decimal ones.
    const clause = text + " Sizes 31 (36) [38.5] only: work 2 more rows.";
    assert.deepEqual(findSizeSubsetClauses(clause, resolveSizePosition(clause, "38.5")!).map(c => [c.isMember, c.localPosition, c.subsetSize]), [[true, 3, 3]]);
});

test("an inch mark before the list doesn't end it", () => {
    assert.deepEqual(resolveSizePosition("Sizes to fit 32\" chest: XS (S, M)", "S")?.labels, ["XS", "S", "M"]);
});

test("sizes named in words count when the instructions use lists that long", () => {
    // A sample hat.
    const intro = "SIZES For help choosing a hat size, check out our guide on How to Knit the Right Hat Size! Baby (Toddler, Kid, Adult Small/Medium, Adult Large) To fit actual head circumference of 14\u201316 (16\u201318, 18\u201320, 20\u201322, 22\u201324) inches.";
    const body = " Cast on 72 (80, 88, 96, 104) stitches. Work 6 (6, 8, 8, 10) rounds.";
    assert.deepEqual(sizesToChooseFrom(intro + body, "Adult"), ["Baby", "Toddler", "Kid", "Adult Small/Medium", "Adult Large"]);
    assert.equal(position(intro + body, "Kid"), 3);
    assert.equal(position(intro + body, "adult large"), 5);
    // Nor is "Small/Medium" a list of two, though the instructions have lists that long.
    const pairs = " Work 2 (3) times. Knit 4 (5) rounds.";
    assert.deepEqual(sizesToChooseFrom(intro + body + pairs, "Adult"), ["Baby", "Toddler", "Kid", "Adult Small/Medium", "Adult Large"]);
    // A heading in capitals before the first size isn't part of it.
    assert.deepEqual(sizesToChooseFrom(intro.replace("Size! Baby", "Size! SIZE GUIDE Baby") + body, "Adult"), ["Baby", "Toddler", "Kid", "Adult Small/Medium", "Adult Large"]);
    // Without lists of five sizes in the instructions, the words are just words.
    assert.equal(resolveSizePosition(intro, "Kid"), null);
    // Words after a needle size are the yarn, not sizes.
    const yarn = "Needle size: US 7. Yarn: Malabrigo Rios (Pollen, Teal, Plum)";
    assert.equal(sizesToChooseFrom(yarn + " CO 80 (90, 100, 110) sts. Work 10 (12, 14, 16) rows.", "Teal"), null);
});

test("2L is a size", () => {
    // Drops 92994.
    const text = "SIZES XXS (XS, S, M, L, XL, 2L, 3XL, 4XL) POSITIVE EASE Approx";
    assert.deepEqual(resolveSizePosition(text, "2L")?.labels, ["XXS", "XS", "S", "M", "L", "XL", "2L", "3XL", "4XL"]);
    // The usual names for it find it too.
    assert.deepEqual(["2L", "2XL", "XXL"].map(size => position(text, size)), [7, 7, 7]);
    assert.equal(resolveSizePosition("Sizes XS (S, M, L, XL, 2L)", "XXL")?.position, 6);
    // Other numbers before an L aren't sizes.
    assert.deepEqual(resolveSizePosition("Sizes S (M, 10L) To fit", "S")?.labels, ["S", "M"]);
});

test("the usual sizes still work, and 2XL is XXL", () => {
    const text = "Sizes: XS (S, M, L, XL, XXL) To fit";
    assert.deepEqual(["XS", "M", "XXL", "2XL"].map(size => position(text, size)), [1, 3, 6, 6]);
});

test("a Sizing heading starts the list, even when the first size is in brackets", () => {
    const text = "Sizing (XS) S (M) L (XL) To fit body measurements. Cast on (132) 144 (156) 180 (204) sts. Work (60) 60 (65) 65 (70) rows.";
    assert.deepEqual(sizesToChooseFrom(text, ""), ["XS", "S", "M", "L", "XL"]);
    assert.equal(sizesToChooseFrom(text, "M"), null);
    assert.equal(position(text, "M"), 3);
});

test("two sizes joined by a slash are one size when the pattern's lists are that long", () => {
    const text = "Sizes (XXS/XS) S (M/L) XL/2XL (3XL/4XL) 5XL Note - 4 of the 6 sizes are combined. Cast on (83) 91 (103) 111 (113) 121 sts. Work (54) 55 (56) 57 (58) 59 rows.";
    assert.deepEqual(sizesToChooseFrom(text, ""), ["XXS/XS", "S", "M/L", "XL/2XL", "3XL/4XL", "5XL"]);
    assert.equal(position(text, "M/L"), 3);
    assert.equal(position(text, "xl/2xl"), 4);
    // Half of a combined size isn't guessed: the knitter picks from the list.
    assert.deepEqual(sizesToChooseFrom(text, "M"), ["XXS/XS", "S", "M/L", "XL/2XL", "3XL/4XL", "5XL"]);
    // When the lists have a number for each size read apart, a slash still separates them.
    const apart = "Sizes: S/M (L/XL) To fit. Cast on 80 (84, 88, 92) sts. Work 10 (12, 14, 16) rows.";
    assert.deepEqual(resolveSizePosition(apart, "L")?.labels, ["S", "M", "L", "XL"]);
    const joined = "Sizes: S/M (L/XL) To fit. Cast on 80 (92) sts. Work 10 (16) rows.";
    assert.deepEqual(resolveSizePosition(joined, "L/XL")?.labels, ["S/M", "L/XL"]);
    // Numbers joined by a slash stay apart.
    assert.deepEqual(resolveSizePosition("Sizes: 2/4 (6/8) To fit. Cast on 80 (92) sts. Work 10 (16) rows.", "6")?.labels, ["2", "4", "6", "8"]);
});

test("a combined size can end the sentence", () => {
    const text = "Sizes: S/M (L/XL) XXL/3XL. Cast on 80 (92, 100) sts. Work 10 (16, 20) rows.";
    assert.deepEqual(resolveSizePosition(text, "XXL/3XL")?.labels, ["S/M", "L/XL", "XXL/3XL"]);
    assert.equal(sizesToChooseFrom(text, "XXL/3XL"), null);
});

test("a Sizing chart doesn't beat the list after Sizes", () => {
    const text = "Sizes: XS (S, M, L, XL) To fit. Cast on 80 (84, 88, 92, 96) sts. Work 10 (12, 14, 16, 18) rows. Sizing chart: 30 32 34 36 38 40 42 in";
    assert.deepEqual(resolveSizePosition(text, "M")?.labels, ["XS", "S", "M", "L", "XL"]);
});

test("clauses for some of the sizes can name combined sizes", () => {
    const text = "Sizes (XXS/XS) S (M/L) XL/2XL (3XL/4XL) 5XL Note. Cast on (83) 91 (103) 111 (113) 121 sts. Work (54) 55 (56) 57 (58) 59 rows."
        + " Size XXS/XS only: work 4 rows. Sizes M/L and XL/2XL only: work 2 rows. ALL SIZES EXCEPT M/L: work 3 rows. Sizes - (-) M/L (-) - (-) only: work 1 row.";
    const clauses = (size: string) => findSizeSubsetClauses(text, resolveSizePosition(text, size)!).map(c => [c.headerText, c.isMember, c.localPosition, c.subsetSize]);
    assert.deepEqual(clauses("XXS/XS"), [
        ["ALL SIZES EXCEPT M/L", true, 1, 5],
        ["Size XXS/XS only", true, 1, 1],
        ["Sizes M/L and XL/2XL only", false, null, 2],
        ["Sizes - (-) M/L (-) - (-) only", false, null, 1],
    ]);
    assert.deepEqual(clauses("M/L"), [
        ["ALL SIZES EXCEPT M/L", false, null, 5],
        ["Size XXS/XS only", false, null, 1],
        ["Sizes M/L and XL/2XL only", true, 1, 2],
        ["Sizes - (-) M/L (-) - (-) only", true, 1, 1],
    ]);
});

test("after a Sizing heading, the first clause for some of the sizes counts", () => {
    const text = "Sizing (XS) S (M) L (XL) To fit. Cast on (132) 144 (156) 180 (204) sts. Work (60) 60 (65) 65 (70) rows. Sizes XL only: work 5 rows. Sizes S, M only: work 3 (4) rows.";
    const clauses = findSizeSubsetClauses(text, resolveSizePosition(text, "M")!).map(c => [c.headerText, c.isMember, c.localPosition]);
    assert.deepEqual(clauses, [["Sizes XL only", false, null], ["Sizes S, M only", true, 2]]);
});

test("a row of measurements after Sizing doesn't beat the list after Sizes", () => {
    const sizes = "Sizes: XS (S, M, L, XL) To fit. Cast on 80 (84, 88, 92, 96) sts. Work 10 (12, 14, 16, 18) rows.";
    const sizing = "Sizing 30 32 34 36 38 40 42 44 in bust.";
    for (const text of [`${sizes} ${sizing}`, `${sizing} ${sizes}`]) {
        const resolved = resolveSizePosition(text, "M")!;
        assert.deepEqual(resolved.labels, ["XS", "S", "M", "L", "XL"]);
        assert.equal(resolved.position, 3);
        assert.deepEqual(findSizeSubsetClauses(text, resolved), []);
    }
});

test("a Sizing heading in words still skips the first mention of sizes", () => {
    const text = "Sizing: 0-6 mo (6-12 mo, 1-2 yrs, XS, S, M) To fit. Cast on 80 (84, 88, 92, 96, 100) sts. Work 10 (12, 14, 16, 18, 20) rows. Finished sizes XS (S, M) shown in adult.";
    assert.deepEqual(findSizeSubsetClauses(text, resolveSizePosition(text, "S")!), []);
});

test("a Sizing heading spells ages out in full, with or without a space", () => {
    const text = "Sizing: 0-6 months (6-12months, 1-2 years, 4- 6 years)(Adult XS, S, M)(XL, 2XL). Cast on 66 (72, 78, 78, 80, 90, 96, 98, 100) sts. Work 10 (12, 14, 16, 18, 20, 22, 24, 26) rows. Then 40 (44, 48, 52, 56, 60, 64, 68, 70) sts.";
    const resolved = resolveSizePosition(text, "S")!;
    assert.equal(resolved.totalSizes, 9);
    assert.equal(resolved.position, 6);
});

test("combined sizes after Sizing beat a clause's sizes read apart", () => {
    const text = "Sizing (XXS/XS) S (M/L) XL/2XL (3XL/4XL) 5XL To fit. Cast on (83) 91 (103) 111 (113) 121 sts. Work (54) 55 (56) 57 (58) 59 rows. Sizes M/L and XL/2XL only: knit 2 rows. XL/2XL (3XL/4XL) cuff: knit 40 (44) sts. Then 46 (48) sts.";
    const resolved = resolveSizePosition(text, "M/L")!;
    assert.deepEqual(resolved.labels, ["XXS/XS", "S", "M/L", "XL/2XL", "3XL/4XL", "5XL"]);
    assert.equal(resolved.position, 3);
    assert.equal(sizesToChooseFrom(text, "M/L"), null);
    assert.deepEqual(findSizeSubsetClauses(text, resolved).map(c => [c.headerText, c.isMember, c.localPosition]), [["Sizes M/L and XL/2XL only", true, 1]]);
});

test("a size mentioned before a Sizing heading isn't a clause", () => {
    const text = "Finished size 30 (34, 38) in chest. Sizing: 0-6 mo (6-12 mo, 1-2 yrs, XS, S, M) To fit. Cast on 80 (84, 88, 92, 96, 100) sts. Work 10 (12, 14, 16, 18, 20) rows. Sizes XS, S only: knit 4 (5) rows.";
    const clauses = findSizeSubsetClauses(text, resolveSizePosition(text, "S")!).map(c => [c.headerText, c.isMember, c.localPosition]);
    assert.deepEqual(clauses, [["Sizes XS, S only", true, 2]]);
});

test("a clause can spell a combined size another way", () => {
    const text = "Sizes (XXS/XS) S (M/L) XL/2XL (3XL/4XL) 5XL To fit. Cast on 80 (84, 88, 92, 96, 100) sts. Work 10 (12, 14, 16, 18, 20) rows. Sizes XL/XXL and 3XL/4XL only: work 2 rows. ALL SIZES EXCEPT XL/XXL: work 3 rows.";
    const clauses = (size: string) => findSizeSubsetClauses(text, resolveSizePosition(text, size)!).map(c => [c.headerText, c.isMember, c.localPosition, c.subsetSize]);
    assert.deepEqual(clauses("XL/2XL"), [["ALL SIZES EXCEPT XL/XXL", false, null, 5], ["Sizes XL/XXL and 3XL/4XL only", true, 1, 2]]);
    assert.deepEqual(clauses("5XL"), [["ALL SIZES EXCEPT XL/XXL", true, 5, 5], ["Sizes XL/XXL and 3XL/4XL only", false, null, 2]]);
});

test("a combined size matches however its halves are spelled", () => {
    const text = "Sizes (XXS/XS) S (M/L) XL/XXL (3XL/4XL) 5XL To fit. Cast on 80 (84, 88, 92, 96, 100) sts. Work 10 (12, 14, 16, 18, 20) rows.";
    for (const size of ["XL/XXL", "xl/2xl", "XL / 2XL"]) {
        const resolved = resolveSizePosition(text, size);
        assert.equal(resolved?.position, 4, size);
        assert.equal(sizesToChooseFrom(text, size), null, size);
    }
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
    // sock E: only the adult sizes are marked, and nothing repeats.
    const sockE = "sizing: Newborn (Baby, Toddler, Child, Adult S, M, L) Cast on 36 (40, 44, 52, 60, 64, 72) sts. Work 18 (20, 22, 26, 30, 32, 36) sts.";
    for (const size of ["Adult S", "S", "Size adult s"]) assert.equal(position(sockE, size), 5);
    assert.equal(position(sockE, "Child"), 4);
    assert.deepEqual(sizesToChooseFrom(sockE, "Child S"), ["Newborn", "Baby", "Toddler", "Child", "S", "M", "L"]);
});

// Five size lists, as many as the instructions need to confirm the sizes.
const LISTS = (n: number) => Array.from({ length: 4 }, (_, i) => {
    const [first, ...rest] = Array.from({ length: n }, (_, size) => 60 + i * 20 + size * 4);
    return `Row ${i + 1}: CO ${first} (${rest.join(", ")}) sts.`;
}).join(" ");

test("sizes written out are read along with 1X and 2X", () => {
    const text = `SIZES Extra Small (Small, Medium, Large, 1X) (2X, 3X) Shown in Small size. ${LISTS(7)}`;
    assert.deepEqual(sizesToChooseFrom(text, ""), ["Extra Small", "Small", "Medium", "Large", "1X", "2X", "3X"]);
    assert.deepEqual(["Extra Small", "XS", "Medium", "M", "1X"].map(size => position(text, size)), [1, 1, 3, 3, 5]);
});

test("1X ends a list of letter sizes without cutting it short", () => {
    assert.deepEqual(sizesToChooseFrom(`SIZES S, M, L, XL, 1X Finished Measurements ${LISTS(5)}`, ""), ["S", "M", "L", "XL", "1X"]);
});

test("a clause for some sizes can name them in words", () => {
    const text = `SIZES Extra Small (Small, Medium, Large) To fit. ${LISTS(4)} Sizes Extra Small (Small) only: knit 2 rows.`;
    const resolved = resolveSizePosition(text, "Small")!;
    assert.deepEqual(findSizeSubsetClauses(text, resolved).map(c => [c.isMember, c.localPosition, c.subsetSize]), [[true, 2, 2]]);
});

test("a combined size written in words is one size in a clause", () => {
    const text = `SIZES Extra Small/Small (Medium/Large, 1X/2X) To fit. ${LISTS(3)} Sizes Extra Small/Small only: knit 2 rows.`;
    const resolved = resolveSizePosition(text, "Extra Small/Small")!;
    assert.deepEqual(findSizeSubsetClauses(text, resolved).map(c => [c.isMember, c.localPosition, c.subsetSize]), [[true, 1, 1]]);
});

test("sizes written in words can all be in brackets", () => {
    const sizes = ["Extra Small", "Small", "Medium", "Large", "1X"];
    for (const list of ["(Extra Small, Small, Medium, Large, 1X)", ": (Extra Small, Small) (Medium, Large, 1X)"]) {
        assert.deepEqual(sizesToChooseFrom(`SIZES ${list} To fit. ${LISTS(5)}`, ""), sizes);
    }
    // A note in brackets is still skipped.
    assert.deepEqual(sizesToChooseFrom(`Sizes: (Small sizes fit closer.) XS (S, M, L, XL) ${LISTS(5)}`, ""), ["XS", "S", "M", "L", "XL"]);
});

test("repeat counts in lower case aren't sizes", () => {
    const counts = "To adjust size, repeat 1x (2x, 3x, 4x, 5x).";
    assert.deepEqual(sizesToChooseFrom(`Sizes: S (M, L) To fit. ${LISTS(3)} ${counts}`, ""), ["S", "M", "L"]);
});
