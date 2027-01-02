import { test } from "node:test";
import assert from "node:assert/strict";
import { findPartLists, isRunTotal, rescalePartCounts, settlePartTotals } from "./partCounts.js";
import { findSizeListSlots } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";
import { findPartHeadings } from "./missedNumbers.js";

const pattern = { sts: 20, rows: 28 };
const knitter = { sts: 22, rows: 30 };

function contextFor(text: string, size = "") {
    return { patternText: text, slots: findSizeListSlots(text), resolved: size ? resolveSizePosition(text, size) : null };
}

// Each change, as "printed>new", in order.
function changes(text: string, size = "", sections: any[] = [], ranges = new Map<number, { start: number; end: number }>()) {
    return rescalePartCounts(contextFor(text, size), sections, ranges, pattern, knitter).placed.map(p => `${p.from}>${p.to}`);
}

test("a total split into parts is split the same way at the new gauge", () => {
    // A sample pattern: "each" after a number ends it, and raglan lines stay as printed.
    const text = "Work rows 1 to 4 a total of 16 times. Fronts : 50 sts each Back : 102 sts Sleeves : 68 sts each Raglan : 3 sts each, 12 total Total : 350 sts Joining";
    const lists = findPartLists(contextFor(text), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 1);
    const values = [...lists[0]!.newValues.values()];
    // 2 fronts, a back, 2 sleeves and 4 raglan lines.
    assert.equal(values[0]! * 2 + values[1]! + values[2]! * 2 + values[3]! * 4, lists[0]!.newTotal);
    assert.equal(values[3], 3);
    assert.equal(lists[0]!.newTotal, 385);
});

test("a capital Each starts the next part", () => {
    // 393176.
    const text = "There are now a total of 144 sts, divided as follows: Back: 60 sts Each shoulder: 14 sts Front: 56 sts Row 6: knit.";
    assert.deepEqual(changes(text), ["60>66", "14>15", "56>62", "144>158"]);
});

test("parts in a set-up round add up to their section's count", () => {
    // A sample pattern: no total printed, so the parts have to make the section's own count.
    const text = "Set-up Round: K20 sts (Back), PM, K4 sts (Sleeve), PM, K40 sts (Front), PM, K4 sts (Sleeve), PM, K20 sts (Back). SHORT ROWS";
    const sections = [{ name: "MOCK NECK", stitch_count: 88 }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    // 97 at this gauge, but the front has to stay as wide as the back.
    assert.deepEqual(changes(text, "", sections, ranges), []);
    settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    assert.equal((sections[0] as any).new_stitch_count, 96);
    assert.deepEqual(changes(text, "", sections, ranges), ["20>22", "40>44", "20>22"]);
    // Another section's count isn't enough without a printed total.
    assert.deepEqual(changes(text, "", sections, new Map([[0, { start: text.length, end: text.length + 10 }]])), []);
});

test("parts that don't add up are left alone", () => {
    assert.deepEqual(changes("[120 sts: 30 sts for each front, 20 sts for each sleeve, and 40 sts for back]"), []);
    // Nor do parts with no total and no section.
    assert.deepEqual(changes("[5 sts (each front), 2 sts (each shoulder seam), 44 sts (back)]"), []);
});

test("parts in pairs make an even total", () => {
    // A sample pattern's 120 would be 132 at this gauge, which two fronts and two backs can make.
    const text = "(32 sts inc'd; 120 sts); 48 sts each Front/Back, 12 sts each sleeve. WORK RAGLAN";
    const sections = [{ name: "SHORT ROWS", stitch_count: 120 }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    // 133 at a gauge of 22.2, which pairs can't make: the nearest they can is 132.
    const odd = { sts: 22.2, rows: 30 };
    settlePartTotals(contextFor(text), sections, ranges, pattern, odd);
    assert.equal((sections[0] as any).new_stitch_count, 132);
});

test("later lists of the same parts grow by what the shaping adds", () => {
    // A sample cardigan: 8 sts increased a row, 2 to each part.
    const text = "[101 sts: 16 sts for each front, 17 sts for each sleeve, and 35 sts for back] Row 1: inc. Rep 4 times. [133 sts: 20 sts for each front, 21 sts for each sleeve, and 51 sts for back] Next";
    const lists = findPartLists(contextFor(text), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 2);
    const [first, second] = lists.map(l => [...l.newValues.values()]);
    // Each part gains about what it did in the pattern, scaled.
    const gain = (lists[1]!.newTotal - lists[0]!.newTotal) / (133 - 101);
    [4, 4, 16].forEach((printed, i) => assert.ok(Math.abs(second![i]! - first![i]! - printed * gain) <= 1));
    assert.equal(second![0]! * 2 + second![1]! * 2 + second![2]!, lists[1]!.newTotal);
});

test("plural parts count for both", () => {
    const text = "All sizes [349 sts: 58 sts for fronts, 59 sts for sleeves, and 115 sts for back] Cont";
    assert.equal(findPartLists(contextFor(text), [], new Map(), pattern, knitter).length, 1);
});

test("a part's count follows it to later steps", () => {
    const text = "Fronts : 50 sts each Back : 102 sts Sleeves : 72 sts each Total : 346 sts. Next row: place next 72 sts on hold, CO 11 sts. Sleeves: knit the 72 held sleeve sts. Work 72 rows.";
    const placed = rescalePartCounts(contextFor(text), [], new Map(), pattern, knitter).placed;
    const at = (phrase: string) => placed.find(p => p.offset === text.indexOf(phrase) + phrase.length - 2)?.to;
    const sleeves = at("Sleeves : 72");
    assert.ok(sleeves !== undefined && sleeves !== 72);
    assert.equal(at("place next 72"), sleeves);
    assert.equal(at("knit the 72"), sleeves);
    // A 72 that isn't the sleeves' stays.
    assert.equal(at("Work 72"), undefined);
});

test("the knitter's size is read from size lists", () => {
    const text = "Sizes S (M, L) Fronts : 20 (25, 30) sts each Back : 40 (50, 60) sts Total : 80 (100, 120) sts. CO 10 (12, 14) sts. K 4 (5, 6). Knit 2 (3, 4).";
    const placed = rescalePartCounts(contextFor(text, "M"), [], new Map(), pattern, knitter).placed;
    const to = (from: number) => placed.find(p => p.from === from)!.to;
    assert.deepEqual(placed.map(p => p.from), [25, 50, 100]);
    // 110 at this gauge, but two fronts as wide as the back make a multiple of 4.
    assert.equal(to(100), 108);
    assert.equal(to(25) * 2, to(50));
    assert.equal(to(25) * 2 + to(50), 108);
});

test("a section with shaping keeps the count its shaping ends on", () => {
    const text = "(32 sts inc'd; 120 sts); 48 sts each Front/Back, 12 sts each sleeve. WORK RAGLAN";
    const odd = { sts: 22.2, rows: 30 };
    const sections: any[] = [{ name: "SHORT ROWS", stitch_count: 120, shaping_phases: [{ start_stitch_count: 88 }] }];
    settlePartTotals(contextFor(text), sections, new Map([[0, { start: 0, end: text.length }]]), pattern, odd);
    assert.equal(sections[0].new_stitch_count, undefined);
});

test("a later section on one part's stitches starts from that part's new count", () => {
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340 sts. Body. SLEEVES Knit the 70 held sleeve sts, dec.";
    const sleevesAt = text.indexOf("SLEEVES");
    const sections: any[] = [{ name: "Yoke", stitch_count: 340 }, { name: "Sleeves", stitch_count: 50, shaping_phases: [{ start_stitch_count: 70 }] }];
    const ranges = new Map([[0, { start: 0, end: sleevesAt }], [1, { start: sleevesAt, end: text.length }]]);
    const runs = settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    const placed = rescalePartCounts(contextFor(text), sections, ranges, pattern, knitter, runs).placed;
    const sleeves = placed.find(p => p.offset === text.indexOf("70 sts each"))!.to;
    assert.equal(sections[1].new_start_count, sleeves);
    assert.equal(placed.find(p => p.offset === text.indexOf("70 held"))?.to, sleeves);
    // A total the shaping then moves is split with the sleeves kept as given.
    sections[0].new_stitch_count = 378;
    const moved = rescalePartCounts(contextFor(text), sections, ranges, pattern, knitter, runs).placed;
    const to = (at: string) => moved.find(p => p.offset === text.indexOf(at))?.to;
    assert.equal(to("70 sts each"), sleeves);
    assert.equal(to("70 held"), sleeves);
    assert.equal(2 * to("50 sts each")! + to("100 sts")! + 2 * sleeves, 378);
    // When the fronts can't stay exactly as wide as the back, they come close
    // rather than the list disagree with the sleeve section.
    sections[0].new_stitch_count = 376;
    const close = rescalePartCounts(contextFor(text), sections, ranges, pattern, knitter, runs).placed;
    const at = (where: string) => close.find(p => p.offset === text.indexOf(where))?.to;
    assert.equal(at("70 sts each"), sections[1].new_start_count);
    assert.equal(at("70 held"), sections[1].new_start_count);
    assert.equal(2 * at("50 sts each")! + at("100 sts")! + 2 * sleeves, 376);
    assert.ok(Math.abs(2 * at("50 sts each")! - at("100 sts")!) <= 4);
});

test("a row, round or size number is never a list's total", () => {
    assert.deepEqual(changes("Fronts: 10 sts each, Back: 30 sts, Sleeves: 6 sts each. Row 62: knit."), []);
    assert.deepEqual(changes("Row 88: K20 sts (Back), PM, K4 sts (Sleeve), PM, K40 sts (Front), PM, K4 sts (Sleeve), PM, K20 sts (Back). Next"), []);
    assert.deepEqual(changes("Back: 60 sts, Front: 60 sts. Size 120: work even."), []);
    // A count before a colon still is.
    assert.equal(changes("Fronts: 10 sts each, Back: 30 sts, Sleeves: 6 sts each. 62 sts: work even.").length, 4);
});

test("a part named after a full stop doesn't make the count before it that part's", () => {
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340 sts. Body: work in rib, then bind off 70 sts. Sleeves: Cast on 40 sts.";
    const placed = rescalePartCounts(contextFor(text), [], new Map(), pattern, knitter).placed;
    assert.equal(placed.find(p => p.offset === text.indexOf("70 sts. Sleeves")), undefined);
});

test("a later section is only given a count that keeps its stitch pattern's repeat", () => {
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340 sts. Body. SLEEVES Knit the 70 held sleeve sts, dec.";
    const sleevesAt = text.indexOf("SLEEVES");
    const ranges = new Map([[0, { start: 0, end: sleevesAt }], [1, { start: sleevesAt, end: text.length }]]);
    const sleeves = rescalePartCounts(contextFor(text), [], new Map(), pattern, knitter).placed.find(p => p.offset === text.indexOf("70 sts each"))!.to;
    // A repeat the sleeves' new count doesn't keep.
    const multiple = Math.abs(sleeves - 70) + 1;
    const sections: any[] = [{ name: "Yoke", stitch_count: 340 }, { name: "Sleeves", stitch_count: 50, repeat_multiple: multiple, shaping_phases: [{ start_stitch_count: 70 }] }];
    settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    assert.equal(sections[1].new_start_count, undefined);
});

test("a mention in a section that works the stitches to its own count is left to it", () => {
    // The sleeves are worked in "Arms", whose 4-stitch repeat rounds 70 its own way.
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340 sts. Body. ARMS Knit the 70 held sleeve sts, dec.";
    const armsAt = text.indexOf("ARMS");
    const ranges = new Map([[0, { start: 0, end: armsAt }], [1, { start: armsAt, end: text.length }]]);
    const sections: any[] = [{ name: "Yoke", stitch_count: 340 }, { name: "Arms", stitch_count: 50, repeat_multiple: 4, shaping_phases: [{ start_stitch_count: 70 }] }];
    const runs = settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    const placed = rescalePartCounts(contextFor(text), sections, ranges, pattern, knitter, runs).placed;
    const sleeves = placed.find(p => p.offset === text.indexOf("70 sts each"))!.to;
    assert.notEqual((sleeves - 70) % 4, 0);
    assert.equal(placed.find(p => p.offset === text.indexOf("70 held")), undefined);
    // With no section of its own there, it follows the list.
    const alone = rescalePartCounts(contextFor(text), [], new Map(), pattern, knitter).placed;
    assert.equal(alone.find(p => p.offset === text.indexOf("70 held"))?.to, sleeves);
});

test("a total at the end of a sentence is read", () => {
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340. Next, 3.5 in.";
    assert.equal(changes(text).length, 4);
});

test("a printed total moves only its own section or the next", () => {
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340 sts. BODY Knit. SLEEVE Cast on 340 sts.";
    const at = (word: string) => text.indexOf(word);
    const sections: any[] = [{ name: "Neck", stitch_count: 62 }, { name: "Body", stitch_count: 200 }, { name: "Sleeve", stitch_count: 340 }];
    const ranges = new Map([[0, { start: 0, end: at("BODY") }], [1, { start: at("BODY"), end: at("SLEEVE") }], [2, { start: at("SLEEVE"), end: text.length }]]);
    const odd = { sts: 22.2, rows: 30 };
    const runs = settlePartTotals(contextFor(text), sections, ranges, pattern, odd);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.section, undefined);
    assert.equal(sections[2].new_stitch_count, undefined);
});

test("both steps use the same lists, without the numbers a cuff panel takes", () => {
    const text = "(32 sts inc'd; 120 sts); 48 sts each Front/Back, 12 sts each sleeve. WORK RAGLAN";
    const sections: any[] = [{ name: "SHORT ROWS", stitch_count: 120 }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    assert.equal(settlePartTotals(contextFor(text), sections, ranges, pattern, knitter, new Set([text.indexOf("48")])).length, 0);
    const runs = settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    assert.equal(runs.length, 1);
    // Taken by something else since: left alone.
    const context = { ...contextFor(text), taken: new Set([text.indexOf("12 sts")]) };
    assert.deepEqual(rescalePartCounts(context, sections, ranges, pattern, knitter, runs).placed, []);
});

test("a list that can't be split gives up quickly", () => {
    const text = "10 sts each back, 11 sts each front, 12 sts each sleeve, 13 sts each back, 14 sts each front, 15 sts each sleeve, 16 sts each back, 17 sts each front. Next";
    // Every part is in pairs, so an odd total can't be made.
    const sections = [{ name: "Yoke", stitch_count: 216, new_stitch_count: 237 }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    const started = Date.now();
    assert.deepEqual(findPartLists(contextFor(text), sections, ranges, pattern, knitter), []);
    assert.ok(Date.now() - started < 5000);
});

test("raglan lines don't hold the parts that match them", () => {
    // The sleeves (12 in all) match the raglan lines (4 of 3) but still grow.
    const text = "Fronts: 10 sts each, Back: 30 sts, Sleeves: 6 sts each, Raglan: 3 sts each. Total: 74 sts.";
    const wide = { sts: 30, rows: 30 };
    const placed = rescalePartCounts(contextFor(text), [], new Map(), pattern, wide).placed;
    assert.ok(placed.some(p => p.from === 6 && p.to > 7));
    assert.ok(!placed.some(p => p.from === 3));
});

test("the steps after a moved count, on the same stitches, move with it", () => {
    const text = "(32 sts inc'd; 120 sts); 48 sts each Front/Back, 12 sts each sleeve. NEXT Work even on 120 sts.";
    const at = text.indexOf("NEXT");
    const sections: any[] = [{ name: "SHORT ROWS", stitch_count: 120 }, { name: "Next", stitch_count: 120 }, { name: "Raglan", stitch_count: 120, shaping_phases: [{ start_stitch_count: 100 }] }];
    const ranges = new Map([[0, { start: 0, end: at }], [1, { start: at, end: text.length }]]);
    settlePartTotals(contextFor(text), sections, ranges, pattern, { sts: 22.2, rows: 30 });
    assert.deepEqual(sections.map(s => s.new_stitch_count), [132, 132, undefined]);
});

test("a later section's count comes from a list only up to the next list", () => {
    const text = "Fronts: 50 sts each, Back: 100 sts, Sleeves: 70 sts each. Total: 340 sts. Body. Back: 100 sts, Front: 100 sts. Total: 200 sts. SLEEVES Knit the 70 held sleeve sts.";
    const sleevesAt = text.indexOf("SLEEVES");
    const sections: any[] = [{ name: "Yoke", stitch_count: 340 }, { name: "Sleeves", stitch_count: 50, shaping_phases: [{ start_stitch_count: 70 }] }];
    const ranges = new Map([[0, { start: 0, end: sleevesAt }], [1, { start: sleevesAt, end: text.length }]]);
    settlePartTotals(contextFor(text), sections, ranges, pattern, knitter);
    assert.equal(sections[1].new_start_count, undefined);
});

test("mentions leave out the numbers something else takes, and unchanged list numbers are kept", () => {
    const text = "Fronts: 10 sts each, Back: 30 sts, Sleeves: 6 sts each, Raglan: 3 sts each. Total: 74 sts. Place 6 sleeve sts on hold.";
    const wide = { sts: 30, rows: 30 };
    const mention = text.indexOf("6 sleeve");
    const runs = settlePartTotals(contextFor(text), [], new Map(), pattern, wide);
    assert.ok(rescalePartCounts(contextFor(text), [], new Map(), pattern, wide, runs).placed.some(p => p.offset === mention));
    const counts = rescalePartCounts(contextFor(text), [], new Map(), pattern, wide, runs, new Set([mention]));
    assert.ok(!counts.placed.some(p => p.offset === mention));
    // The raglan's 3 stays as printed, in a range given back as dealt with.
    const raglan = text.indexOf("3 sts");
    assert.ok(!counts.placed.some(p => p.offset === raglan));
    assert.ok(counts.taken.some(r => raglan >= r.start && raglan < r.end));
});

test("a total a sentence or two before its list counts when it's worded as one", () => {
    const list = "Distribution of stitches: 30 sts (left front), 1 raglan st, 40 sts (left sleeve), 1 raglan st, 60 sts (back), 1 raglan st, 40 sts (right sleeve), 1 raglan st, 30 sts (right front). Next row:";
    const text = `Work 20 rows with raglan increases. There are now 204 sts on the needle. The next row is a RS row. ${list}`;
    assert.deepEqual(changes(text), ["30>33", "40>44", "60>66", "40>44", "30>33", "204>224"]);
    // Not a count that isn't worded as a total, nor one further back.
    assert.deepEqual(changes(`Cast on 204 sts. The next row is a RS row. ${list}`), []);
    assert.deepEqual(changes(`There are now 204 sts on the needle. ${"Knit 1 row. ".repeat(30)}${list}`), []);
});

test("parts can be for the back, and one raglan stitch between all parts", () => {
    const each = "Work rounds 1-2 a total of 6 times = 208 sts. The stitch distribution is now: 60 sts for the back/front, 42 sts for each sleeve and 1 raglan-st between all parts. Round 1:";
    assert.deepEqual(changes(each), ["60>66", "42>46", "208>228"]);
    const named = "Knit to the end. A total of 160 sts. From here on this is the beginning of the round. The stitch distribution is now 50 sts for the back, 30 sts for the right sleeve, 50 sts for the front and 30 sts for the left sleeve. Knit 1 round.";
    assert.deepEqual(changes(named), ["50>55", "30>33", "50>55", "30>33", "160>176"]);
});

test("parts can add up to the count their section's shaping starts from", () => {
    const text = "The stitch distribution is now 50 sts for the back, 30 sts for the right sleeve, 50 sts for the front and 30 sts for the left sleeve. Knit 1 round.";
    const sections = [{ name: "Yoke", stitch_count: 304, repeat_multiple: 1, shaping_phases: [{ start_stitch_count: 160, stitches_per_event: 8, event_count: 18, interval_rows: 2 }] }];
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    const context = contextFor(text);
    const runs = settlePartTotals(context, sections, ranges, pattern, knitter);
    // The section's own count isn't set from it: its shaping decides that.
    assert.equal((sections[0] as any).new_stitch_count, undefined);
    assert.deepEqual(rescalePartCounts(context, sections, ranges, pattern, knitter, runs).placed.map(p => `${p.from}>${p.to}`), ["50>55", "30>33", "50>55", "30>33"]);
});

test("a list whose total is kept as printed is kept too", () => {
    const text = "Knit to the end. A total of 160 sts. The stitch distribution is now 50 sts for the back, 30 sts for the right sleeve, 50 sts for the front and 30 sts for the left sleeve.";
    const context = contextFor(text);
    const kept = new Set([text.indexOf("160")]);
    const runs = settlePartTotals(context, [], new Map(), pattern, knitter, undefined, kept);
    assert.deepEqual(rescalePartCounts(context, [], new Map(), pattern, knitter, runs).placed, []);
    // Without it, the list changes.
    assert.equal(rescalePartCounts(context, [], new Map(), pattern, knitter, settlePartTotals(contextFor(text), [], new Map(), pattern, knitter)).placed.length, 5);
});

// Each change, as "offset:printed>new", from the lists settlePartTotals() finds.
function placedWith(text: string, sections: any[] = [], ranges = new Map<number, { start: number; end: number }>(), kept?: Set<number>) {
    const context = contextFor(text);
    const runs = settlePartTotals(context, sections, ranges, pattern, knitter, undefined, kept);
    return rescalePartCounts(context, sections, ranges, pattern, knitter, runs).placed.map(p => `${p.offset}:${p.from}>${p.to}`);
}

const RAGLAN_LIST = "Distribution of stitches: 30 sts (left front), 1 raglan st, 40 sts (left sleeve), 1 raglan st, 60 sts (back), 1 raglan st, 40 sts (right sleeve), 1 raglan st, 30 sts (right front).";

test("a far total belongs to the first list after it, not the next one too", () => {
    const text = `There are now 204 sts on the needle. ${RAGLAN_LIST} Slip 40 sleeve sts to holder. Then: ${RAGLAN_LIST}`;
    const placed = placedWith(text);
    assert.equal(placed.filter(p => p.endsWith(":204>224")).length, 1);
    // The mention between the lists follows the first list's sleeve.
    assert.ok(placed.includes(`${text.indexOf("40 sleeve")}:40>44`));
});

test("a far total has to be in the list's own section", () => {
    const list = RAGLAN_LIST.replace("Distribution of stitches:", "Parts:").replace("60 sts (back)", "46 sts (back)");
    // Further back than a total right before its list, which can be the step before's.
    const text = `Knit to end. = 190 sts. BACK Cast on with the long-tail method and knit 2 rows. ${list}`;
    const ranges = new Map([[0, { start: 0, end: text.indexOf("BACK") }], [1, { start: text.indexOf("BACK"), end: text.length }]]);
    assert.deepEqual(placedWith(text, [{ name: "A", stitch_count: 190, repeat_multiple: 4 }, { name: "BACK", stitch_count: 150 }], ranges), []);
    // In one section, it's the list's total.
    assert.equal(placedWith(text, [{ name: "A", stitch_count: 190, repeat_multiple: 4 }], new Map([[0, { start: 0, end: text.length }]])).length, 6);
});

test("only a total kept in the list's own section keeps the list", () => {
    const text = "YOKE Back: 60 sts, Front: 60 sts, Sleeves: 40 sts each. BODY Join and knit 200 sts.";
    const ranges = new Map([[0, { start: 0, end: text.indexOf("BODY") }], [1, { start: text.indexOf("BODY"), end: text.length }]]);
    const sections = () => [{ name: "YOKE", stitch_count: 200 }, { name: "BODY", stitch_count: 200 }];
    const expected = ["11:60>66", "26:60>66", "43:40>44"];
    assert.deepEqual(placedWith(text, sections(), ranges, new Set([text.indexOf("200")])), expected);
    // Kept in the list's own section, it keeps the list.
    assert.deepEqual(placedWith(text, sections(), new Map([[0, { start: 0, end: text.length }]]), new Set([text.indexOf("200")])), []);
});

// A sample cardigan, size 5 of 9.
const SIZES = "Sizes: 1 (2, 3, 4, 5) (6, 7, 8, 9). ";
const LIST_137 = "[101 (115, 121, 133, 137) (141, 147, 149, 155) sts: 16 (18, 21, 23, 23) (24, 24, 24, 25) sts for each front, 17 (20, 19, 22, 23) (23, 25, 26, 28) sts for each sleeve, and 35 (39, 41, 43, 45) (47, 49, 49, 49) sts for back]";
const LIST_145 = "[109 (123, 129, 141, 145) (149, 155, 157, 163) sts: 17 (19, 22, 24, 24) (25, 25, 25, 26) sts for each front, 19 (22, 21, 24, 25) (25, 27, 28, 30) sts for each sleeve, and 37 (41, 43, 45, 47) (49, 51, 51, 51) sts for back]";

test("a page number before a list isn't one of its sizes", () => {
    const text = `${SIZES}Sample Cardigan | Page 4 ${LIST_145} Continue`;
    const slots = findSizeListSlots(text);
    assert.equal(slots.get(text.indexOf("4 ["))?.length, undefined);
    assert.deepEqual(slots.get(text.indexOf("109")), { slot: 1, length: 9, listStart: text.indexOf("109"), listEnd: text.indexOf(") sts:") });
    assert.equal(findPartLists(contextFor(text, "5"), [], new Map(), pattern, knitter).length, 1);
    // A page that changes by size is a size list, its first page included.
    for (const pages of ["see chart on page 4 (5, 6, 7, 8)", "see chart on page 4 [5, 6, 7, 8]"]) {
        const at = pages.indexOf("4 ");
        assert.deepEqual(findSizeListSlots(pages).get(at), { slot: 1, length: 5, listStart: at, listEnd: pages.length - 1 });
    }
});

test("a list for only some sizes is read in the knitter's place", () => {
    const text = `${SIZES}Sizes 5 (6, 7, 8, 9) only Row 1: inc. Rep a total of 2 (3, 6, 8, 12) times. [169 (185, 227, 253, 307) sts: 28 (31, 37, 41, 50) sts for each front, 29 (31, 39, 44, 54) sts for each sleeve, and 55 (61, 75, 83, 99) sts for back] All sizes`;
    const base = contextFor(text, "5");
    const context = { ...base, partHeadings: findPartHeadings(text, base.resolved!) };
    const lists = findPartLists(context, [], new Map(), pattern, knitter);
    assert.equal(lists.length, 1);
    assert.equal(lists[0]!.total, 169);
    // Without the heading, nothing says which place is the knitter's.
    assert.equal(findPartLists(base, [], new Map(), pattern, knitter).length, 0);
});

test("a total the same number of stitches on from the list before, in every size, stays that far on", () => {
    // "(8 sts inc'd)" between them in every size: rescaled on its own, 145
    // would be 160 at this gauge, not 151 + 8.
    const text = `${SIZES}${LIST_137} Row 1 (RS): *K to 2 sts bef m, kfb, k1, SM, kfb; rep from * 3 more times (8 sts inc'd). ${LIST_145} Continue`;
    const lists = findPartLists(contextFor(text, "5"), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 2);
    assert.equal(lists[1]!.newTotal, lists[0]!.newTotal + 8);
    const values = [...lists[1]!.newValues.values()];
    assert.equal(values[0]! * 2 + values[1]! * 2 + values[2]!, lists[1]!.newTotal);
});

test("a total isn't carried across a total rebuilt with its repeats rescaled", () => {
    // A lone total between the two lists was rebuilt 2 sts on (loneTotals.ts):
    // the later list moves with it, not 8 on from the list before.
    const text = `${SIZES}${LIST_137} Row 1 (RS): *K to 2 sts bef m, kfb, k1, SM, kfb; rep from * 3 more times (8 sts inc'd). ${LIST_145} Continue`;
    const between = text.indexOf("Row 1");
    const context = { ...contextFor(text, "5"), totalShifts: [{ start: between, end: text.length, by: 2 }] };
    const lists = findPartLists(context, [], new Map(), pattern, knitter);
    assert.equal(lists.length, 2);
    assert.equal(lists[1]!.newTotal, 162);
});

test("a total isn't carried from a list this pass doesn't stamp", () => {
    // settlePartTotals() sees both lists; rescalePartCounts() only the ones
    // nothing has claimed since. A list taken by something else may not be
    // stamped as the carry would have it, so the later one is rescaled on its own.
    const text = `${SIZES}${LIST_137} Row 1 (RS): *K to 2 sts bef m, kfb, k1, SM, kfb; rep from * 3 more times (8 sts inc'd). ${LIST_145} Continue`;
    const context = contextFor(text, "5");
    const runs = settlePartTotals(context, [], new Map(), pattern, knitter);
    assert.equal(runs.length, 2);
    assert.equal(findPartLists(context, [], new Map(), pattern, knitter, runs)[1]!.newTotal, 159);
    assert.equal(findPartLists(context, [], new Map(), pattern, knitter, [runs[1]!])[0]!.newTotal, 160);
});
const CHAIN = (between = "") => `${SIZES}${LIST_137}${between} Row 1 (RS): *K to 2 sts bef m, kfb, k1, SM, kfb; rep from * 3 more times (8 sts inc'd). ${LIST_145} Continue`;

test("a carried total follows the list before's total as it stands when stamped", () => {
    // The list before is its section's count, which the shaping can move
    // after the totals are settled: the later list stays 8 on from it.
    const text = CHAIN();
    const context = contextFor(text, "5");
    const sections: any[] = [{ name: "YOKE", stitch_count: 137 }];
    const ranges = new Map([[0, { start: text.indexOf("[101"), end: text.length }]]);
    const runs = settlePartTotals(context, sections, ranges, pattern, knitter);
    sections[0].new_stitch_count = 153;
    const lists = findPartLists(context, sections, ranges, pattern, knitter, runs);
    assert.equal(lists[0]!.newTotal, 153);
    assert.equal(lists[1]!.newTotal, 161);
});

test("a total isn't carried across its section's shaping", () => {
    // Shaping from 133 to 149 covers 137 to 145: its repeats move with the row
    // gauge, so the stitches between do too.
    const text = CHAIN();
    const ranges = new Map([[0, { start: text.indexOf("[101"), end: text.length }]]);
    const yoke = (phase: object): any[] => [{ name: "YOKE", stitch_count: 101, shaping_phases: [{ interval_rows: 2, ...phase }] }];
    const across = findPartLists(contextFor(text, "5"), yoke({ start_stitch_count: 133, stitches_per_event: 8, event_count: 2 }), ranges, pattern, knitter);
    assert.equal(across.length, 2);
    assert.equal(across[1]!.newTotal, 160);
    // Decreases from 149 to 137, given unsigned.
    const down = findPartLists(contextFor(text, "5"), yoke({ start_stitch_count: 149, stitches_per_event: 2, event_count: 6 }), ranges, pattern, knitter);
    assert.equal(down[1]!.newTotal, 160);
    // Shaping before them (a sample cardigan's 101 to 125) isn't.
    const outside = findPartLists(contextFor(text, "5"), yoke({ start_stitch_count: 101, stitches_per_event: 8, event_count: 3 }), ranges, pattern, knitter);
    assert.equal(outside[1]!.newTotal, outside[0]!.newTotal + 8);
});

test("a total is carried only from the nearest list before", () => {
    // The list between differs from the later one by 7 in one size and 8 in
    // the rest, so the later one is rescaled on its own, not carried past it.
    const between = " Knit 1 rnd. [102 (115, 121, 133, 137) (141, 147, 149, 155) sts: 16 (18, 21, 23, 23) (24, 24, 24, 25) sts for each front, 17 (20, 19, 22, 23) (23, 25, 26, 28) sts for each sleeve, and 35 (39, 41, 43, 45) (47, 49, 49, 49) sts for back]";
    const lists = findPartLists(contextFor(CHAIN(between), "5"), [], new Map(), pattern, knitter);
    assert.equal(lists.length, 3);
    assert.equal(lists[2]!.newTotal, 160);
});

test("a carried total the parts can't make, as they're held now, gives way to the list's own", () => {
    const text = CHAIN();
    const context = contextFor(text, "5");
    const runs = settlePartTotals(context, [], new Map(), pattern, knitter);
    assert.equal(findPartLists(context, [], new Map(), pattern, knitter, runs)[1]!.newTotal, 159);
    // The sleeves and back held (as the underarms hold the sleeves): the
    // fronts are 2 alike, so 159 would need them to make an odd 53.
    for (const [part, to] of [["sleeve", 28], ["back", 50]] as const) runs[1]!.given.set(part, to);
    const lists = findPartLists(context, [], new Map(), pattern, knitter, runs);
    assert.equal(lists.length, 2);
    assert.equal(lists[1]!.newTotal, 160);
});

test("a total isn't carried past a list between with no total of its own", () => {
    // The list between is its section's count, with no total printed: the
    // stitches can change there without the two totals showing it.
    const between = " Knit 1 rnd: 16 (18, 21, 23, 23) (24, 24, 24, 25) sts for each front, 17 (20, 19, 22, 24) (23, 25, 26, 28) sts for each sleeve, and 35 (39, 41, 43, 47) (47, 49, 49, 49) sts for back.";
    const text = CHAIN(between);
    const sections: any[] = [{ name: "YOKE", stitch_count: 141 }];
    const ranges = new Map([[0, { start: text.indexOf("[101"), end: text.length }]]);
    const lists = findPartLists(contextFor(text, "5"), sections, ranges, pattern, knitter);
    assert.equal(lists.length, 3);
    assert.equal(lists[1]!.total, 141);
    assert.equal(lists[2]!.newTotal, 160);
});

const SAMPLE_SIZES = "Sizes: XS (S, M, L, XL). ";

test("a list with no total is read when its parts are in size lists", () => {
    // A sample pattern: a status line after the yoke increases, with no total and
    // no count of the parse's. 78 + 2 x 44 + 78 = 244 is 268 at this gauge.
    const text = `${SAMPLE_SIZES}Rep last 2 rounds 2 (3, 3, 4, 5) more times. [62 (70, 78, 86, 92) sts (front), 42 (44, 44, 46, 48) sts (each sleeve), 62 (70, 78, 86, 92) sts (back)] Separating sleeves and body`;
    assert.deepEqual(changes(text, "M"), ["78>86", "44>48", "78>86"]);
    // The same list printed for one size only isn't read: it may be another size's.
    assert.deepEqual(changes(`${SAMPLE_SIZES}Size M only: [78 sts (front), 44 sts (each sleeve), 78 sts (back)] Next`, "M"), []);
});

test("in a list with no total, parts the same in every size stay and only the rest grow", () => {
    // The fronts and seams are 5 and 2 in every size: 14 + 52 is 14 + 57,
    // not 73 all told with a back of 59.
    const text = `${SAMPLE_SIZES}[5 sts (each front), 2 sts (each shoulder seam), 44 (48, 52, 56, 58) sts (back)] Continue`;
    assert.deepEqual(changes(text, "M"), ["52>57"]);
});

// Laura's pullover, size 5: short rows add 8 to the back and front and nothing
// to the sleeves beyond their share, so each part ends where its start and the
// added stitches put it.
const SHORT_ROWS = (later: string) => `Set-up Round: K20 sts (Back), PM, K4 sts (Sleeve), PM, K40 sts (Front), PM, K4 sts (Sleeve), PM, K20 sts (Back). SHORT ROWS Work them. ${later} WORK RAGLAN`;

test("a list that groups its parts another way grows each from where the list before put it", () => {
    const text = SHORT_ROWS("(32 sts inc'd; 120 sts); 48 sts each Front/Back, 12 sts each sleeve.");
    const split = text.indexOf("SHORT ROWS");
    const sections = [{ name: "MOCK NECK", stitch_count: 88, repeat_multiple: 4 }, { name: "SHORT ROWS", stitch_count: 120, new_stitch_count: 128 }];
    const ranges = new Map([[0, { start: 0, end: split }], [1, { start: split, end: text.length }]]);
    const gauge = [{ sts: 18, rows: 23 }, { sts: 20, rows: 28 }] as const;
    const runs = settlePartTotals(contextFor(text), sections, ranges, ...gauge);
    const placed = rescalePartCounts(contextFor(text), sections, ranges, ...gauge, runs).placed.map(p => `${p.from}>${p.to}`);
    // The set-up's 22, 4 and 44, then 8 more on the back, front and each sleeve.
    assert.deepEqual(placed.filter(p => p.startsWith("48>") || p.startsWith("12>")), ["48>52"]);
});

test("stitches that don't follow the gauge are left out of how much the parts grow", () => {
    const text = SHORT_ROWS("(42 sts inc'd; 132 sts); 48 sts each Front/Back, 12 sts each sleeve, 12 raglan sts.")
        .replace("K20 sts (Back). SHORT", "K20 sts (Back), 2 raglan sts. SHORT");
    const split = text.indexOf("SHORT ROWS");
    const sections = [{ name: "MOCK NECK", stitch_count: 90, new_stitch_count: 98 }, { name: "SHORT ROWS", stitch_count: 132, new_stitch_count: 204 }];
    const ranges = new Map([[0, { start: 0, end: split }], [1, { start: split, end: text.length }]]);
    const gauge = [{ sts: 18, rows: 23 }, { sts: 20, rows: 28 }] as const;
    const runs = settlePartTotals(contextFor(text), sections, ranges, ...gauge);
    const placed = rescalePartCounts(contextFor(text), sections, ranges, ...gauge, runs).placed.map(p => `${p.from}>${p.to}`);
    // The pattern adds 32 to the parts and the gauge 96: 3 times as many each,
    // from the set-up's 44, 44 and 4 each.
    assert.deepEqual(placed.filter(p => p.startsWith("48>") || p.startsWith("12>") || p.startsWith("4>")), ["48>68", "12>28"]);
});

test("the same stitches grouped another way keep each part where the list before put it", () => {
    // A sample pattern at its own gauge, 21 to 23 sts: marking a raglan stitch at each
    // edge of the back and front takes 2 from each, and the sleeves stay.
    // Split afresh, the second list would be 108 and 52, which a knitter
    // with 111 and 51 on the needles can't get to by marking stitches.
    const text = `${SAMPLE_SIZES}A total of 256 (272, 296, 312, 324) sts. The stitch distribution is now 81 (89, 101, 109, 111) sts for the back, 47 (47, 47, 47, 51) sts for the right sleeve, 81 (89, 101, 109, 111) sts for the front and 47 (47, 47, 47, 51) sts for the left sleeve. Knit 1 round and mark the raglan-sts. The stitch distribution is now 79 (87, 99, 107, 109) sts for the back/front, 47 (47, 47, 47, 51) sts for each sleeve and 1 raglan-st between all parts. Work in the round`;
    const lists = findPartLists(contextFor(text, "M"), [], new Map(), { sts: 21, rows: 25 }, { sts: 23, rows: 29 });
    assert.equal(lists.length, 2);
    const [first, second] = lists.map(l => [...l.newValues.values()]);
    assert.deepEqual(first!.sort((a, b) => a - b), [51, 51, 111, 111]);
    assert.deepEqual(second, [109, 51, 1]);
    assert.equal(lists[1]!.newTotal, lists[0]!.newTotal);
});

test("a list with no total that may be cut short is left alone", () => {
    // A sample pattern misprints the front's "sts" as "m", which ends the list there.
    // Read as it stands, the left sleeve and front would change and the rest wouldn't.
    const misprint = `${SAMPLE_SIZES}Distribution: 1 raglan st, 80 (80, 84, 84, 86) sts (left sleeve), 1 raglan st, 110 (110, 116, 116, 116) sts (back), 1 raglan st, 110 (110, 116, 116, 116) m (front). Work`;
    assert.deepEqual(changes(misprint, "M"), []);
});

test("a comma after a part's size list doesn't end the list", () => {
    // A sample sweater: "k8 (...), left sleeve stitches". The parts are in size lists for every size.
    const list = "k8 (8, 8, 9, 9) right sleeve stitches, pm, k25 (26, 26, 28, 28) front stitches, pm, k8 (8, 8, 9, 9), left sleeve stitches, pm, k25 (26, 26, 28, 28) back stitches.";
    const text = `${SAMPLE_SIZES}Next round: ${list} Shape neckline`;
    assert.equal(changes(text, "M").length, 4);
    // The same list with the comma gone reads the same way.
    assert.deepEqual(changes(text.replace("9), left", "9) left"), "M"), changes(text, "M"));
    // A comma before the next instruction, or a label with no unit, isn't one.
    for (const next of [", front: k25 (26, 26, 28, 28), back: done", ", back k25 (26, 26, 28, 28), front done", ", back loop", ", front sts: k25 (26, 26, 28, 28), back sts: done"]) {
        assert.deepEqual(changes(`${SAMPLE_SIZES}Next round: k8 (8, 8, 9, 9)${next}. Shape neckline`, "M"), [], next);
    }
});

test("in a list with no total, a part none of in this size stays none", () => {
    // XS has no shoulder stitches: the back and front take all the growth
    // (44 + 20 = 64 is 70), and the shoulders don't become 1 each.
    const text = `${SAMPLE_SIZES}[0 (0, 2, 2, 4) sts (each shoulder), 44 (48, 52, 56, 58) sts (back), 20 (22, 24, 26, 28) sts (front)] Continue`;
    assert.deepEqual(changes(text, "XS"), ["44>48", "20>22"]);
});

test("a part none of in this size stays none, with or without a total, however the list is found", () => {
    // Invented: front + shoulder + 2 sleeves + back make the total in every size.
    const total = "100 (112, 126, 140, 154) sts";
    const byLayout = "Now: front 30 (34, 38, 42, 46) sts, shoulder 0 (0, 2, 4, 6) sts, sleeve 20 (22, 24, 26, 28) sts, back 30 (34, 38, 42, 46) sts, sleeve 20 (22, 24, 26, 28) sts.";
    const byWords = "30 (34, 38, 42, 46) sts for front, 0 (0, 2, 4, 6) sts for shoulder, 20 (22, 24, 26, 28) sts for each sleeve, and 30 (34, 38, 42, 46) sts for back]";
    for (const text of [byLayout, `You have ${total}. ${byLayout}`, `[${byWords}`, `[${total}: ${byWords}`]) {
        for (const sts of [20, 24, 26]) {
            const lists = findPartLists(contextFor(SAMPLE_SIZES + text, "XS"), [], new Map(), pattern, { sts, rows: 28 });
            assert.equal(lists.length, 1, text);
            const { numbers, newValues, newTotal } = lists[0]!;
            assert.equal(newValues.get(numbers.find(n => n.value === 0)!.offset), 0, text);
            assert.equal(numbers.reduce((sum, n) => sum + n.weight * newValues.get(n.offset)!, 0), newTotal, text);
        }
    }
});

test("a list with no total and no section isn't the total of a count before it", () => {
    // The 244 before it is another step's count, with nothing saying it's the
    // list's: a repeat step fixing it mustn't set or stop the list.
    const text = `${SAMPLE_SIZES}Inc every other rnd until 196 (220, 244, 268, 284) sts. Knit 1 rnd. [62 (70, 78, 86, 92) sts (front), 42 (44, 44, 46, 48) sts (each sleeve), 62 (70, 78, 86, 92) sts (back)] Separating`;
    const context = contextFor(text, "M");
    const runs = settlePartTotals(context, [], new Map(), pattern, knitter);
    assert.equal(runs.length, 1);
    assert.equal(isRunTotal(context, runs[0]!, text.indexOf("244")), false);
});

test("a regrouped list keeps its parts in a pass without the list before", () => {
    // rescalePartCounts() leaves out a list something has taken a number of
    // since settlePartTotals(): the next list mustn't fall back to a fresh
    // split (108 and 52) while sections were given 109 and 51.
    const text = `${SAMPLE_SIZES}A total of 256 (272, 296, 312, 324) sts. The stitch distribution is now 81 (89, 101, 109, 111) sts for the back, 47 (47, 47, 47, 51) sts for the right sleeve, 81 (89, 101, 109, 111) sts for the front and 47 (47, 47, 47, 51) sts for the left sleeve. Knit 1 round and mark the raglan-sts. The stitch distribution is now 79 (87, 99, 107, 109) sts for the back/front, 47 (47, 47, 47, 51) sts for each sleeve and 1 raglan-st between all parts. Work in the round`;
    const context = contextFor(text, "M");
    const from = { sts: 21, rows: 25 }, to = { sts: 23, rows: 29 };
    const runs = settlePartTotals(context, [], new Map(), from, to);
    assert.equal(runs.length, 2);
    assert.deepEqual([...findPartLists(context, [], new Map(), from, to, runs)[1]!.newValues.values()], [109, 51, 1]);
    const later = findPartLists(context, [], new Map(), from, to, runs.slice(1));
    assert.deepEqual([...later[0]!.newValues.values()], [109, 51, 1]);
});

test("a list with no total isn't cut short by a part named in the next or last sentence", () => {
    // "Place 44 sleeve sts on hold" is the next step's, not a part the list
    // left out: a full stop ends the list.
    const list = "[62 (70, 78, 86, 92) sts (front), 42 (44, 44, 46, 48) sts (each sleeve), 62 (70, 78, 86, 92) sts (back)]";
    assert.deepEqual(changes(`${SAMPLE_SIZES}Knit 1 rnd. ${list}. Place 42 (44, 44, 46, 48) sleeve sts on hold.`, "M"), ["78>86", "44>48", "78>86", "44>48"]);
    const after = `${SAMPLE_SIZES}A total of 168 (176, 184, 192, 200) sts: 40 (42, 44, 46, 48) sts (each front), 88 (92, 96, 100, 104) sts (back). Knit 1 row. Now [80 (84, 88, 92, 96) sts (front), 88 (92, 96, 100, 104) sts (back)] Next`;
    // (The front and back: the list before has no part this one lacks.)
    assert.equal(changes(after, "M").length, 5);
});

test("a list isn't regrouped when a part counts a different number of times in it", () => {
    // Each front's 44 is 48, so the front, both fronts together, is 96, not
    // 88 + 48 - 44 = 92, nor 94 with the back taking the rest: a part
    // counted twice before and once now isn't moved by the first list's shift.
    const text = `${SAMPLE_SIZES}A total of 168 (176, 184, 192, 200) sts: 40 (42, 44, 46, 48) sts for each front and 88 (92, 96, 100, 104) sts for the back. Knit 1 row and mark the raglan-sts. Now 80 (84, 88, 92, 96) sts for the front, 86 (90, 94, 98, 102) sts for the back and 1 raglan-st between all parts. Next`;
    const placed = changes(text, "M");
    assert.deepEqual(placed.slice(0, 3), ["44>48", "96>106", "184>202"]);
    // The front, both fronts at 48 each, is at least 96.
    assert.ok(Number(placed[3]!.split(">")[1]) >= 96, String(placed[3]));
});

test("a list with no total is left alone when a part's size list doesn't cover every size", () => {
    // Under a heading for some sizes, the sleeve's list is those sizes' and the
    // front's and back's every size's: the sleeve isn't the same in every
    // size, nor known to change with it. Held as printed, the front and back
    // would take all the growth.
    const text = `${SAMPLE_SIZES}S (M, L, XL) only: Knit 1 rnd. [62 (70, 78, 86, 92) sts (front), 44 (44, 46, 48) sts (each sleeve), 62 (70, 78, 86, 92) sts (back)] Separating`;
    const base = contextFor(text, "M");
    const context = { ...base, partHeadings: findPartHeadings(text, base.resolved!) };
    assert.deepEqual(rescalePartCounts(context, [], new Map(), pattern, knitter).placed, []);
});
