// Where each section's text starts and ends (computeSectionRanges in
// sectionRanges.ts). Cases are taken from real sample-pattern text. Run
// with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSectionRanges, startAtCastOn } from "./sectionRanges.js";
import { buildMatchContext } from "./parse.js";
import { findPageTops } from "./pdfText.js";

function section(name: string, source_quote: string) {
    return { name, source_quote, stitch_count: 0, repeat_multiple: 1, row_count: 0, row_repeat_multiple: 1, shaping_phases: [] };
}

// The text of each section's range.
function rangesOf(text: string, sections: any[]): string[] {
    const ranges = computeSectionRanges(text, sections);
    return sections.map((_, i) => {
        const r = ranges.get(i)!;
        return text.slice(r.start, r.end).trim();
    });
}

// A seamless dog sweater: each quote is the checkpoint at the END of
// its section. Ranges used to start at the quote, so "Work 10 rounds" fell
// outside Neck Ribbing and the chest's instructions fell inside it.
const DOG_SWEATER =
    "Neck Ribbing Cast on 48 Sts. Work 10 rounds in rib (K1, P1) You should still have 48 Sts on your needles. " +
    "Chest Round 1: K entire round, Kfb. There are now a total of 72 Sts on your needles.";

test("a section starts at its heading, not at an end-of-section quote", () => {
    const [neck, chest] = rangesOf(DOG_SWEATER, [
        section("Neck Ribbing", "You should still have 48 Sts on your needles."),
        section("Chest", "There are now a total of 72 Sts on your needles."),
    ]);
    assert.ok(neck!.startsWith("Neck Ribbing Cast on 48"));
    assert.ok(neck!.includes("Work 10 rounds"));
    assert.ok(!neck!.includes("Chest"));
    assert.ok(chest!.startsWith("Chest Round 1"));
});

test("a heading split by an unreadable ligature still matches", () => {
    // Sock C: the PDF's "ti" comes out as U+FFFD.
    const text = "Leg Knit 60 rounds. Slip-s�tch Heel Flap Work across 28 sts. Repeat rows 1 and 2 for a total of 28 rows worked.";
    const [, flap] = rangesOf(text, [
        section("Leg", "Knit 60 rounds."),
        section("Slip-stitch Heel Flap", "Repeat rows 1 and 2 for a total of 28 rows worked."),
    ]);
    assert.ok(flap!.startsWith("Slip-s�tch Heel Flap"));
});

test("a heading with a ligature split by a space still matches", () => {
    const text = "Body Knit 40 rounds. Cuff o ff Bind off 20 sts loosely.";
    const [, cuff] = rangesOf(text, [section("Body", "Knit 40 rounds."), section("Cuff off", "Bind off 20 sts loosely.")]);
    assert.ok(cuff!.startsWith("Cuff o ff"));
});

test("a quote that opens the section, before its heading word, stays the start", () => {
    // Sock B: "Cast on 56 stitches" comes before the word "RIBBING".
    const text = "Cast on 56 stitches. RIBBING Work 12 rounds of 1x1 ribbing. LEG Round 1: K all stitches.";
    const [ribbing] = rangesOf(text, [section("RIBBING", "Cast on 56 stitches."), section("LEG", "Round 1: K all stitches.")]);
    assert.ok(ribbing!.startsWith("Cast on 56 stitches."));
    assert.ok(!ribbing!.includes("LEG"));
});

test("only looks back as far as the previous section", () => {
    // sock E: section names like "cuff" also appear in the overview, long
    // before the instructions. The heading found must be the one after the
    // previous section, nearest the quote.
    const text = "Construction: the cuff, then the heel flap. cuff: Cast on 60 sts. Work in rib. heel flap: Work back and forth over 30 sts.";
    const [cuff, flap] = rangesOf(text, [section("cuff", "Cast on 60 sts."), section("heel flap", "Work back and forth over 30 sts.")]);
    assert.ok(cuff!.startsWith("cuff: Cast on 60"));
    assert.ok(flap!.startsWith("heel flap: Work back"));
});

test("with no quote in the text, the heading after the previous section is the start", () => {
    const text = "Body Knit 40 rounds. Sleeves Pick up 60 sts.";
    const [, sleeves] = rangesOf(text, [section("Body", "Knit 40 rounds."), section("Sleeves", "a sentence that isn't in the text")]);
    assert.ok(sleeves!.startsWith("Sleeves Pick up"));
});

// sock E, the case that stamped nothing: the overview names every section,
// and the quotes below are what Gemini returned for this text.
const SOCK_E =
    "The socks are cast on at the cuff, then worked to the heel. The gusset is worked in decreasing rounds. " +
    "cuff: Using smaller needles cast on 36 (40, 44, 52,  60, 64, 72) sts, PM and join. Work in 1x1 rib. " +
    "gusset: Work rounds 1-2 a total of 7 (7, 8, 9,  10, 12, 13) times. [36 (40, 44, 52,  60, 64, 72) sts]";

test("a quote with its double spaces collapsed is still found", () => {
    const [cuff, gusset] = rangesOf(SOCK_E, [
        section("cuff", "Using smaller needles cast on 36 (40, 44, 52, 60, 64, 72) sts, PM and join."),
        section("gusset", "Work rounds 1-2 a total of 7 (7, 8, 9, 10, 12, 13) times."),
    ]);
    assert.ok(cuff!.startsWith("cuff: Using smaller"));
    assert.ok(gusset!.startsWith("gusset: Work rounds"));
});

test("a quote with its size lists cut down to one size is still found", () => {
    const [cuff, gusset] = rangesOf(SOCK_E, [
        section("cuff", "Using smaller needles cast on 60 sts, PM and join."),
        section("gusset", "[60 sts]"),
    ]);
    assert.ok(cuff!.startsWith("cuff: Using smaller"));
    assert.ok(gusset!.startsWith("gusset: Work rounds"));
});

test("size lists written as 126 (130) 134 (138) are cut down the same way", () => {
    const text = "The body is knit first. BODY Knit until 42 (44) 46 (48) 50 rounds have been completed. SLEEVES Pick up 60 sts.";
    const [body] = rangesOf(text, [section("BODY", "Knit until 46 rounds have been completed."), section("SLEEVES", "Pick up 60 sts.")]);
    assert.ok(body!.startsWith("BODY Knit until"));
});

test("a number only stands in for a size list that contains it", () => {
    // The first list has no 61, so the quote has to be the second one.
    const text = "cuff: Cast on 36 (60, 72) sts. leg: Knit. cuff: Cast on 37 (61, 73) sts.";
    const [cuff] = rangesOf(text, [section("cuff", "Cast on 61 sts.")]);
    assert.equal(cuff, "cuff: Cast on 37 (61, 73) sts.");
});

test("a quote that spells out an unreadable ligature is still found", () => {
    const text = "Make the Cuff and Leg first. Cuff Cast on 56. Repeat Round 1 nineteen more \uFFFDmes (20 rounds total). Leg Round 1: knit.";
    const [cuff] = rangesOf(text, [section("Cuff", "Repeat Round 1 nineteen more times (20 rounds total)."), section("Leg", "Round 1: knit.")]);
    assert.ok(cuff!.startsWith("Cuff Cast on 56"));
});

test("with no quote in the text, a real heading wins over a mention in the introduction", () => {
    const [cuff, gusset] = rangesOf(SOCK_E, [section("cuff", "not in the text"), section("gusset", "not in the text either")]);
    assert.ok(cuff!.startsWith("cuff: Using smaller"));
    assert.ok(gusset!.startsWith("gusset: Work rounds"));
});

test("a mention between the heading and the quote isn't taken for the heading", () => {
    const text = "cuff: Cast on 60 sts. gusset: Pick up 10 sts. The sock gusset is formed by picking up. Work 14 rounds.";
    const [cuff, gusset] = rangesOf(text, [section("cuff", "Cast on 60 sts."), section("gusset", "Work 14 rounds.")]);
    assert.equal(cuff, "cuff: Cast on 60 sts.");
    assert.ok(gusset!.startsWith("gusset: Pick up 10"));
});

test("a section the page layout puts out of order still starts at its heading", () => {
    const text = "heel turn: 18 sts remain. toe: The toe is shaped by decreases. Work 6 times. Graft 20 sts. gusset: Pick up 16 sts.";
    const [, , toe] = rangesOf(text, [section("heel turn", "18 sts remain."), section("gusset", "Pick up 16 sts."), section("toe", "Graft 20 sts.")]);
    assert.equal(toe, "toe: The toe is shaped by decreases. Work 6 times. Graft 20 sts.");
});

test("a heading stored after its page's text covers the whole page", () => {
    const text = "Sizes and gauge. Cast on 60 sts. YOKE Now increase. YOKE CONT’D You have 90 sts. ";
    const item = (words: string, y: number) => ({ text: words, offset: text.indexOf(words), x: 37, y });
    const pages = [[item("Sizes and gauge.", 700)], [item("Cast on 60 sts.", 690), item("YOKE", 750)], [item("YOKE CONT’D", 750), item("You have 90 sts.", 690)]];
    const yoke = [{ name: "YOKE", source_quote: "You have 90 sts." }];
    assert.equal(computeSectionRanges(text, yoke, findPageTops(pages)).get(0)!.start, text.indexOf("Cast on"));
});

test("two columns starting level aren't a page heading", () => {
    const items = [{ text: "BODY", offset: 0, x: 37, y: 750 }, { text: "Knit.", offset: 5, x: 37, y: 700 }, { text: "SLEEVES", offset: 11, x: 300, y: 750 }];
    assert.equal(findPageTops([items]).size, 0);
});

test("a running title above a page's heading is passed over", () => {
    const pages = [0, 100, 200].map(at => [{ text: "Text.", offset: at, x: 37, y: 690 }, { text: "THE PULLOVER", offset: at + 10, x: 37, y: 760 }, { text: `PART ${at}`, offset: at + 30, x: 37, y: 750 }]);
    assert.equal(findPageTops(pages).get(130), 100);
});

test("a second column that starts higher than the first isn't a page heading", () => {
    const items = [{ text: "Knit.", offset: 0, x: 37, y: 500 }, { text: "SLEEVES", offset: 6, x: 300, y: 750 }];
    assert.equal(findPageTops([items]).size, 0);
});

test("a second column's heading level with the first's isn't a page heading", () => {
    const items = [{ text: "Gauge.", offset: 0, x: 37, y: 500 }, { text: "BODY", offset: 7, x: 37, y: 750 }, { text: "SLEEVES", offset: 12, x: 300, y: 750 }];
    assert.deepEqual([...findPageTops([items]).keys()], [7]);
});

test("a section starts at a cast-on printed above its heading", () => {
    const text = "BEGINS SWEATER With smaller needle, cast on 294 sts. Join to work in the rnd. Hem Work in rib for 6”. Body Knit every round.";
    const sections = [{ ...section("Hem", "Work in rib for 6”."), stitch_count: 294 }, { ...section("Body", "Knit every round."), stitch_count: 294 }];
    const started = (list: typeof sections) => {
        const ranges = computeSectionRanges(text, list);
        startAtCastOn(list, ranges, buildMatchContext(text, "3"));
        return [text.slice(ranges.get(0)!.start).slice(0, 11), text.slice(ranges.get(1)!.start).slice(0, 9)];
    };
    // Only the first section after the cast-on takes it.
    assert.deepEqual(started(sections), ["cast on 294", "Body Knit"]);
    // A cast-on of some other count isn't the section's.
    assert.deepEqual(started(sections.map(s => ({ ...s, stitch_count: 100 }))), ["Hem Work in", "Body Knit"]);
    // Nor is it this section's to round if its repeat doesn't suit another of the same count.
    const ribbed = [sections[0]!, { ...sections[1]!, repeat_multiple: 1 }, { ...section("Brim", "Not in the text."), stitch_count: 294, repeat_multiple: 2 }];
    assert.deepEqual(started([{ ...ribbed[0]!, repeat_multiple: 1 }, ribbed[1]!, ribbed[2]!] as typeof sections), ["Hem Work in", "Body Knit"]);
    // A larger repeat doesn't suit it either unless it divides: 6 isn't a multiple of 4.
    assert.deepEqual(started([{ ...ribbed[0]!, repeat_multiple: 6 }, ribbed[1]!, { ...ribbed[2]!, repeat_multiple: 4 }]), ["Hem Work in", "Body Knit"]);
});

test("a later mention of casting on doesn't hide the cast-on", () => {
    const start = (lead: string) => {
        const text = `BEGIN ${lead} Hem Work in rib.`;
        const list = [{ ...section("Hem", "Work in rib."), stitch_count: 294 }];
        const ranges = computeSectionRanges(text, list);
        const context = { ...buildMatchContext(text, "3"), sectionStarts: [ranges.get(0)!.start] };
        startAtCastOn(list, ranges, context);
        // The record of where sections start moves with it.
        assert.deepEqual(context.sectionStarts, [ranges.get(0)!.start]);
        return text.slice(ranges.get(0)!.start).slice(0, 11);
    };
    assert.equal(start("Cast on 294 sts using the long-tail cast on."), "Cast on 294");
    assert.equal(start("CO 294 sts. Note: cast on loosely."), "CO 294 sts.");
    // Another cast-on with its own count isn't passed over.
    assert.equal(start("Cast on 294 sts. Sleeve: cast on 40 sts."), "Hem Work in");
});
