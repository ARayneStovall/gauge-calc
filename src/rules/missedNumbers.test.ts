// Numbers left at the pattern's gauge. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots } from "./matchRules.js";
import { findMissedNumbers, findUnlistedMissedNumbers, needsRepeatFit, wordsAround } from "./missedNumbers.js";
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

// A slit-hem raglan, shortened.
const SLIT_HEM = "COLLAR CO 88 (92) 96 (100) 100 (104) 104 (108) sts. YOKE "
    + "Short row 1 (increase round): M1R, PM, SM, k3, PM, M1L, k11 (12) 13 (14) 14 (15) 15 (16), M1R, PM, k1, turn. 8 sts increased. "
    + "Short row 2: Slip first stitch and create Double stitch, p1, SM, p13 (14) 15 (16) 16 (17) 17 (18), SM, p2, turn. "
    + "Repeat the short rows 5 (5) 5 (6) 6 (6) 8 (8) more times until a total of 14 (14) 14 (16) 16 (16) 18 (18) rows have been worked. "
    + "The stitch distribution: front – 67 (70) 73 (76) 78 (81) 83 (86) sts, 3 raglan sts. "
    + "BODY Work in knit stitches, place 51 (54) 57 (60) 62 (65) 67 (70) sleeve stitches on a strand, include the raglan stitches into the body, CO 6 (8) 10 (12) 16 (18) 22 (24) sts under each sleeve.";

test("lists what's left for the knitter's size, with a suggestion only for plain counts", () => {
    assert.deepEqual(brief(find(SLIT_HEM, { stamped: ["100) 100 (104"] })), [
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
    const sleeve = find(SLIT_HEM)!.find(({ original }) => original === "60")!;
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
    assert.deepEqual(find(SLIT_HEM, { knitter: PATTERN }), []);
    assert.deepEqual(brief(find(SLIT_HEM, { knitter: { sts: 14, rows: 31 } })), [["6", "times", null], ["16", "rows", null]]);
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

test("a part heading can name combined sizes", () => {
    const labels = ["S", "M/L", "XL/2XL", "3XL/4XL"];
    const text = "All sizes: CO 60 (62, 64, 66) sts. XL/2XL (3XL/4XL) cuff: knit 40 (44) sts. All sizes: knit 50 (52, 54, 56) sts.";
    const at = (position: number) => brief(find(text, { resolved: { position, totalSizes: 4, labels, matchedLabel: labels[position - 1]! } })).map(([original]) => original);
    assert.deepEqual(at(2), ["62", "52"]);
    assert.deepEqual(at(4), ["66", "44", "56"]);
});

test("ranges count as one number", () => {
    const text = "You should have approximately 90-92 (94-96, 98-100) sts.";
    const resolved = { position: 2, totalSizes: 3, labels: ["S", "M", "L"], matchedLabel: "M" };
    assert.deepEqual(brief(find(text, { resolved })), [["94-96", "stitches", null]]);
});

test("a pattern with no sizes can't be checked", () => {
    assert.equal(find("Cast on 80 sts.", { resolved: null }), null);
    assert.equal(resolveSizePosition("Cast on 80 sts.", "S"), null);
});

test("the broad check finds likely single-count instructions without changing the PDF", () => {
    const text = "Cast on 56 sts. Work 20 rounds. Measure 8 inches. Gauge: 20 sts and 28 rows = 4 inches. Round 1: knit. Repeat 3 times.";
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: null };
    const missed = findUnlistedMissedNumbers(context, new Set(), PATTERN, KNITTER);
    assert.deepEqual(missed.map(({ original, kind }) => [original, kind]), [
        ["56", "stitches"],
        ["20", "rows"],
        ["3", "times"],
    ]);
    assert.equal(missed[0]!.text.slice(missed[0]!.textIndex, missed[0]!.textIndex + 2), "56");
});

test("the broad check only matches whole numbers, not knitting notation", () => {
    const text = "Work k1, k2tog, p3 and k4. Cast on 56 sts.";
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: null };
    assert.deepEqual(findUnlistedMissedNumbers(context, new Set(), PATTERN, KNITTER).map(({ original }) => original), ["56"]);
});

test("the broad check respects size-specific headings", () => {
    const text = "XL (XXL) cuff: knit 40 sts.";
    const labels = ["S", "M", "L", "XL", "XXL"];
    const at = (position: number) => {
        const resolved = { position, totalSizes: labels.length, labels, matchedLabel: labels[position - 1]! };
        const context = { patternText: text, slots: findSizeListSlots(text), resolved };
        return findUnlistedMissedNumbers(context, new Set(), PATTERN, KNITTER).map(({ original }) => original);
    };
    assert.deepEqual(at(1), []);
    assert.deepEqual(at(4), ["40"]);
});

test("the broad check ignores size-list values, row labels, and counts already stamped", () => {
    const text = "Cast on 56 (60, 64) sts. Work 20 rounds. Round 1: knit.";
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: THREE };
    const rowCount = text.indexOf("20");
    const missed = findUnlistedMissedNumbers(context, new Set([rowCount]), PATTERN, KNITTER);
    assert.deepEqual(missed, []);
});

test("the broad check leaves counts unchanged when the gauge is unchanged", () => {
    const text = "Cast on 56 sts. Work 20 rounds.";
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: null };
    assert.deepEqual(findUnlistedMissedNumbers(context, new Set(), PATTERN, PATTERN), []);
});

test("the broad check skips a size list written without brackets", () => {
    for (const text of ["Cast on 56/60/64 sts.", "Cast on 56, 60, 64 sts.", "Cast on 56 or 60 or 64 sts."]) {
        const context = { patternText: text, slots: findSizeListSlots(text), resolved: null };
        assert.deepEqual(findUnlistedMissedNumbers(context, new Set(), PATTERN, KNITTER), [], text);
    }
});

const THREE: ResolvedSize = { position: 2, totalSizes: 3, labels: ["S", "M", "L"], matchedLabel: "M" };

test("a pattern with no row gauge is still checked", () => {
    const text = "CO 80 (90, 100) sts. Knit 10 (12, 14) rows.";
    const missed = findMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved: THREE }, new Set(), { sts: 14, rows: 0 }, KNITTER);
    assert.deepEqual(brief(missed), [["90", "stitches", 141], ["12", "rows", null]]);
});

test("a range with one end redrawn still has the other to do", () => {
    const text = "You have 90-92 (94-96, 98-100) sts.";
    assert.deepEqual(brief(find(text, { resolved: THREE, stamped: ["96, 98"] })), [["94", "stitches", null]]);
    assert.deepEqual(brief(find(text, { resolved: THREE, stamped: ["94-96"] })), [["96", "stitches", null]]);
    assert.deepEqual(find(text, { resolved: THREE, stamped: ["94-96", "96, 98"] }), []);
});

test("ranges can have any dash, and are listed once when there are two sizes", () => {
    assert.deepEqual(brief(find("You have 90–92 (94–96, 98–100) sts.", { resolved: THREE })), [["94–96", "stitches", null]]);
    const two = find("You have 90-92 (94-96) sts.", { resolved: { position: 2, totalSizes: 2, labels: ["S", "M"], matchedLabel: "M" } })!;
    assert.deepEqual(two.map(({ original, text }) => [original, text]), [["94-96", "You have 94-96 sts"]]);
});

test("a part for some sizes ends with its section, as it does when stamping", () => {
    const text = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Body: Sizes - (-) - (-) 5 (6) 7 (8) only Knit 28 (30) 32 (34) sts. Sleeves: Knit 50 (52) 54 (56) sts.";
    const resolved = resolveSizePosition(text, "7");
    const context = { patternText: text, slots: findSizeListSlots(text), resolved, sectionStarts: [text.indexOf("Body"), text.indexOf("Sleeves")] };
    // 54 is size 3's.
    assert.deepEqual(findMissedNumbers(context, new Set(), PATTERN, KNITTER)!.map(m => m.original), ["32"]);
});

test("a heading with a place for every size isn't a count, and starts its own part", () => {
    const text = "Sizes 1 (2) 3 (4) – (-) – (-) only Knit 20 (22) 24 (26) sts. Sizes - (-) - (-) 5 (6) – (-) only Knit 28 (30) sts. Sizes - (-) - (-) - (-) 7 (8) only Knit 32 (34) sts.";
    const at = (position: number) => find(text, { resolved: { ...EIGHT, position } })!.map(({ original }) => original);
    assert.deepEqual([1, 2, 4, 5, 6, 7, 8].map(at), [["20"], ["22"], ["26"], ["28"], ["30"], ["32"], ["34"]]);
});

test("rows go by the row gauge, and crochet stitches by the stitch gauge", () => {
    const text = "Work 10 (12, 14) more rows. (Total: 50 (58, 66) sc, 50 (58, 66) ch1-sps). Make a chain of 80 (90, 100). [50 (60, 70) for each sleeve]";
    assert.deepEqual(brief(find(text, { resolved: THREE, knitter: { sts: 14, rows: 31 } })), [["12", "rows", null]]);
    assert.deepEqual(brief(find(text, { resolved: THREE, knitter: { sts: 22, rows: 23 } })),
        [["58", "stitches", null], ["58", "stitches", null], ["90", "stitches", null], ["60", "stitches", 94]]);
});

test("a length is skipped when its unit comes first or is spelled out", () => {
    for (const text of [
        "Finished chest (cm): 80 (90, 100)",
        "To fit bust 80 (90, 100)",
        "Work until body is 10 (12, 14) in from underarm",
        "Finished bust 86 (96, 106) centimeters",
        "Yarn needed in grams: 200 (250, 300)",
    ]) assert.deepEqual(find(text, { resolved: THREE }), [], text);
    for (const text of ["Back width: 60 (64, 68) sts", "Knit 60 (64, 68) in pattern", "Once finished, knit 60 (64, 68)"]) assert.equal(find(text, { resolved: THREE })!.length, 1, text);
});

test("the stitches between evenly spaced decreases do change", () => {
    assert.deepEqual(brief(find("Round 1: *K 10 (12, 14), k2tog* rep to end of round.", { resolved: THREE })), [["12", "stitches", null]]);
    assert.deepEqual(find("Round 1: *P 6 (7, 7), M1R, k1, M1L* rep *_* to end of round.", { resolved: THREE }), []);
});

test("a number kept on purpose isn't missed", () => {
    const text = "Knit 10 (12, 14) sts. Knit 20 (22, 24) sts.";
    const missed = findMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved: THREE }, new Set(), PATTERN, KNITTER, offset => offset < 20);
    assert.deepEqual(brief(missed), [["22", "stitches", 35]]);
});

test("the words around a redrawn number have only the knitter's numbers", () => {
    const words = wordsAround({ patternText: SLIT_HEM, slots: findSizeListSlots(SLIT_HEM), resolved: EIGHT });
    const at = SLIT_HEM.indexOf("100) 100 (104");
    assert.deepEqual(words(at, "100"), { text: "COLLAR CO 100 sts", textIndex: 10 });
    const sleeve = SLIT_HEM.indexOf("60) 62 (65)");
    const { text, textIndex } = words(sleeve, "60");
    assert.ok(text.startsWith("BODY Work in knit stitches, place 60 sleeve stitches on a strand"), text);
    assert.equal(text.slice(textIndex, textIndex + 2), "60");
});

test("a number outside any size list gets the words around it", () => {
    const text = "Cast on 14 sts. Work rows 1-2 50 times in all, then knit 1 row.";
    const words = wordsAround({ patternText: text, slots: findSizeListSlots(text), resolved: null });
    const { text: around, textIndex } = words(text.indexOf("50"), "50");
    assert.equal(around.slice(textIndex, textIndex + 2), "50");
    assert.ok(around.includes("Work rows 1-2 50 times"), around);
});

test("web addresses and page headers before a number are left out", () => {
    const text = "Example Co | www.example.com EXAMPLE SOCK Cast on 56 stitches. Then https://youtu.be/abc You will now have a total of 188 sts.";
    const words = wordsAround({ patternText: text, slots: findSizeListSlots(text), resolved: null });
    const first = words(text.indexOf("56"), "56");
    assert.equal(first.text.slice(0, first.textIndex), "EXAMPLE SOCK Cast on ");
    const second = words(text.indexOf("188"), "188");
    assert.equal(second.text.slice(0, second.textIndex), "You will now have a total of ");
});

test("a missed number's words leave out page headers and links too", () => {
    const text = "Example Co | www.example.com EXAMPLE SOCK Cast on 56 (56) 56 (56) 56 (56) 56 (56) stitches.";
    const [missed] = find(text)!;
    assert.equal(missed!.text.slice(0, missed!.textIndex), "EXAMPLE SOCK Cast on ");
});

test("a rough count in a part with a stitch repeat is marked to fit it", () => {
    assert.equal(needsRepeatFit({ suggestion: 66 }, { repeat_multiple: 4 }), true);
    assert.equal(needsRepeatFit({ suggestion: 66 }, { repeat_multiple: 1 }), false);
    assert.equal(needsRepeatFit({ suggestion: 66 }, {}), false);
    assert.equal(needsRepeatFit({ suggestion: 66 }, undefined), false);
    assert.equal(needsRepeatFit({ suggestion: null }, { repeat_multiple: 4 }), false);
});

test("pick-up ratios, gauge advice and swatches get no rough count", () => {
    const suggestions = (text: string) => find(text, { resolved: THREE })!.map(({ suggestion }) => suggestion);
    const held = (text: string) => {
        const found = suggestions(text);
        assert.ok(found.length > 0 && found.every(s => s === null), `${text} ${JSON.stringify(found)}`);
    };
    held("Pick up about 36 (38, 40) sts per 46 (48, 50) sts across the front.");
    held("Pick up 36 (38, 40) stitches for every 46 (48, 50) along the edge.");
    held("If there is less than 10 cm in 36 (38, 40) stitches, go down a needle size.");
    held('If there is less than 10 cm (4") = 36 (38, 40) stitches, go down a needle size.');
    held("If there is less than 10 cm (4 in) = 36 (38, 40) stitches, go down a needle size.");
    held("To swatch, cast on 36 (38, 40) sts.");
    // "per side" is not a ratio.
    assert.equal(typeof suggestions("Bind off 36 (38, 40) sts per side.")[0], "number");
});

test("a plain rough count is never the pattern's own number", () => {
    // 60 at 21/20 rounds to 63; 2 at 21/20 rounds back to 2, so it isn't listed.
    const text = "COLLAR CO 60 (60) 60 (60) 60 (60) 60 (60) sts. Knit 2 (2) 2 (2) 2 (2) 2 (2) sts.";
    const missed = findMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved: EIGHT }, new Set(), { sts: 20, rows: 28 }, { sts: 21, rows: 28 })!;
    assert.ok(missed.every(({ original, suggestion }) => suggestion === null || suggestion !== Number(original)), JSON.stringify(missed));
    assert.ok(!missed.some(({ original }) => original === "2"), JSON.stringify(missed));
});

test("a repeat count written as a word is flagged if it wasn't stamped", () => {
    const text = "Repeat Rounds 1 and 2 twenty-nine more times. Wrap the yarn two times.";
    const context = { patternText: text, slots: findSizeListSlots(text), resolved: null };
    const flagged = (stamped: number[], rows: number) => findUnlistedMissedNumbers(context, new Set(stamped), { sts: 20, rows: 28 }, { sts: 20, rows }).map(n => [n.original, n.kind, n.suggestion]);
    assert.deepEqual(flagged([], 20), [["twenty-nine", "times", null]]);
    assert.deepEqual(flagged([text.indexOf("twenty")], 20), []);
    assert.deepEqual(flagged([], 28), []);
});

test("a marker named M1 isn't a make one", () => {
    const suggestions = (text: string) => brief(find(text, { resolved: THREE })).map(([, , suggestion]) => suggestion);
    assert.deepEqual(suggestions("Place M2. There are 36 (38, 40) sts between M1 and M2."), [60]);
    // M1R is still an increase, and so is M1 where no markers are named that way.
    assert.deepEqual(suggestions("Place M2. There are 36 (38, 40) sts after each M1R."), [null]);
    assert.deepEqual(suggestions("There are 36 (38, 40) sts after each M1."), [null]);
});

test("words that only say where to work don't hold back a rough count", () => {
    const suggestions = (text: string) => brief(find(text, { resolved: THREE })).map(([, , suggestion]) => suggestion);
    const first = (text: string) => suggestions(text)[0];
    assert.equal(typeof first("Pick up 36 (38, 40) sts and knit until the last st."), "number");
    assert.equal(typeof first("Pick up 36 (38, 40) sts (one in every cast on stitch)."), "number");
    assert.equal(typeof first("Pick up 36 (38, 40) sts, 3 sts from every 5 rows."), "number");
    assert.equal(typeof first("Knit the remaining 36 (38, 40) sts."), "number");
    // The number in a pick-up rate stays as it is.
    assert.equal(first("Pick up 36 (38, 40) sts from every 45 rows."), null);
    assert.equal(first("Pick up 36 (38, 40) new sts evenly from every 45 rows."), null);
    // The same words still count when they're about shaping.
    assert.equal(first("Work until 36 (38, 40) sts remain."), null);
    assert.equal(first("Increase in every st to 36 (38, 40) sts."), null);
    assert.equal(first("Work 2 sts in every st to get 36 (38, 40) sts."), null);
    assert.equal(first("Pick up 36 (38, 40) sts, then turn every 2 rows."), null);
});

const PARAGRAPHS = "Size S: knit 11 sts. Size M: knit 13 sts. Size L: knit 15 sts. Cast on 90 sts.";
const unlisted = (text: string, resolved: ResolvedSize | null) =>
    findUnlistedMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved }, new Set(), PATTERN, KNITTER).map(({ original }) => original);
const LETTERS = (position: number): ResolvedSize => ({ position, totalSizes: 3, labels: ["S", "M", "L"], matchedLabel: ["S", "M", "L"][position - 1]! });

test("paragraphs written for other sizes aren't listed", () => {
    assert.deepEqual(unlisted(PARAGRAPHS, LETTERS(2)), ["13", "15", "90"]);
    // Nothing marks where the last one ends, so it stays.
    assert.deepEqual(unlisted(PARAGRAPHS, LETTERS(1)), ["11", "15", "90"]);
    const open = "Size S: knit 11 sts. Size M: knit 13 sts, then purl 4 sts. Size L: knit 15 sts Cast on 90 sts.";
    assert.ok(unlisted(open, LETTERS(2)).includes("90"));
    assert.deepEqual(unlisted(PARAGRAPHS.replaceAll("Size ", ""), LETTERS(3)), ["15", "90"]);
    const numbered: ResolvedSize = { position: 2, totalSizes: 3, labels: ["1", "2", "3"], matchedLabel: "2" };
    assert.deepEqual(unlisted("Size 1: knit 11 sts. Size 2: knit 13 sts. Size 3: knit 15 sts.", numbered), ["13", "15"]);
});

test("nothing is hidden unless every size has a paragraph, in order", () => {
    const all = ["11", "13", "15", "90"];
    assert.deepEqual(unlisted(PARAGRAPHS, null), all);
    assert.deepEqual(unlisted(PARAGRAPHS.replace("Size M:", "Then"), LETTERS(2)), all);
    assert.deepEqual(unlisted("Size M: knit 11 sts. Size S: knit 13 sts. Size L: knit 15 sts. Cast on 90 sts.", LETTERS(2)), all);
    const apart = PARAGRAPHS.replace("Size M:", `${"Knit even. ".repeat(40)}Size M:`);
    assert.deepEqual(unlisted(apart, LETTERS(2)), all);
});

const listedAlone = (text: string) => findUnlistedMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved: EIGHT }, new Set(), PATTERN, KNITTER)
    .map(({ original, same, suggestion }) => [original, Boolean(same), suggestion]);
const marked = (text: string) => listedAlone(text).filter(([, same]) => same).map(([original]) => original);

test("a short row's step, what one round adds and a pick-up ratio usually stay the same", () => {
    assert.deepEqual(marked("Short rows: K to the ds, work another 5 sts, and turn."), ["5"]);
    assert.deepEqual(marked("Short rows: work to 7 sts before last DS, turn."), ["7"]);
    assert.deepEqual(marked("Pick up about 7 sts per 8 sts across the back."), ["7", "8"]);
    assert.deepEqual(marked("Pick up 3 sts from every 5 rows along the saddle."), ["3", "5"]);
});

test("what one numbered round adds usually stays the same", () => {
    assert.deepEqual(marked("Raglan Round 1: *K to marker, M1R, k1, sm; repeat from * 3 more times (8 sts increased)."), ["8"]);
    assert.deepEqual(marked("Round 1: * K1, M1L, knit to marker, M1R *, repeat from * to * end of round (8 sts have been increased)."), ["8"]);
    assert.deepEqual(marked("Row 53 (65) 77 (WSA): Purl to marker, LLI, sl SM, RLI. (8 sts increased)"), ["8"]);
});

test("what may be more than one round's isn't marked", () => {
    for (const text of [
        "(8 sts increased).",
        "Repeat twice (4 sts increased).",
        "Rnd 1: K to m, M1R. Repeat 3 more times (8 sts increased).",
        "Rnd 1: M1, k to end. Repeat 3 more (8 sts increased).",
        "*Rnd 1: inc 1 st at each end. Rnd 2: K even.* Repeat from * 3 more times (8 sts increased).",
        "*Rnd 1: M1, knit. Rnd 2: M1, knit.* Repeat from * 3 more times (8 sts increased).",
        "Row 1: dec 1 st at each end of the next 4 rows, then purl 1 row (8 sts decreased).",
        "Row 1: K1, M1, knit. Work 4 inc rounds, ending after a plain round (8 sts increased).",
        "Rnd 1: knit to end (8 sts increased).",
    ]) assert.deepEqual(marked(text), [], text);
});

test("counts that change with gauge aren't marked as staying the same", () => {
    assert.deepEqual(marked("Repeat rounds 1 and 2 for 4 more times (8 sts increased)."), []);
    assert.deepEqual(marked("Work 6 times = 6 sts decreased."), []);
    assert.deepEqual(marked("Short rows: K40 sts, turn, make ds."), []);
    assert.deepEqual(marked("CO 6 sts for underarm, then work 8 rounds."), []);
    assert.deepEqual(marked("Gauge is 16 sts per 10 cm."), []);
    assert.deepEqual(marked("BO 6 sts, turn."), []);
    assert.deepEqual(marked("Neck shaping: work 6 sts, turn."), []);
    assert.deepEqual(marked("Short rows: BO 6 sts, turn."), []);
    assert.deepEqual(marked("Repeat rounds 1 and 2 twice (8 sts increased)."), []);
    assert.deepEqual(marked("Dec 1 st at each end of the next 4 rows (8 sts decreased)."), []);
    assert.deepEqual(marked("Work 4 inc rounds (8 sts increased)."), []);
    assert.deepEqual(marked("Rnd 1: K to m, M1R, rep around. Repeat 3 more times (8 sts increased)."), []);
    assert.deepEqual(marked("BO 4 sts at each end (8 sts bound off)."), []);
    assert.deepEqual(marked("Short rows: BO next 6 sts, turn."), []);
    assert.deepEqual(marked("Short rows: bind off the next 4 sts, turn."), []);
    assert.deepEqual(marked("Repeat twice (4 sts increased)."), []);
    assert.deepEqual(marked("Rep 3 more times (6 sts decreased)."), []);
    assert.deepEqual(marked("Repeat 3 times (8 sts increased)."), []);
    assert.deepEqual(marked("Dec 1 st at each end of the next 4 RS rows (8 sts decreased)."), []);
});

test("size labels and balls of yarn aren't counts", () => {
    assert.deepEqual(listedAlone("Sizes : 5 All measurements are those of the finished sweater."), []);
    assert.deepEqual(listedAlone("HALO (72% Mohair); 420 m (459 y) / 50 g 5 OR"), []);
    assert.deepEqual(listedAlone("100 m / 50 g\n80 sts cast on").map(([original]) => original), ["80"]);
});

test("an edge count the row spells out usually stays the same", () => {
    assert.deepEqual(marked("Purl until 7 sts remain, K1, P1, K1, P1, K1, P2"), ["7"]);
    assert.deepEqual(marked("Knit to 4 st before end of round, ssk, k2, on every round."), ["4"]);
    assert.deepEqual(marked("Row 1 RS: Sl1 pwise wyib, [p1, k1tbl] 5 times, p1, knit to last 12 sts, [p1, k1tbl] 6 times"), ["5", "12", "6"]);
});

test("an edge count needs every one of its stitches named", () => {
    // Too few named, too many, none, and a stretch too long to be an edge.
    assert.deepEqual(marked("Knit until 7 sts remain, P1, K1."), []);
    assert.deepEqual(marked("Knit until 4 sts remain, k2, p2, k2."), []);
    assert.deepEqual(marked("Purl until 8 sts before marker, turn."), []);
    assert.deepEqual(marked("Knit to last 40 sts, [k1, p1] 20 times."), []);
    // A repeat at the start of another row doesn't make up this row's edge.
    assert.deepEqual(marked("Row 1: Sl1, [p1, k1] 5 times, p1. Row 2: knit to last 12 sts, [p1, k1] 6 times"), ["12", "6"]);
});

// At 22 to 25 sts, 4 × 0.88 rounds back to 4.
const CLOSE = { sts: 22, rows: 22 };
const closeTimes = (text: string) => findMissedNumbers({ patternText: text, slots: findSizeListSlots(text), resolved: EIGHT }, new Set(), { sts: 25, rows: 25 }, CLOSE)!
    .filter(({ kind }) => kind === "times")
    .map(({ original, suggestion }) => [original, suggestion]);
const BY_SIZE = "2 (2) 3 (4) 5 (5) 6 (6)";

test("a shaping repeat that differs by size is listed even where scaling leaves it, with no figure", () => {
    assert.deepEqual(closeTimes(`Work the decrease round ${BY_SIZE} more times.`), [["4", null]]);
    assert.deepEqual(closeTimes(`*K2, M1, rep from * ${BY_SIZE} more times.`), [["4", null]]);
    assert.deepEqual(closeTimes(`[Dec round, knit 5 rounds] ${BY_SIZE} times.`), [["4", null]]);
});

test("other repeat counts that scaling leaves aren't listed", () => {
    assert.deepEqual(closeTimes(`Work rows 1 and 2 another ${BY_SIZE} times.`), []);
    assert.deepEqual(closeTimes("Work the decrease round 4 (4) 4 (4) 4 (4) 4 (4) more times."), []);
    assert.deepEqual(closeTimes(`M1L, [k2, p2] ${BY_SIZE} times, M1R.`), []);
});

test("a note in brackets before the count isn't taken for the repeated stitches", () => {
    assert.deepEqual(closeTimes(`Work the decrease round (RS) ${BY_SIZE} more times.`), [["4", null]]);
    assert.deepEqual(closeTimes(`Work the increase row (approx. 2 cm) ${BY_SIZE} more times.`), [["4", null]]);
    assert.deepEqual(closeTimes(`Repeat the decrease round (see note) ${BY_SIZE} more times.`), [["4", null]]);
    assert.deepEqual(closeTimes(`Work the decrease round (p. 4) ${BY_SIZE} more times.`), [["4", null]]);
    assert.deepEqual(closeTimes(`M1L, (k2, p2) ${BY_SIZE} times, M1R.`), []);
    assert.deepEqual(closeTimes(`Work rows 1 and 2 altogether ${BY_SIZE} times.`), []);
});

test("the last size's paragraph is left off where it closes like the others", () => {
    const rounds = "Size S: k2 – 60 sts increased, 120 sts Size M: k3 – 60 sts increased, 180 sts Size L: k4 – 90 sts increased, 270 sts Knit to last 30 sts.";
    assert.deepEqual(unlisted(rounds, LETTERS(2)), ["60", "180", "30"]);
    // The knitter's own is the last one.
    assert.deepEqual(unlisted(rounds, LETTERS(3)), ["90", "270", "30"]);
    const totals = "Size S: work 9 times - end with 204 sts total. Size M: work 11 times, knit 1 - end with 218 sts total Size L: work 66 times - end with 270 sts total Knit 30 sts.";
    assert.ok(!unlisted(totals, LETTERS(1)).includes("270"));
    assert.ok(unlisted(totals, LETTERS(1)).includes("30"));
});

test("page numbers, gauges, swatches and measurements aren't listed", () => {
    for (const text of [
        "German short rows (see page 12) then knit.",
        "If there is less than 10 cm in 16 stitches and 24 rows, go down a size.",
        "If there is more than 10 cm in 16 stitches, go up a size.",
        "Knit 10 cm = 16 sts and 24 rows.",
        "Knit 10 cm = 16 sts and 24 rounds.",
        "Knit 10 cm = 16 sts and 24 rnds.",
        "If there is less than 10 cm in 24 rounds, go down a size.",
        "To swatch, cast on 49 sts and work the chart.",
        "Approximately 115 total yards required.",
        "Bust circumference (3-5 inches of ease): (39) in",
        "D: 14.5 E: 22 F: +/- 43",
    ]) assert.deepEqual(listedAlone(text).map(([original]) => original), [], text);
    // A schematic with a measurement for each size.
    assert.deepEqual(find("D: 13.5 (14, 14.5, 15, 16, 16, 17, 18)  E:   18 (20, 22, 24, 25, 26, 27, 28)  F:   +/- 43"), []);
    // A cast-on that isn't a swatch is still listed.
    assert.deepEqual(listedAlone("Cast on 49 sts.").map(([original]) => original), ["49"]);
});

test("the size of a chart's repeat stays the same", () => {
    assert.deepEqual(marked("The pattern repeat for the border consists of 24 sts."), ["24"]);
    assert.deepEqual(marked("On the back the 24 marked sts are worked 4 times."), ["24"]);
    assert.deepEqual(marked("After the last pattern repeat you have 120 sts."), []);
});

test("a number in a stitch's name doesn't end the last paragraph early or late", () => {
    const round = "Size S: *k2, LL1; rep to end – 60 sts increased, 120 sts Size M: *k2, LL1; rep to end – 60 sts increased, 180 sts Size L: *k2, LL1; rep to last 2 sts, k2 – 90 sts increased, 270 sts Knit 12 rnds. ";
    const next = "Size S: *k2, LL1; rep to end – 30 sts increased, 150 sts";
    const found = unlisted(round + next, LETTERS(2));
    assert.ok(found.includes("12") && !found.includes("270"), found.join());
});

test("a garment count isn't taken for a page number, gauge or swatch", () => {
    for (const text of [
        "After blocking your swatch, cast on 120 sts.",
        "Make a swatch, then cast on 120 sts.",
        "Knit a swatch before you cast on 120 sts.",
        "Work 5 cm over 120 sts.",
        "Work 10 cm over 120 sts.",
        "Continue for 10 cm in 120 sts.",
        "Work 10 cm / 4 in over 120 sts.",
        "Continue for 10 cm / 4 in over 120 sts.",
        "Work in rib 10 cm over 120 sts.",
        "Work straight 4 in over 120 sts.",
        "Turn to the next page 120 sts remain.",
    ]) assert.ok(listedAlone(text).some(([original]) => original === "120"), text);
});
