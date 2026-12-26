import { test } from "node:test";
import assert from "node:assert/strict";
import { rescalePartCounts, settlePartTotals } from "./partCounts.js";
import { alignUnderarms, underarmEndMultiples } from "./underarm.js";
import { shareLike } from "./links.js";
import { alignShapingEnds } from "../pipeline/shaping.js";
import { claimRanges, findSizeListSlots, type MatchContext } from "./matchRules.js";
import type { Gauge } from "../patterns/placements.js";
import { resolveSizePosition } from "./resolveSize.js";
import { findPartHeadings } from "./missedNumbers.js";

type Range = { start: number; end: number };

// The underarms, then the part lists split around the held sleeves, as
// alignSections() runs them. `to(words)` is the new value of the number
// right after `words`, or the number as printed if it wasn't changed.
function stamp(text: string, sections: any[], headings: string[], pattern: Gauge, knitter: Gauge, sleeveStart: (index: number) => number | undefined = () => undefined) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null, taken: new Set() };
    const starts = headings.map(h => text.indexOf(h));
    const ranges = new Map<number, Range>(starts.map((start, i) => [i, { start, end: starts[i + 1] ?? text.length }]));
    const runs = settlePartTotals(context, sections, ranges, pattern, knitter);
    const underarms = alignUnderarms(context, sections, ranges, pattern, knitter, runs, sleeveStart);
    claimRanges(context, underarms.taken);
    const parts = rescalePartCounts(context, sections, ranges, pattern, knitter, runs);
    const placed = [...parts.placed, ...underarms.placed.filter(u => !parts.placed.some(p => p.offset === u.offset))];
    const to = (words: string) => {
        const at = text.indexOf(words);
        assert.ok(at >= 0, words);
        const m = /\d+/.exec(text.slice(at + words.length))!;
        const offset = at + words.length + m.index;
        return placed.find(p => p.offset === offset)?.to ?? Number(m[0]);
    };
    return { to, placed, sections };
}

// A sample pattern: the parts come from the list before the split, and only the
// underarm and the sleeve's pick-ups are printed in the split round.
const splitYoke = "Back: 98 sts, Front: 98 sts, Sleeves: 62 sts each. Total: 320 sts. DIVIDE Knit across Back sts, place Sleeve sts on holder, CO 14 sts for underarm, knit across Front sts, place next Sleeve sts on holder, CO 14 sts for underarm, work across remaining Back sts —224 sts remain for Body. BODY Work even. SLEEVES Place 62 sts of one Sleeve on needle. Pick up and knit 7 sts in underarm, work across Sleeve sts, then pick up and knit 7 more sts in underarm—76 sts. Decrease.";
const splitYokeSections = () => [
    { name: "RAGLAN", stitch_count: 320 },
    { name: "BODY", stitch_count: 224, repeat_multiple: 4 },
    { name: "SLEEVES", stitch_count: 48, shaping_phases: [{ start_stitch_count: 76 }] },
];
const splitYokeHeadings = ["Back: 98", "BODY Work", "SLEEVES Place"];

test("the body is the yoke less the sleeves plus the underarms, and the sleeve its held stitches plus the pick-ups", () => {
    const { to, sections } = stamp(splitYoke, splitYokeSections(), splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 2 ? 84 : undefined);
    const yoke = to("Total: "), sleeve = to("Sleeves: "), back = to("Back: "), front = to("Front: ");
    const underarm = to("holder, CO ");
    assert.equal(to("next Sleeve sts on holder, CO "), underarm);
    assert.equal(back + front + 2 * sleeve, yoke);
    const body = to("Back sts —");
    assert.equal(body, back + front + 2 * underarm);
    assert.equal(body % 4, 0);
    assert.equal(sections[1]!.new_stitch_count, body);
    // The sleeve starts where its shaping was fitted from, and its held
    // stitches are the list's.
    assert.equal(to("Place "), sleeve);
    assert.equal(to("in underarm—"), 84);
    assert.equal(sleeve + to("Pick up and knit ") + to("then pick up and knit "), 84);
    assert.equal(to("Pick up and knit ") + to("then pick up and knit "), underarm);
    // 7 and 7 as close as they can be.
    assert.ok(Math.abs(to("Pick up and knit ") - to("then pick up and knit ")) <= 1);
});

test("nothing changes at the pattern's own gauge", () => {
    const { placed } = stamp(splitYoke, splitYokeSections(), splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 18, rows: 23 });
    assert.deepEqual(placed, []);
});

test("a split round that doesn't add up is left as printed", () => {
    // 98 + 98 + 14 + 14 isn't 230, and 62 + 7 + 7 isn't 80.
    const text = splitYoke.replace("—224", "—230").replace("—76", "—80");
    const sections = splitYokeSections();
    sections[1]!.stitch_count = 230;
    sections[2]!.shaping_phases![0]!.start_stitch_count = 80;
    const { to } = stamp(text, sections, splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 20, rows: 25 });
    assert.equal(to("holder, CO "), 14);
    assert.equal(to("Pick up and knit "), 7);
    assert.equal(to("Back sts —"), 230);
});

test("with two different cast-ons, which is the underarm can't be told", () => {
    const text = splitYoke.replace("next Sleeve sts on holder, CO 14", "next Sleeve sts on holder, CO 12").replace("—224", "—222");
    const sections = splitYokeSections();
    sections[1]!.stitch_count = 222;
    const { to } = stamp(text, sections, splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 20, rows: 25 });
    assert.equal(to("holder, CO "), 14);
    assert.equal(to("next Sleeve sts on holder, CO "), 12);
});

// A sample pattern: no list, the body's parts knitted across in the round, an
// underarm cast on in two, and a yoke with no shaping of its own.
const noListYoke = "YOKE Work until you have 336 sts. Separate body and sleeves: Place 60 sleeve sts onto stitch holder, CO 10 sts for underarm, place new BOR marker, CO another 10 sts for underarm, knit 108 sts, place next 60 sleeve sts onto stitch holder, CO 20 sts for underarm, knit to end – 256 body sts. BODY Knit. SLEEVES Put 60 sleeve sts from stitch holder on needles. Knit across these stitches, pick up and knit 10 sts from body at underarm, place marker, pick up 10 more sts from underarm. Join – 80 sleeve sts. Knit.";

test("a yoke with no shaping moves with the underarms so the body keeps its rib", () => {
    const sections: any[] = [
        { name: "Yoke", stitch_count: 336 },
        { name: "Body", stitch_count: 256, repeat_multiple: 2 },
        { name: "Sleeves", stitch_count: 40 },
    ];
    // 336 on its own is 371, and 371 - 2 x 66 can't make an even body.
    const { to } = stamp(noListYoke, sections, ["YOKE", "BODY Knit", "SLEEVES"], { sts: 19, rows: 25 }, { sts: 21, rows: 28 });
    const yoke = sections[0].new_stitch_count, held = to("Place "), underarm = to("place next 60 sleeve sts onto stitch holder, CO ");
    const half = to("Place 60 sleeve sts onto stitch holder, CO "), other = to("CO another ");
    assert.equal(half + other, underarm);
    const body = to("knit to end – ");
    assert.equal(body, yoke - 2 * held + 2 * underarm);
    assert.equal(body % 2, 0);
    assert.equal(sections[1].new_stitch_count, body);
    // The front knitted across is half of what's left of the yoke.
    assert.equal(to("for underarm, knit "), (yoke - 2 * held) / 2);
    assert.equal(to("place next "), held);
    assert.equal(to("Put "), held);
    assert.equal(to("pick up and knit ") + to("place marker, pick up "), underarm);
    assert.equal(to("Join – "), held + underarm);
});

test("an underarm cast on in two, a neck cast on with it, and extra stitches in the corners", () => {
    // A sample pattern: 100 + 102 + 144 + 12 is 358, and 358 - 144 + 3 x 11 is 247.
    const text = "Fronts : 50 sts each Back : 102 sts Sleeves : 72 sts each Raglan : 3 sts each, 12 total Total : 358 sts. Joining : knit to m, place next 72 sts on hold, CO 11 sts, knit to m, place next 72 sts on hold, CO 5 sts, PM FOR BOR, CO 6 sts, knit to end, CO 11 sts, pm. Join. 247 body sts. Body : knit. Sleeves : pick up and knit 11 sts, pick up 1 extra st in the corner, knit the 72 held sleeve sts, pick up and knit 1 extra st in the corner. Join.";
    const sections: any[] = [{ name: "Raglan", stitch_count: 342 }, { name: "Body", stitch_count: 245 }, { name: "Sleeves", stitch_count: 78 }];
    const { to } = stamp(text, sections, ["Fronts", "Body :", "Sleeves : pick"], { sts: 20, rows: 27 }, { sts: 22, rows: 30 });
    const underarm = to("on hold, CO ");
    const halves = to("sts, knit to m, place next 72 sts on hold, CO ") + to("PM FOR BOR, CO ");
    assert.equal(halves, underarm);
    assert.equal(to("knit to end, CO "), underarm);
    const sleeve = to("Sleeves : ");
    assert.equal(to("place next "), sleeve);
    assert.equal(to("Join. "), to("Total : ") - 2 * sleeve + 3 * underarm);
    // No count is given for the sleeve: the pick-ups follow the cast-on, and
    // the corners stay one stitch each.
    assert.equal(to("Sleeves : pick up and knit "), underarm);
    assert.equal(to("sts, pick up "), 1);
    assert.equal(to("knit the "), sleeve);
});

test("a sleeve that picks up one more than was cast on still does", () => {
    // A sample cardigan: 3 + 2 from a cast-on of 4.
    const text = "[349 sts: 58 sts for fronts, 59 sts for sleeves, and 115 sts for back] SEPARATE work across left front sts, place the 59 left sleeve sts onto stitch holder, CO 4 sts, k across back sts, place the 59 right sleeve sts onto stitch holder, CO 4 sts, work to end. [239 sts] BODY Work. SLEEVES Place 59 sleeve sts on needles. Pick up and k 3 sts from underarm, PM, pick up and k 2 more sts from the underarm. Join. [64 sts] Work.";
    const sections: any[] = [{ name: "YOKE", stitch_count: 349 }, { name: "BODY", stitch_count: 239, repeat_multiple: 2 }, { name: "SLEEVES", stitch_count: 64 }];
    const { to } = stamp(text, sections, ["[349", "BODY Work", "SLEEVES"], { sts: 16, rows: 21 }, { sts: 18, rows: 23 });
    const underarm = to("onto stitch holder, CO "), sleeve = to("58 sts for fronts, ");
    const picks = to("Pick up and k ") + to("pick up and k ");
    assert.equal(picks, underarm + 1);
    assert.equal(to("Join. ["), sleeve + picks);
    assert.equal(sections[2].new_stitch_count, sleeve + picks);
    assert.equal(to("work to end. ["), to("[") - 2 * sleeve + 2 * underarm);
});

test("a count is shared out the way it was printed", () => {
    assert.deepEqual(shareLike([7, 7], 15), [8, 7]);
    assert.deepEqual(shareLike([5, 6], 12), [5, 7]);
    assert.deepEqual(shareLike([3, 2], 6), [4, 2]);
    assert.deepEqual(shareLike([10], 11), [11]);
    assert.equal(shareLike([1, 1], 1), null);
});

test("held stitches tied to the list are stamped with it, however they're worded", () => {
    const text = splitYoke.replace("Place 62 sts of one Sleeve on needle", "Slip 62 sts from holder to needle");
    const { to } = stamp(text, splitYokeSections(), splitYokeHeadings.map(h => h === "SLEEVES Place" ? "SLEEVES Slip" : h), { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 2 ? 84 : undefined);
    assert.equal(to("Slip "), to("Sleeves: "));
});

test("a neckband on the body's count isn't the body", () => {
    const text = splitYoke + " NECKBAND Pick up 224 sts around neck.";
    const sections: any[] = [...splitYokeSections(), { name: "NECKBAND", stitch_count: 224 }];
    stamp(text, sections, [...splitYokeHeadings, "NECKBAND"], { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 2 ? 84 : undefined);
    assert.notEqual(sections[1]!.new_stitch_count, undefined);
    assert.equal(sections[3]!.new_stitch_count, undefined);
});

test("a sleeve's start already set is kept, even if its shaping wasn't fitted", () => {
    const sections = splitYokeSections();
    // 84 is nearest; 86 can be reached too.
    (sections[2] as any).new_start_count = 86;
    const { to } = stamp(splitYoke, sections, splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 20, rows: 25 });
    assert.equal((sections[2] as any).new_start_count, 86);
    assert.equal(to("in underarm—"), 86);
});

test("pick-ups past the end of the sleeve section aren't the sleeve's", () => {
    const text = splitYoke.replace(/SLEEVES Place.*$/, "SLEEVES Work as for body. THUMB Pick up and knit 14 sts.");
    const { to } = stamp(text, splitYokeSections(), [...splitYokeHeadings.slice(0, 2), "SLEEVES Work", "THUMB"], { sts: 18, rows: 23 }, { sts: 20, rows: 25 });
    assert.equal(to("THUMB Pick up and knit "), 14);
});

test("a sleeve with no shaping keeps the count its decreases were fitted from", () => {
    const text = splitYoke.replace("—76 sts. Decrease.", "—76 sts. SLEEVE DECREASES Decrease.");
    const sections: any[] = [...splitYokeSections().slice(0, 2), { name: "SLEEVES", stitch_count: 76 }, { name: "SLEEVE DECREASES", stitch_count: 48, shaping_phases: [{ start_stitch_count: 76 }] }];
    const { to } = stamp(text, sections, [...splitYokeHeadings, "SLEEVE DECREASES"], { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 3 ? 86 : undefined);
    assert.equal(to("in underarm—"), 86);
    assert.equal(sections[2].new_stitch_count, 86);
});

test("two split rounds don't both stamp the same sleeve", () => {
    const text = splitYoke.replace("BODY Work even.", "BODY Work even." + " Work even.".repeat(50) + " Then place 62 sts on holder, CO 14 sts.");
    const { placed } = stamp(text, splitYokeSections(), splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 2 ? 84 : undefined);
    const offsets = placed.map(p => p.offset);
    assert.equal(new Set(offsets).size, offsets.length);
});

test("a cast-on in the next section isn't part of the round", () => {
    const text = splitYoke.replace("BODY Work even.", "BODY Work even. HEM CO 2 sts for vent.");
    const sections: any[] = [...splitYokeSections().slice(0, 2), { name: "HEM", stitch_count: 226 }, splitYokeSections()[2]];
    const { to } = stamp(text, sections, [...splitYokeHeadings.slice(0, 2), "HEM", "SLEEVES Place"], { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 3 ? 84 : undefined);
    assert.equal(to("HEM CO "), 2);
    assert.equal(to("Back sts —"), to("Back: ") + to("Front: ") + 2 * to("holder, CO "));
});

test("a yoke and the section it's divided in move together", () => {
    const sections: any[] = [
        { name: "Yoke", stitch_count: 336 },
        { name: "Separate", stitch_count: 336 },
        { name: "Body", stitch_count: 256, repeat_multiple: 2 },
        { name: "Sleeves", stitch_count: 40 },
    ];
    const { to } = stamp(noListYoke, sections, ["YOKE", "Separate", "BODY Knit", "SLEEVES"], { sts: 19, rows: 25 }, { sts: 21, rows: 28 });
    assert.notEqual(sections[1].new_stitch_count, undefined);
    assert.equal(sections[0].new_stitch_count, sections[1].new_stitch_count);
    assert.equal(to("knit to end – "), sections[1].new_stitch_count - 2 * to("Place ") + 2 * to("place next 60 sleeve sts onto stitch holder, CO "));
});

test("a hold that doesn't say how many still holds a sleeve", () => {
    const text = splitYoke.replace("place Sleeve sts on holder", "place 62 Sleeve sts on holder");
    const { to } = stamp(text, splitYokeSections(), splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 2 ? 84 : undefined);
    assert.notEqual(to("Back sts —"), 224);
    assert.equal(to("Back sts —"), to("Back: ") + to("Front: ") + 2 * to("holder, CO "));
});

test("a neck cast on in pieces too few to go round is rescaled piece by piece", () => {
    // 320 - 124 + 28 + 2 is 226; at half the stitches the neck's 2 is 1.
    const text = splitYoke.replace("knit across Front sts, place next", "knit across Front sts, CO 1 st, pm, CO 1 st for neck, place next").replace("—224", "—226");
    const sections = splitYokeSections();
    sections[1]!.stitch_count = 226;
    sections[1]!.repeat_multiple = 1;
    const { to } = stamp(text, sections, splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 9, rows: 12 });
    assert.notEqual(to("Back sts —"), 226);
    assert.equal(to("st, pm, CO "), 1);
});

test("the held count is the same where the sleeve takes it back, even if its pick-ups don't add up", () => {
    // 10 + 10 cast on, 14 + 10 picked up: the sleeve is left alone, the body isn't.
    const text = noListYoke.replace("pick up and knit 10 sts", "pick up and knit 14 sts").replace("Join – 80", "Join – 84");
    const sections: any[] = [
        { name: "Yoke", stitch_count: 336 },
        { name: "Body", stitch_count: 256, repeat_multiple: 2 },
        { name: "Sleeves", stitch_count: 40 },
    ];
    const { to } = stamp(text, sections, ["YOKE", "BODY Knit", "SLEEVES"], { sts: 19, rows: 25 }, { sts: 21, rows: 28 });
    assert.notEqual(to("Place "), 60);
    assert.equal(to("Put "), to("Place "));
    assert.equal(to("pick up and knit "), 14);
});

test("past the body's shaping, a count like the body's is where the shaping ends", () => {
    const text = splitYoke.replace("BODY Work even.", "BODY Work even. WAIST Decrease, then increase. HEM Rib.");
    const sections: any[] = [...splitYokeSections().slice(0, 2), { name: "WAIST", stitch_count: 224, shaping_phases: [{ start_stitch_count: 224 }], new_start_count: 248 }, { name: "HEM", stitch_count: 224 }, splitYokeSections()[2]];
    stamp(text, sections, [...splitYokeHeadings.slice(0, 2), "WAIST", "HEM", "SLEEVES Place"], { sts: 18, rows: 23 }, { sts: 20, rows: 25 }, i => i === 4 ? 84 : undefined);
    assert.equal(sections[1].new_stitch_count, 248);
    assert.equal(sections[3].new_stitch_count, undefined);
});

test("a pick-up in the round isn't a piece of the body", () => {
    const text = splitYoke.replace("CO 14 sts for underarm, knit across Front", "CO 14 sts for underarm, pick up and knit 2 sts in gap, knit across Front");
    const { to } = stamp(text, splitYokeSections(), splitYokeHeadings, { sts: 18, rows: 23 }, { sts: 30, rows: 38 });
    assert.equal(to("for underarm, pick up and knit "), 2);
    assert.notEqual(to("Back sts —"), 224);
});

// A sample sweater: the yoke's last increases end where the round knits front and
// back in equal halves.
const tailYoke = "Work Increase Round B every round 2 times. 210 stitches total. Place 41 sleeve stitches on waste yarn, cast on 4 stitches for underarm, knit 64 front stitches, place next 41 sleeve stitches on waste yarn, cast on 4 stitches for underarm, knit remaining 64 back stitches. 136 stitches on needle. BODY Knit.";
const tailYokeSections = (): any[] => [
    { name: "Raglan Increase Round B", stitch_count: 210, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 202, stitches_per_event: 4, event_count: 2, interval_rows: 1 }] },
    { name: "All Sizes", stitch_count: 136, repeat_multiple: 1, shaping_phases: [] },
    { name: "Body", stitch_count: 136, repeat_multiple: 1, shaping_phases: [] },
];
const tailYokeRanges = () => {
    const starts = ["Work Increase", "Place 41", "BODY Knit"].map(h => tailYoke.indexOf(h));
    return new Map(starts.map((start, i) => [i, { start, end: starts[i + 1] ?? tailYoke.length }]));
};
const tailYokeContext = (): MatchContext => ({ patternText: tailYoke, slots: findSizeListSlots(tailYoke), resolved: null, taken: new Set() });

test("a yoke the round knits across in equal halves has to end on a count that halves", () => {
    const multiples = underarmEndMultiples(tailYokeContext(), tailYokeSections(), tailYokeRanges());
    assert.deepEqual([...multiples], [[0, 2]]);
    // Halves of what's left aren't equal parts of the yoke when one sleeve is held.
    const one = tailYoke.replace(/place next 41 sleeve stitches on waste yarn, cast on 4 stitches for underarm, /, "cast on 4 stitches for underarm, ");
    const context: MatchContext = { patternText: one, slots: findSizeListSlots(one), resolved: null, taken: new Set() };
    assert.equal(underarmEndMultiples(context, tailYokeSections(), tailYokeRanges()).size, 0);
});

test("the yoke's shaping is fitted to an even end, its start moved a stitch if nothing else sets it", () => {
    // 202 is 219 at 13 sts, and 4 at a time from 219 is always odd.
    const pattern = { sts: 12, rows: 15 }, knitter = { sts: 13, rows: 17 };
    const plain = alignShapingEnds(tailYokeSections(), pattern, knitter, tailYokeRanges(), tailYokeContext()).sections;
    assert.equal(plain[0]!.new_stitch_count! % 2, 1);
    const sections = alignShapingEnds(tailYokeSections(), pattern, knitter, tailYokeRanges(), tailYokeContext(), underarmEndMultiples(tailYokeContext(), tailYokeSections(), tailYokeRanges())).sections;
    assert.equal(sections[0]!.new_stitch_count! % 2, 0);
    assert.ok(Math.abs(sections[0]!.new_start_count! - 219) <= 2);
    assert.equal(sections[0]!.new_stitch_count! - sections[0]!.new_start_count!, 8);
    // Then the round splits it: front and back the same, the body adding up.
    const { to } = stamp(tailYoke, sections, ["Work Increase", "Place 41", "BODY Knit"], pattern, knitter);
    const front = to("knit "), back = to("knit remaining "), held = to("Place "), underarm = to("cast on ");
    assert.equal(front, back);
    assert.equal(front + back + 2 * held, sections[0]!.new_stitch_count);
    assert.equal(to("back stitches. "), front + back + 2 * underarm);
    assert.notEqual(to("back stitches. "), 136);
});

test("a yoke start moved a stitch comes with a note to make it", () => {
    const pattern = { sts: 12, rows: 15 }, knitter = { sts: 13, rows: 17 };
    const { sections, notes } = alignShapingEnds(tailYokeSections(), pattern, knitter, tailYokeRanges(), tailYokeContext(), underarmEndMultiples(tailYokeContext(), tailYokeSections(), tailYokeRanges()));
    const start = sections[0]!.new_start_count!;
    const note = notes.find(n => n.offset === tailYokeRanges().get(0)!.start);
    assert.ok(note, "no note at the yoke's start");
    assert.equal(note.text, `${start > 219 ? "Increase" : "Decrease"} ${Math.abs(start - 219)} st${Math.abs(start - 219) === 1 ? "" : "s"} before you begin this section, from 219 to ${start} sts.`);
    assert.equal(note.needed, true);
});

test("a yoke start isn't moved off its stitch pattern", () => {
    // At 10 sts, 202 in 3s is 169, which 4 at a time never ends even, and
    // no start 1 or 2 away keeps the 3s.
    const pattern = { sts: 12, rows: 15 }, knitter = { sts: 10, rows: 17 };
    const threes = tailYokeSections();
    threes[0].repeat_multiple = 3;
    const { sections, notes } = alignShapingEnds(threes, pattern, knitter, tailYokeRanges(), tailYokeContext(), underarmEndMultiples(tailYokeContext(), threes, tailYokeRanges()));
    assert.equal(sections[0]!.new_start_count, undefined);
    assert.ok(!notes.some(n => /before you begin this section/.test(n.text)));
});

test("a yoke start isn't moved where an earlier section has that count", () => {
    const text = "Work Round A until there are 202 stitches. " + tailYoke;
    const headings = ["Work Round A", "Work Increase", "Place 41", "BODY Knit"];
    const starts = headings.map(h => text.indexOf(h));
    const ranges = new Map(starts.map((start, i) => [i, { start, end: starts[i + 1] ?? text.length }]));
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null, taken: new Set() };
    const withA = [{ name: "Round A", stitch_count: 202, repeat_multiple: 1, shaping_phases: [] }, ...tailYokeSections()];
    const multiples = underarmEndMultiples(context, withA, ranges);
    assert.deepEqual([...multiples], [[1, 2]]);
    const { sections, notes } = alignShapingEnds(withA, { sts: 12, rows: 15 }, { sts: 13, rows: 17 }, ranges, context, multiples);
    assert.equal(sections[1]!.new_start_count, undefined);
    assert.ok(!notes.some(n => /before you begin this section/.test(n.text)));
});

test("a round the underarms can't work out sets no end multiple", () => {
    const multiplesOf = (text: string, taken: number[] = []) => {
        const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null, taken: new Set(taken) };
        const starts = ["Work Increase", "Place 41", "BODY Knit"].map(h => text.indexOf(h));
        return underarmEndMultiples(context, tailYokeSections(), new Map(starts.map((start, i) => [i, { start, end: starts[i + 1] ?? text.length }]))).size;
    };
    assert.equal(multiplesOf(tailYoke), 1);
    // Its numbers already stamped by something else.
    assert.equal(multiplesOf(tailYoke, [tailYoke.indexOf("41 sleeve")]), 0);
    // No one underarm cast-on.
    assert.equal(multiplesOf(tailYoke.replace("cast on 4 stitches for underarm, knit remaining", "cast on 5 stitches for underarm, knit remaining")), 0);
    // No body total printed.
    assert.equal(multiplesOf(tailYoke.replace("136 stitches on needle.", "Join to work in the round.")), 0);
});

test("a yoke start with nowhere for its note isn't moved", () => {
    const pattern = { sts: 12, rows: 15 }, knitter = { sts: 13, rows: 17 };
    const ranges = tailYokeRanges();
    const multiples = underarmEndMultiples(tailYokeContext(), tailYokeSections(), ranges);
    // The yoke's heading wasn't found.
    ranges.set(0, { start: -1, end: ranges.get(0)!.end });
    const { sections, notes } = alignShapingEnds(tailYokeSections(), pattern, knitter, ranges, tailYokeContext(), multiples);
    assert.equal(sections[0]!.new_start_count, undefined);
    assert.ok(!notes.some(n => /before you begin this section/.test(n.text)));
});

test("an underarm in a list for only some sizes moves with that list's parts", () => {
    // A sample pattern's split, printed for sizes 5 to 9 only: the knitter's size 5 is
    // each list's first place.
    const text = "Sizes: 1 (2, 3, 4, 5) (6, 7, 8, 9). Sizes 5 (6, 7, 8, 9) only Back: 98 (102, 108, 114, 120) sts, Front: 98 (102, 108, 114, 120) sts, Sleeves: 62 (64, 68, 72, 76) sts each. Total: 320 (332, 352, 372, 392) sts. DIVIDE Knit across Back sts, place Sleeve sts on holder, CO 14 (14, 16, 16, 18) sts for underarm, knit across Front sts, place next Sleeve sts on holder, CO 14 (14, 16, 16, 18) sts for underarm, work across remaining Back sts —224 (232, 248, 260, 276) sts remain for Body. BODY Work even.";
    const base = { patternText: text, slots: findSizeListSlots(text), resolved: resolveSizePosition(text, "5"), taken: new Set<number>() };
    const context: MatchContext = { ...base, partHeadings: findPartHeadings(text, base.resolved!) };
    const sections: any[] = [{ name: "RAGLAN", stitch_count: 320 }, { name: "BODY", stitch_count: 224, repeat_multiple: 4 }];
    const starts = ["Back: 98", "BODY Work"].map(h => text.indexOf(h));
    const ranges = new Map<number, Range>(starts.map((start, i) => [i, { start, end: starts[i + 1] ?? text.length }]));
    const pattern = { sts: 18, rows: 23 }, knitter = { sts: 20, rows: 25 };
    const runs = settlePartTotals(context, sections, ranges, pattern, knitter);
    const underarms = alignUnderarms(context, sections, ranges, pattern, knitter, runs, () => undefined);
    claimRanges(context, underarms.taken);
    const parts = rescalePartCounts(context, sections, ranges, pattern, knitter, runs);
    const placed = [...parts.placed, ...underarms.placed.filter(u => !parts.placed.some(p => p.offset === u.offset))];
    const to = (words: string) => {
        const at = text.indexOf(words) + words.length;
        return placed.find(p => p.offset === at)?.to ?? Number(/^\d+/.exec(text.slice(at))![0]);
    };
    const back = to("Back: "), front = to("Front: "), sleeve = to("Sleeves: "), underarm = to("holder, CO ");
    assert.equal(back + front + 2 * sleeve, to("Total: "));
    assert.notEqual(underarm, 14);
    assert.equal(to("work across remaining Back sts —"), back + front + 2 * underarm);
});
