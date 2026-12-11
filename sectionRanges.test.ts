// Where each section's text starts and ends (computeSectionRanges in
// extractStampText.ts). Cases are taken from real sample-pattern text. Run
// with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSectionRanges } from "./extractStampText.js";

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

// Edinburgh Seamless Dog Sweater: each quote is the checkpoint at the END of
// its section. Ranges used to start at the quote, so "Work 10 rounds" fell
// outside Neck Ribbing and the chest's instructions fell inside it.
const EDINBURGH =
    "Neck Ribbing Cast on 48 Sts. Work 10 rounds in rib (K1, P1) You should still have 48 Sts on your needles. " +
    "Chest Round 1: K entire round, Kfb. There are now a total of 72 Sts on your needles.";

test("a section starts at its heading, not at an end-of-section quote", () => {
    const [neck, chest] = rangesOf(EDINBURGH, [
        section("Neck Ribbing", "You should still have 48 Sts on your needles."),
        section("Chest", "There are now a total of 72 Sts on your needles."),
    ]);
    assert.ok(neck!.startsWith("Neck Ribbing Cast on 48"));
    assert.ok(neck!.includes("Work 10 rounds"));
    assert.ok(!neck!.includes("Chest"));
    assert.ok(chest!.startsWith("Chest Round 1"));
});

test("a heading split by an unreadable ligature still matches", () => {
    // Broken Record socks: the PDF's "ti" comes out as U+FFFD.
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
    // Petty Harbour: "Cast on 56 stitches" comes before the word "RIBBING".
    const text = "Cast on 56 stitches. RIBBING Work 12 rounds of 1x1 ribbing. LEG Round 1: K all stitches.";
    const [ribbing] = rangesOf(text, [section("RIBBING", "Cast on 56 stitches."), section("LEG", "Round 1: K all stitches.")]);
    assert.ok(ribbing!.startsWith("Cast on 56 stitches."));
    assert.ok(!ribbing!.includes("LEG"));
});

test("only looks back as far as the previous section", () => {
    // RYE socks: section names like "cuff" also appear in the overview, long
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
