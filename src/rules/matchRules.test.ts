// Cases are taken from real sample-pattern text. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, isAcceptableMatch, findAcceptableNumberIndex, type MatchContext } from "./matchRules.js";
import type { ResolvedSize } from "./resolveSize.js";
import { findPartHeadings } from "./missedNumbers.js";

function sizes(position: number, totalSizes: number): ResolvedSize {
    return { position, totalSizes, labels: Array.from({ length: totalSizes }, (_, i) => String(i + 1)), matchedLabel: null };
}

function context(patternText: string, resolved: ResolvedSize | null): MatchContext {
    return { patternText, slots: findSizeListSlots(patternText), resolved };
}

// Slot of every number in `text`, as "value@slot/length", for lists only.
function slotsOf(text: string): string[] {
    return [...findSizeListSlots(text)].map(([offset, s]) => `${text.slice(offset).match(/^[\d.]+(?:st|nd|rd|th)?/)![0]}@${s.slot}/${s.length}`);
}

// Every offset where `value` is accepted.
function accepted(text: string, value: string, type: string, resolved: ResolvedSize | null): number[] {
    const ctx = context(text, resolved);
    const hits: number[] = [];
    for (let i = text.indexOf(value); i !== -1; i = text.indexOf(value, i + 1)) {
        if (isAcceptableMatch(ctx, i, value, type)) hits.push(i);
    }
    return hits;
}

test("size lists: common bracket layouts", () => {
    assert.deepEqual(slotsOf("Cast on 56 (64, 72) stitches."), ["56@1/3", "64@2/3", "72@3/3"]);
    assert.deepEqual(slotsOf("still have 38 (42) 48 (52) 58 (64) Sts"), ["38@1/6", "42@2/6", "48@3/6", "52@4/6", "58@5/6", "64@6/6"]);
    assert.deepEqual(slotsOf("another 16 (18, 20) (28, 30) times"), ["16@1/5", "18@2/5", "20@3/5", "28@4/5", "30@5/5"]);
    assert.deepEqual(slotsOf("total (192) 204 (218) sts"), ["192@1/3", "204@2/3", "218@3/3"]);
    assert.deepEqual(slotsOf("K19(22,25), YO"), ["19@1/3", "22@2/3", "25@3/3"]);
    assert.deepEqual(slotsOf("every 4th (4th, 6th) round"), ["4th@1/3", "4th@2/3", "6th@3/3"]);
});

test("size lists: prose before the list isn't part of it", () => {
    assert.deepEqual(slotsOf("Repeat Rounds 1 & 2, 6 (6, 7, 8) more times"), ["6@1/4", "6@2/4", "7@3/4", "8@4/4"]);
    assert.deepEqual(slotsOf("Repeat Rows 1-2 another 16 (18, 20) times"), ["16@1/3", "18@2/3", "20@3/3"]);
});

test("size lists: placeholders hold a slot", () => {
    assert.deepEqual(slotsOf("27 (-, -, 39, 37) sts inc'd"), ["27@1/5", "39@4/5", "37@5/5"]);
    assert.deepEqual(slotsOf("first X (9) X (11) 13 (X) Sts"), ["9@2/6", "11@4/6", "13@5/6"]);
    // A dash after the list is prose, not an empty slot.
    assert.deepEqual(slotsOf("Sizes 1 (2) 3 (4) – Only Row 1"), ["1@1/4", "2@2/4", "3@3/4", "4@4/4"]);
});

test("size lists: slash-separated", () => {
    assert.deepEqual(slotsOf("cast on 22 120/130/140/150/160 sts"), ["120@1/5", "130@2/5", "140@3/5", "150@4/5", "160@5/5"]);
    // Two numbers are a fraction, not a list.
    assert.deepEqual(slotsOf("about 1/2 inch"), []);
    assert.deepEqual(accepted("pick up 94/98/104/108/112 sts", "98", "stitches", sizes(2, 5)), [11]);
    assert.deepEqual(accepted("pick up 94/98/104/108/112 sts", "104", "stitches", sizes(2, 5)), []);
});

test("size lists: slashes inside brackets", () => {
    // Two sample patterns: two groups of sizes, slashes between the bracketed ones.
    assert.deepEqual(slotsOf("Hem CO 202 (242 / 242 / 282 / 282), 322 (362 / 402 / 402 / 442) sts"),
        ["202@1/10", "242@2/10", "242@3/10", "282@4/10", "282@5/10", "322@6/10", "362@7/10", "402@8/10", "402@9/10", "442@10/10"]);
    assert.deepEqual(slotsOf("CO 8 (6 / 7 / 9 / 12 / 11), 13 (15 / 15 / 17 / 17 / 21) sts, rm, k3").length, 12);
    assert.deepEqual(slotsOf("(120/130/140) sts"), ["120@1/3", "130@2/3", "140@3/3"]);
    // Outside brackets a slash still doesn't join a list, and a fraction after one stays out.
    assert.deepEqual(slotsOf("k2 (3, 4) sts, then 1/2 inch"), ["2@1/3", "3@2/3", "4@3/3"]);
    assert.deepEqual(slotsOf("rounds 1 / 2 then 6 (7) sts"), ["6@1/2", "7@2/2"]);
    // A fraction inside the brackets, or after a bracket that has closed, reads as it always did.
    assert.deepEqual(slotsOf("measures 7 (7 1/2, 8, 8 1/2) inches"), ["7@1/3", "7@2/3", "1@3/3"]);
    assert.deepEqual(slotsOf("(6) 1/2 inch"), ["6@1/2", "1@2/2"]);
    assert.deepEqual(slotsOf("(6 / 7 / 8) sts, then 1/2 inch"), ["6@1/3", "7@2/3", "8@3/3"]);
    // Dashes for sizes a line skips count toward the run (two sample patterns).
    assert.deepEqual(slotsOf("*k25 (- / 30 / - / 14), 40 (- / - / 67 / -), m1L*"), ["25@1/10", "30@3/10", "14@5/10", "40@6/10", "67@9/10"]);
    assert.equal(slotsOf("a total of 7 (5 / 5 / 5 / 3 / 2), 2 (2 / - / - / - / -) times").length, 8);
    // Two numbers with a spaced slash are prose or a fraction, not sizes.
    assert.deepEqual(slotsOf("Knit a cropped (3 / 4 length) sleeve."), []);
    assert.deepEqual(slotsOf("measures 7 (7 1 / 2, 8) inches"), ["7@1/3", "7@2/3", "1@3/3"]);
});

test("size lists: numbers without brackets aren't lists", () => {
    assert.deepEqual(slotsOf("Repeat rounds 1 & 2 until 12 sts remain. 22 sts x 31 rows = 10 cm"), []);
});

test("whole numbers only", () => {
    assert.deepEqual(accepted("11 and 1", "1", "stitches", null), [7]);
    assert.deepEqual(accepted("measures 8.5 cm, then 8 more", "8", "stitches", null), [22]);
    assert.deepEqual(accepted("k2tog, then knit 2", "2", "stitches", null), [17]);
    assert.deepEqual(accepted("watch?v=ff_U8l2F3Fg", "8", "stitches", null), []);
    // One letter neighbor is fine.
    assert.deepEqual(accepted("k39 (43, 47) sts", "39", "stitches", sizes(1, 3)), [1]);
});

test("a number split across text items is still read as a whole", () => {
    // "22" as one string in patternText; the matcher must not take its first "2".
    assert.deepEqual(accepted("working on the 22 (24, 26) sts", "2", "stitches", null), []);
});

test("only the knitter's slot in a full size list", () => {
    const text = "Cast on 56 (64, 72) stitches.";
    assert.deepEqual(accepted(text, "64", "stitches", sizes(1, 3)), []);
    assert.deepEqual(accepted(text, "64", "stitches", sizes(2, 3)), [12]);
    // The same value in several slots: only the knitter's own one counts.
    const repeated = "across the 29 (33, 33, 33, 37, 37) sts";
    assert.deepEqual(accepted(repeated, "33", "stitches", sizes(3, 6)), [19]);
});

test("lists shorter than the full size list are skipped", () => {
    assert.deepEqual(accepted("work 4 (4, 6, 8) rounds", "6", "rows", sizes(3, 19)), []);
});

test("a shorter list after a heading for some sizes counts at the knitter's place in it", () => {
    const text = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Knit 10 (11) 12 (13) 14 (15) 16 (17) sts. Sizes - (-) - (-) 5 (6) 7 (8) only Knit 28 (30) 32 (34) sts.";
    const at = (value: string, position: number) => {
        const resolved = sizes(position, 8);
        const ctx = { ...context(text, resolved), partHeadings: findPartHeadings(text, resolved) };
        return isAcceptableMatch(ctx, text.indexOf(value + " ("), value, "stitches") || isAcceptableMatch(ctx, text.lastIndexOf(value), value, "stitches");
    };
    // Size 7 is the third of sizes 5-8.
    assert.deepEqual(["28", "30", "32", "34"].map(value => at(value, 7)), [false, false, true, false]);
    assert.deepEqual(["28", "30", "32", "34"].map(value => at(value, 5)), [true, false, false, false]);
    // A size the part isn't for has no place in it.
    assert.deepEqual(["28", "30", "32", "34"].map(value => at(value, 2)), [false, false, false, false]);
    // The full list still goes by the knitter's place in it.
    assert.equal(at("16", 7), true);
});

test("a heading for some sizes ends with its section", () => {
    const text = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Body: Sizes - (-) - (-) 5 (6) 7 (8) only Knit 28 (30) 32 (34) sts. Sleeves: Knit 40 (41) 42 (43) 44 (45) 46 (47) sts. Cuff: knit 50 (52) 54 (56) sts.";
    const resolved = sizes(7, 8);
    const ctx = { ...context(text, resolved), partHeadings: findPartHeadings(text, resolved), sectionStarts: [text.indexOf("Body"), text.indexOf("Sleeves")] };
    assert.equal(isAcceptableMatch(ctx, text.indexOf("32"), "32", "stitches"), true);
    // 54 is size 3's: the sizes 5-8 part ended with the body.
    assert.equal(isAcceptableMatch(ctx, text.indexOf("54"), "54", "stitches"), false);
    assert.equal(isAcceptableMatch({ ...ctx, sectionStarts: [] }, text.indexOf("54"), "54", "stitches"), true);
});

test("a heading just before its section's name still starts its part", () => {
    const text = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Body: Knit 40 (41) 42 (43) 44 (45) 46 (47) sts. Sizes - (-) - (-) 5 (6) 7 (8) only Sleeves: Knit 28 (30) 32 (34) sts.";
    const resolved = sizes(7, 8);
    const ctx = { ...context(text, resolved), partHeadings: findPartHeadings(text, resolved), sectionStarts: [text.indexOf("Body"), text.indexOf("Sleeves")] };
    assert.equal(isAcceptableMatch(ctx, text.indexOf("32"), "32", "stitches"), true);
});

test("a part's heading is read for the knitter's size, not one a pattern module reads", () => {
    const text = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Body: Sizes - (-) - (-) 5 (6) 7 (8) only Knit 28 (30) 32 (34) sts.";
    const ctx = { ...context(text, sizes(7, 8)), partHeadings: findPartHeadings(text, sizes(7, 8)), partHeadingsFor: { position: 7, totalSizes: 8 } };
    assert.equal(isAcceptableMatch(ctx, text.indexOf("32"), "32", "stitches"), true);
    // Size 5's number is 28, not the knitter's 32.
    assert.equal(isAcceptableMatch({ ...ctx, resolved: sizes(5, 8) }, text.indexOf("32"), "32", "stitches"), false);
});

test("other wording about sizes ends a part", () => {
    const text = "Sizes 1 (2) 3 (4) 5 (6) 7 (8). Body: Sizes - (-) - (-) 5 (6) 7 (8) only Knit 28 (30) 32 (34) sts. For the smaller sizes, knit 10 (11) 12 (13) sts.";
    const ctx = { ...context(text, sizes(7, 8)), partHeadings: findPartHeadings(text, sizes(7, 8)) };
    assert.equal(isAcceptableMatch(ctx, text.indexOf("32"), "32", "stitches"), true);
    // 12 is size 3's.
    assert.equal(isAcceptableMatch(ctx, text.indexOf("12"), "12", "stitches"), false);
});

test("without a resolved size, list slots aren't checked", () => {
    assert.deepEqual(accepted("Cast on 56 (64, 72) stitches.", "64", "stitches", null), [12]);
});

test("numbers outside lists are unaffected for stitches and rows", () => {
    assert.deepEqual(accepted("Work 12 rounds of 1x1 ribbing", "12", "rows", sizes(1, 3)), [5]);
});

test("shaping event counts need a repeat sentence", () => {
    assert.deepEqual(accepted("Repeat these two rounds 7 (8, 10) more times", "7", "shaping_event_count", sizes(1, 3)), [24]);
    assert.deepEqual(accepted("Repeat Rows 1-2 another 16 (18, 20) times", "16", "shaping_event_count", sizes(1, 3)), [24]);
    assert.deepEqual(accepted("worked a total of 16 (17, 18) increase rounds", "17", "shaping_event_count", sizes(2, 3)), [22]);
    assert.deepEqual(accepted("Work 5 times", "5", "shaping_event_count", null), [5]);
    // Same digits, not a repeat count.
    assert.deepEqual(accepted("BO 10 (11) 12 (14) Sts", "12", "shaping_event_count", sizes(3, 4)), []);
    assert.deepEqual(accepted("Rounds only until 8 stitches remain", "8", "shaping_event_count", null), []);
    assert.deepEqual(accepted("turn. Row 7: Make DS", "7", "shaping_event_count", null), []);
});

test("shaping intervals need 'every'", () => {
    assert.deepEqual(accepted("dec every 4th round", "4", "shaping_interval", null), [10]);
    assert.deepEqual(accepted("dec every 4 (4, 6) rounds", "4", "shaping_interval", sizes(1, 3)), [10]);
    assert.deepEqual(accepted("Round 2: Knit. Repeat Rows 1-2.", "2", "shaping_interval", null), []);
    assert.deepEqual(accepted("k1, k2tog, k1", "2", "shaping_interval", null), []);
});

test("findAcceptableNumberIndex returns the first acceptable occurrence in an item", () => {
    const text = "Intro. across the 29 (33, 33, 33, 37, 37) sts";
    const itemStart = 7;
    const item = text.slice(itemStart);
    const ctx = context(text, sizes(3, 6));
    // Slot 3 is the second "33", not the first.
    assert.equal(findAcceptableNumberIndex(item, itemStart, "33", "stitches", ctx), item.indexOf("33", item.indexOf("33") + 1));
    assert.equal(findAcceptableNumberIndex(item, -1, "33", "stitches", ctx), -1);
});

test("a count's own unit decides between stitches and rows", () => {
    // Sock C's heel flap has 28 stitches and 28 rows.
    const rows = "for a total of 28 (32, 36) rows worked";
    assert.deepEqual(accepted(rows, "28", "rows", sizes(1, 3)), [rows.indexOf("28")]);
    assert.deepEqual(accepted(rows, "28", "stitches", sizes(1, 3)), []);
    const stitches = "only across 28 (32, 36) s\uFFFDtches";
    assert.deepEqual(accepted(stitches, "28", "stitches", sizes(1, 3)), [stitches.indexOf("28")]);
    assert.deepEqual(accepted(stitches, "28", "rows", sizes(1, 3)), []);
});

test("a row label after a count isn't its unit", () => {
    for (const text of ["underarm 34 (38, 42) Rows: K2", "cast on 34 (38, 42) Round 1: knit"]) {
        assert.deepEqual(accepted(text, "38", "stitches", sizes(2, 3)), [text.indexOf("38")]);
    }
});

test("needle sizes and measurements aren't counts", () => {
    // The dog sweater: its 6-row ribbing turned a US6 needle into a US8.
    const text = "Change to 4 mm [US6] needles. Work 6 rows.";
    assert.deepEqual(accepted(text, "6", "rows", null), [text.lastIndexOf("6")]);
    assert.deepEqual(accepted("With 4mm needles", "4", "rows", null), []);
    assert.deepEqual(accepted("until it measures 15 (17, 18) cm", "17", "stitches", sizes(2, 3)), []);
});

test("inches, fractions and every way of writing a needle size aren't counts", () => {
    for (const text of ["measures 8” from", 'measures 8" from', "for 8 in. from", "for 8½” from", "for 8 1/2” from", "US #8 needles", "US size 8 needles", "#8 needles", "size 8 needles", "UK no. 8 needles"]) {
        const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null };
        assert.equal(isAcceptableMatch(context, text.indexOf("8"), "8", "stitches"), false, text);
    }
    for (const text of ["cast on 8 sts", "work 8 in pattern", "k8, p2", "8 (10, 12) sts"]) {
        const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null };
        assert.equal(isAcceptableMatch(context, text.indexOf("8"), "8", "stitches"), true, text);
    }
});

test("the row a section is worked to is a length, not a label", () => {
    const accepts = (text: string) => isAcceptableMatch({ patternText: text, slots: findSizeListSlots(text), resolved: null }, text.indexOf("36"), "36", "rows");
    for (const text of ["Continue in pattern through Round 36.", "Work until you have completed Row 36.", "ending with Row 36."]) assert.equal(accepts(text), true, text);
    for (const text of ["Round 36: knit", "Row 36 (WS): purl", "go back to row 36.", "Repeat from Row 1 through Row 36.", "Work until Round 36: knit"]) assert.equal(accepts(text), false, text);
});

test("stitches being worked are never a row count", () => {
    const find = (text: string, number: string, type: string) => findAcceptableNumberIndex(text, 0, number, type, { patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 2, labels: [], matchedLabel: null } });
    for (const text of ["K3, P to the last 3 sts, K3", "*P 6, k3* rep", "Sl 3, turn", "Cast on 3", "Bind off 3 (4), turn", "Knit 3 (4), pm"]) {
        assert.equal(find(text, "3", "rows"), -1, text);
    }
    for (const text of ["Knit 28 (32) rows", "Purl 28 rounds", "Work 28 rows", "Repeat for 28 (32) rounds", "Knit 28 more rounds", "Purl 28 (32) more rows", "Knit 28 garter stitch rows"]) {
        assert.equal(find(text, "28", "rows"), text.indexOf("28"), text);
    }
    assert.equal(find("Cast on 48 (52)", "48", "stitches"), 8);
    // The round is where to stop, not what the 28 counts.
    assert.equal(find("Knit 28 to end of round", "28", "rows"), -1);
});

test("an ordinal is never a row or stitch count, but can be a shaping interval", () => {
    const find = (text: string, number: string, type: string) => findAcceptableNumberIndex(text, 0, number, type, { patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 2, labels: [], matchedLabel: null } });
    for (const text of ["End just before the 4 th  buttonhole", "End just before the 4th buttonhole", "every 4th (6th) row"]) {
        assert.equal(find(text, "4", "rows"), -1, text);
        assert.equal(find(text, "4", "stitches"), -1, text);
    }
    assert.equal(find("the 2 nd marker", "2", "stitches"), -1);
    assert.equal(find("Decrease every 4th (6th) round", "4", "shaping_interval"), 15);
    assert.equal(find("Work 4 rows", "4", "rows"), 5);
    assert.equal(find("Leave 4 st on hold", "4", "stitches"), 6);
    for (const number of ["48", "21", "72"]) assert.equal(find(`Cast on ${number} st`, number, "stitches"), 8);
    for (const number of ["48", "11", "111"]) assert.equal(find(`Cast on ${number}st.`, number, "stitches"), 8);
    for (const text of ["the 21st row", "the 22nd row", "the 13th row", "the 11 th row", "the 84nd row", "the 92th row"]) {
        const number = /\d+/.exec(text)![0];
        assert.equal(find(text, number, "rows"), -1, text);
    }
});

test("the number in a size's name isn't a count", () => {
    const ok = (text: string, number: string, at = text.indexOf(number)) => ["rows", "stitches"].map(type => isAcceptableMatch({ patternText: text, slots: findSizeListSlots(text), resolved: null }, at, number, type));
    // A collar-yoke cardigan, where 4XL became 6XL.
    const heading = "3XL (4XL, 5XL, 6XL): Row 1 (RS): knit to marker";
    for (const number of ["3", "4", "5", "6"]) assert.deepEqual(ok(heading, number), [false, false], number);
    for (const [text, number] of [["Sizes 2XS and XS", "2"], ["0-6 mo (6-12 mo, 1-2 yrs)", "12"], ["0-6 mo (6-12 mo, 1-2 yrs)", "1"], ["Sizes 2-4 yrs:", "4"], ["Sizes 2 – 4 years:", "2"], ["NB (6 Month, 12 Month)", "12"]] as const) {
        assert.deepEqual(ok(text, number), [false, false], `${number} in ${text}`);
    }
    // Counts beside a size, or a letter, still are.
    for (const [text, number] of [["yardage 1200 XL 46", "1200"], ["Repeat 4x", "4"], ["Size XL: 40", "40"], ["4 more", "4"]] as const) {
        assert.deepEqual(ok(text, number), [true, true], `${number} in ${text}`);
    }
    assert.deepEqual(ok("Work 12 rows", "12"), [true, false]);
});

test("a marker's name isn't a count", () => {
    const ok = (text: string, number: string) => ["rows", "stitches"].map(type => isAcceptableMatch({ patternText: text, slots: findSizeListSlots(text), resolved: null }, text.indexOf(number), number, type));
    // A measured raglan, where M4 became M5 at 20x28.
    for (const text of ["P to M4 remove marker", "stopping 2 stitches before M4. Using", "K14, place M4, K13", "(M4)", "M4: slip it"]) assert.deepEqual(ok(text, "4"), [false, false], text);
    assert.deepEqual(ok("K13, M1R, K2", "1"), [false, false]);
    // A count after a size, or one that only follows a word ending in m.
    for (const text of ["Size M 40 sts", "cm40 sts"]) assert.deepEqual(ok(text, "40"), [false, true], text);
    assert.equal(ok("S36, M40, L44 sts", "40")[1], true);
    assert.deepEqual(ok("Place M4, K14", "14"), [false, true]);
});

test("the end of a one-sided row range is a label", () => {
    const accepts = (text: string) => isAcceptableMatch({ patternText: text, slots: findSizeListSlots(text), resolved: null }, text.indexOf("7"), "7", "rows");
    for (const text of ["WS Rows 3-7: Purl.", "RS Rows 4-7: Knit.", "(WS) Rows 2-7: purl.", "Rows 2-7 (WS): purl.", "Rows 3-7 (RS): knit.", "ws rows 3-7: purl.", "Rows 2-7 (ws): purl."]) assert.equal(accepts(text), false, text);
    for (const text of ["Rounds 2-7: knit.", "Rounds 2-7: k2, yo, k2tog.", "Rounds 2-7 (Chart A): knit.", "RS and WS Rows 2-7: knit.", "RS/WS Rows 2-7: knit.", "RS & WS Rows 2-7: knit."]) assert.equal(accepts(text), true, text);
});
