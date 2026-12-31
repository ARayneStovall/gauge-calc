// Shaping worked out so it adds up: it lands on its end count, keeps "every
// other row", and spreads longer spacings over the right length. Run with
// `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitShaping, ordinal, type ShapingPhaseIn } from "../rules/rescale.js";
import { alignShapingEnds, buildShapingTargets, completeCutShortSections, endShapedSections, fitSectionShaping, spacingNote as mixNoteFor } from "./shaping.js";
import { findItemStamps, stampedText } from "./itemStamps.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { buildMatchContext } from "./parse.js";

const phase = (over: Partial<ShapingPhaseIn>): ShapingPhaseIn => ({
    newStart: 72, rawStart: 54, rawEnd: 38, idealEnd: 50.7, multiple: 1, stitchesPerEvent: 2,
    rawInterval: 7, idealRows: 75, roomRows: 75, rowsPer10Cm: 31.5, ...over,
});

test("the shaping lands on its end count, the reachable one nearest the right size", () => {
    // A panel yoke's long sleeve at 24 sts: 72 can't reach 51 two at a time.
    const fitted = fitShaping(phase({}))!;
    assert.equal(fitted.newEnd, 50);
    assert.equal(fitted.eventCount, 11);
    // An exact tie goes to the larger count.
    assert.equal(fitShaping(phase({ idealEnd: 51 }))!.newEnd, 52);
});

test("the end keeps the stitch pattern's leftover", () => {
    // Rib in 4s ending on 4n + 2: 98, not 96 or 100.
    const fitted = fitShaping(phase({ newStart: 120, rawStart: 110, rawEnd: 90, idealEnd: 97, multiple: 4, stitchesPerEvent: 2 }))!;
    assert.equal(fitted.newEnd % 4, 2);
    assert.equal(fitted.newEnd, 98);
});

test("an end another part already settled is reached exactly, or nothing changes", () => {
    assert.equal(fitShaping(phase({ fixedEnd: 50 }))!.newEnd, 50);
    // 72 can't reach 51 two at a time.
    assert.equal(fitShaping(phase({ fixedEnd: 51 })), null);
});

test("increases count up from the start", () => {
    // A setup raglan at 20 sts: 93 up to about 275, eight at a time.
    const fitted = fitShaping(phase({ newStart: 93, rawStart: 70, rawEnd: 206, idealEnd: 274.7, stitchesPerEvent: 8, rawInterval: 2 }))!;
    assert.equal(fitted.newEnd, 277);
    assert.equal(fitted.eventCount, 23);
});

test("every row and every other row stay as printed", () => {
    for (const rawInterval of [1, 2]) {
        const fitted = fitShaping(phase({ rawInterval, idealRows: 40, roomRows: 40 }))!;
        assert.equal(fitted.intervalRows, rawInterval);
        assert.equal(fitted.mix, undefined);
    }
});

test("a longer spacing comes as close to the length as fits in the room", () => {
    // 11 decreases in 75 rows: every 7th is 77, past the room; every 6th is 66.
    // 66 is 9 rows (2.9 cm) short, so two spacings make 75 exactly.
    const fitted = fitShaping(phase({}))!;
    assert.equal(fitted.eventCount, 11);
    assert.deepEqual(fitted.mix, { longer: { interval: 7, times: 9 }, shorter: { interval: 6, times: 2 } });
    assert.equal(fitted.intervalRows, 7);
    // With plain rows after the shaping, every 7th fits.
    const roomy = fitShaping(phase({ roomRows: 90 }))!;
    assert.equal(roomy.intervalRows, 7);
    assert.equal(roomy.mix, undefined);
});

test("a spacing within 2.5 cm of the length needs no second one", () => {
    // 11 decreases in 68 rows: every 6th is 66, 2 rows (0.6 cm) short.
    const fitted = fitShaping(phase({ idealRows: 68, roomRows: 68 }))!;
    assert.equal(fitted.intervalRows, 6);
    assert.equal(fitted.mix, undefined);
});

test("two spacings always add up to the length and the number of decreases", () => {
    for (let idealRows = 20; idealRows <= 200; idealRows += 7) {
        const fitted = fitShaping(phase({ idealRows, roomRows: idealRows, rowsPer10Cm: 60 }))!;
        if (!fitted.mix) continue;
        const { longer, shorter } = fitted.mix;
        assert.equal(longer.times + shorter.times, fitted.eventCount);
        assert.equal(longer.interval * longer.times + shorter.interval * shorter.times, idealRows);
        assert.equal(longer.interval, shorter.interval + 1);
    }
});

test("ordinals", () => {
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal),
        ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th"]);
});

// A sleeve: 54 sts, decreased 2 at a time every 7th row 8 times, to 38.
const sleeve = () => ({ name: "Sleeve", stitch_count: 38, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 54, stitches_per_event: 2, event_count: 8, interval_rows: 7 }] });

test("the stamped count and spacing are the ones that add up", () => {
    // A panel yoke's gauge is 18 x 24; the knitter's 24 x 32.
    const targets = buildShapingTargets(sleeve(), 0, 18, 24, 24, 32);
    const [fitted] = fitSectionShaping(sleeve(), 18, 24, 24, 32);
    assert.equal(targets.find(t => t.type === "shaping_event_count")!.precomputedRescaled, fitted!.eventCount);
    assert.equal(72 - 2 * fitted!.eventCount, fitted!.newEnd);
});

test("the section's end and the parts worked on it get the count the shaping reaches", () => {
    const text = "Decrease 1 st at each end of every 7th row 8 times. 38 sts.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const sections = [sleeve(), { name: "Cuff", stitch_count: 38, repeat_multiple: 1, row_count: 0, shaping_phases: [] }];
    const { sections: aligned, notes } = alignShapingEnds(sections, { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[0, { start: 0, end: text.length }]]), context);
    const [fitted] = fitSectionShaping(sleeve(), 18, 24, 24, 32);
    assert.equal(aligned[0]!.new_stitch_count, fitted!.newEnd);
    assert.equal(aligned[1]!.new_stitch_count, fitted!.newEnd);
    // 72 to 50 is 11 decreases. 56 rows scale to 74.7: every 7th row (77)
    // passes it, every 6th (66) is 2.8 cm short, so the two make 74.
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.text, "Decrease every 7th row 8 times and every 6th row 3 times, mixed evenly");
    assert.equal(notes[0]!.offset, text.indexOf("7th"));
});

test("a section whose start another part settled shapes from there", () => {
    const text = "every 7th row 8 times";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const sections = [{ name: "Upper arm", stitch_count: 54, repeat_multiple: 1, row_count: 0, shaping_phases: [], new_stitch_count: 70 }, sleeve()];
    const { sections: aligned } = alignShapingEnds(sections, { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[1, { start: 0, end: text.length }]]), context);
    assert.equal(aligned[1]!.new_start_count, 70);
    assert.equal((70 - aligned[1]!.new_stitch_count!) % 2, 0);
});

test("a shaping's start is stamped when it agrees with the count before it, and so is the count between phases", () => {
    const text = "every 7th row 4 times, then every 5th row 4 times";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const ranges = new Map([[1, { start: 0, end: text.length }]]);
    const twoPhases = () => ({ ...sleeve(), shaping_phases: [{ start_stitch_count: 54, stitches_per_event: 2, event_count: 4, interval_rows: 7 }, { start_stitch_count: 46, stitches_per_event: 2, event_count: 4, interval_rows: 5 }] });
    const counts = (targets: ReturnType<typeof buildShapingTargets>) => targets.filter(t => t.type === "stitches").map(t => [t.numStsPtrn, t.precomputedRescaled]);
    const upperArm = { name: "Upper arm", stitch_count: 54, repeat_multiple: 1, row_count: 0, shaping_phases: [], new_stitch_count: 70 };
    const [, settled] = alignShapingEnds([upperArm, twoPhases()], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, ranges, context).sections;
    const [first] = fitSectionShaping(settled!, 18, 24, 24, 32);
    assert.deepEqual(counts(buildShapingTargets(settled!, 1, 18, 24, 24, 32)), [[54, 70], [46, first!.newEnd]]);
    // A start rescaled on its own, like a gusset's picked-up stitches, may be
    // made of parts that don't add up to it, so only the count between phases.
    const [, alone] = alignShapingEnds([{ name: "Heel", stitch_count: 20, repeat_multiple: 1, row_count: 0, shaping_phases: [] }, twoPhases()], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, ranges, context).sections;
    assert.deepEqual(counts(buildShapingTargets(alone!, 1, 18, 24, 24, 32)).map(([from]) => from), [46]);
});

// A panel yoke's long sleeve, as printed for sizes 0-6 and on: a decrease round, then
// plain rounds, 8 times. The knitter's size is the first.
const PANEL = "Decrease round: k1, ssk, work in pattern to 3 sts before BOR marker, k2tog, k1 [2 sts dec] Work 6 (6, 6) rounds in pattern. Work these 7 rounds 8 (8, 8) times in all.";
const panelContext = (text = PANEL): MatchContext => ({ patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 3 } as any });

test("plain rounds between decrease rounds are stamped as one less than the spacing, and the rounds they repeat with", () => {
    // More rows to the inch: 56 rows become 65.3, so every 8th round (64).
    const ranges = new Map([[0, { start: 0, end: PANEL.length }]]);
    const [section] = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, ranges, panelContext()).sections;
    const targets = buildShapingTargets(section!, 0, 18, 18, 24, 28);
    const plain = targets.find(t => t.type === "shaping_plain_rows")!;
    assert.equal(plain.numStsPtrn, 6);
    assert.equal(plain.precomputedRescaled, 7);
    const stamps = findItemStamps(targets, PANEL, 0, ranges, panelContext());
    // "Work 7 rounds in pattern. Work these 8 rounds 8 times."
    const rows = stamps.filter(s => s.target.type !== "shaping_event_count").sort((a, b) => a.index - b.index);
    assert.deepEqual(rows.map(s => [PANEL.slice(s.index - 5, s.index + 1), s.rescaled]), [["Work 6", 7], ["hese 7", 8]]);
});

test("plain rounds are stamped only where the shaping was found, not in the rib after it", () => {
    const text = "Dec round: k1, ssk, k to 3 sts before end, k2tog, k1. Work 6 rounds in pattern. Rep these 7 rounds 8 times. Change to smaller needles. Work 6 rounds in rib.";
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const [section] = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, ranges, context).sections;
    const stamps = findItemStamps(buildShapingTargets(section!, 0, 18, 18, 24, 28), text, 0, ranges, context);
    const plainAt = stamps.filter(s => s.target.type === "shaping_plain_rows").map(s => s.index);
    assert.deepEqual(plainAt, [text.indexOf("6 rounds in pattern")]);
});

test("the shaping lands on the count a cuff after it already settled", () => {
    const text = "Dec every 7th row 8 times. 38 sts.";
    const ranges = new Map([[0, { start: 0, end: text.length }]]);
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const cuff = (count: number) => ({ name: "Cuff", stitch_count: 38, repeat_multiple: 1, row_count: 0, shaping_phases: [], new_stitch_count: count });
    // On its own the sleeve would end on 50.
    const [aligned] = alignShapingEnds([sleeve(), cuff(52)], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, ranges, context).sections;
    assert.equal(aligned!.new_stitch_count, 52);
    assert.equal(fitSectionShaping(aligned!, 18, 24, 24, 32).at(-1)!.newEnd, 52);
    // A count the sleeve can't reach two at a time is left, and the sleeve finds its own.
    const [own] = alignShapingEnds([sleeve(), cuff(51)], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, ranges, context).sections;
    assert.equal(own!.new_stitch_count, 50);
});

test("two phases with the same spacing each get their own note", () => {
    const text = "Dec every 7th row 8 times, then every 7th row 8 times. 38 sts.";
    const section = { ...sleeve(), shaping_phases: [
        { start_stitch_count: 70, stitches_per_event: 2, event_count: 8, interval_rows: 7 },
        { start_stitch_count: 54, stitches_per_event: 2, event_count: 8, interval_rows: 7 },
    ] };
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    // Fewer rows to the inch: each phase needs a 6th and a 5th.
    const { notes } = alignShapingEnds([section], { sts: 18, rows: 24 }, { sts: 18, rows: 20 }, new Map([[0, { start: 0, end: text.length }]]), context);
    assert.equal(notes.length, 2);
    assert.notEqual(notes[0]!.offset, notes[1]!.offset);
    assert.equal(notes[1]!.offset, text.lastIndexOf("7th"));
});

const mixed = (over: object) => ({ newEnd: 34, eventCount: 2, intervalRows: 7, statedCount: 2, unstated: 0, printedCount: 2, printedInterval: 7, decreasing: true, newStart: 36,
    mix: { longer: { interval: 7, times: 1 }, shorter: { interval: 6, times: 1 } }, ...over });

test("a note doesn't say 0 times or 1 times", () => {
    // Two decreases, one a 7th and one a 6th; the first already worked.
    assert.equal(mixNoteFor(mixed({ statedCount: 1, unstated: 1 }), "row", false), "After the first decrease, decrease every 6th row 1 time");
    assert.equal(mixNoteFor(mixed({}), "row", false), "Decrease every 7th row 1 time and every 6th row 1 time, mixed evenly");
});

test("a note adds up to the stamped count when the page counts one more", () => {
    // "9 times" for 8 decreases: stamped as one more than the fit, and so is the note.
    const text = mixNoteFor(mixed({ eventCount: 11, statedCount: 12, unstated: -1, mix: { longer: { interval: 7, times: 8 }, shorter: { interval: 6, times: 3 } } }), "row", false);
    assert.equal(text, "Decrease every 7th row 9 times and every 6th row 3 times, mixed evenly");
});

test("with neither wording found, the note goes by the count", () => {
    const text = "Decrease 1 st at each end of the needle on the 7th row from here, and so on, 8 times in all. 38 sts.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const { notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[0, { start: 0, end: text.length }]]), context);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.offset, text.indexOf("8 times"));
    assert.equal(notes[0]!.text, "Decrease every 7th row 8 times and every 6th row 3 times, mixed evenly");
});

test("only plain rounds after a decrease or increase round, worked or knit", () => {
    const plain = { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: 6, repeatMultiple: 1, sectionName: "Sleeve", sectionIndex: 0, type: "shaping_plain_rows", precomputedRescaled: 5 };
    for (const text of ["Work 6 rounds of rib.", "Decrease round done. Work 6 sts.", "Decrease round done. Cast on 6 rounds."]) {
        assert.equal(findItemStamps([plain], text, 0, new Map([[0, { start: 0, end: text.length }]]), panelContext(text)).length, 0, text);
    }
    for (const text of ["Increase round done. Knit 6 rounds.", "Dec rnd done. Work 6 plain rows."]) {
        assert.equal(findItemStamps([plain], text, 0, new Map([[0, { start: 0, end: text.length }]]), panelContext(text)).length, 1, text);
    }
});

test("a mix of spacings written as plain rounds gets a note in the same words", () => {
    const { notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[0, { start: 0, end: PANEL.length }]]), panelContext());
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.text, "Between decreases, work 6 rounds 8 times and 5 rounds 3 times, mixed evenly");
    assert.equal(notes[0]!.offset, PANEL.indexOf("6 (6, 6)"));
});

test("a toe's rates that speed up keep their spacing", () => {
    // Sock A: one decrease then 3 even rounds, twice with 2, then every other round.
    const toe = { name: "Shape Toe", stitch_count: 8, repeat_multiple: 1, row_count: 0, shaping_phases: [
        { start_stitch_count: 64, stitches_per_event: 4, event_count: 1, interval_rows: 4 },
        { start_stitch_count: 60, stitches_per_event: 4, event_count: 2, interval_rows: 3 },
        { start_stitch_count: 52, stitches_per_event: 4, event_count: 3, interval_rows: 2 },
        { start_stitch_count: 40, stitches_per_event: 4, event_count: 8, interval_rows: 2 },
    ] };
    for (const [sts, rows] of [[20, 28], [36, 60]] as const) {
        const fitted = fitSectionShaping(toe, 32, sts, 44, rows);
        assert.deepEqual(fitted.map(f => f?.intervalRows), [4, 3, 2, 2]);
        assert.ok(!buildShapingTargets(toe, 0, 32, sts, 44, rows).some(t => t.type === "shaping_interval" || t.type === "shaping_plain_rows"));
    }
});

test("a note leaves out the decrease the page has already worked, like the stamped count", () => {
    // "Dec row. Then dec every 7th row 7 more times": 8 decreases, 7 printed.
    const text = "Dec 1 st at each end. Then dec every 7th row 7 more times. 38 sts.";
    const section = { ...sleeve(), shaping_phases: [{ start_stitch_count: 54, stitches_per_event: 2, event_count: 7, interval_rows: 7 }] };
    const { notes } = alignShapingEnds([section], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[0, { start: 0, end: text.length }]]), panelContext(text));
    const [fitted] = fitSectionShaping(section, 18, 24, 24, 32);
    assert.equal(fitted!.statedCount, 10);
    assert.equal(notes[0]!.text, "After the first decrease, decrease every 7th row 7 times and every 6th row 3 times, mixed evenly");
});

test("a toe's end is left to the toe, and so are the parts after it", () => {
    const text = "Dec every 3rd round 8 times. Graft the remaining 20 sts.";
    const toe = { name: "Toe", stitch_count: 20, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 52, stitches_per_event: 4, event_count: 8, interval_rows: 3 }] };
    const finish = { name: "Finishing", stitch_count: 20, repeat_multiple: 1, row_count: 0, shaping_phases: [] };
    const foot = { name: "Foot", stitch_count: 52, repeat_multiple: 4, row_count: 0, shaping_phases: [] };
    const { sections } = alignShapingEnds([foot, toe, finish], { sts: 32, rows: 44 }, { sts: 24, rows: 32 }, new Map([[1, { start: 0, end: text.length }]]), panelContext(text));
    assert.equal(sections[1]!.new_stitch_count, undefined);
    assert.equal(sections[2]!.new_stitch_count, undefined);
});

// Sock D's toe-up toe: "CO 20 sts ... Repeat Rounds 1 & 2, 7 more times,
// until you have 52 sts". Parses count the rounds either as printed (7) or
// in total (8).
const toeUpText = "Make 10 wraps to CO 20 sts. Round 1: inc 4 sts. Round 2: knit. Repeat Rounds 1 & 2, 7 more times, until you have 52 sts total on your needles.";
const toeUp = (eventCount: number) => ({ name: "Toe", stitch_count: 52, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 20, stitches_per_event: 4, event_count: eventCount, interval_rows: 2 }] });

for (const eventCount of [7, 8]) {
    test(`a toe-up toe keeps its cast-on, and its times and end agree (event_count ${eventCount})`, () => {
        const range = new Map([[0, { start: 0, end: toeUpText.length }]]);
        const { sections } = alignShapingEnds([toeUp(eventCount)], { sts: 30, rows: 40 }, { sts: 20, rows: 28 }, range, panelContext(toeUpText));
        const end = sections[0]!.new_stitch_count!;
        const times = buildShapingTargets(sections[0]!, 0, 30, 20, 40, 28).find(t => t.type === "shaping_event_count")!;
        assert.equal(times.numStsPtrn, 7);
        // The round written out, then the more times, from the cast-on as printed.
        assert.equal(20 + 4 * (times.precomputedRescaled! + 1), end);
        assert.ok(Math.abs(end - 52 * 20 / 30) <= 2, `end ${end}`);
        const stamps = findItemStamps([times], toeUpText, 0, range, panelContext(toeUpText));
        assert.equal(stamps.length, 1);
        assert.equal(toeUpText.slice(stamps[0]!.index, stamps[0]!.index + 6), "7 more");
        assert.equal(stamps[0]!.rescaled, times.precomputedRescaled);
    });
}

test("a further N times is taken for N more times", () => {
    const text = "Make 10 wraps to CO 20 sts. Round 1: inc 4 sts. Round 2: knit. Repeat Rounds 1 & 2 a further 7 times, until you have 52 sts.";
    const range = new Map([[0, { start: 0, end: text.length }]]);
    const { sections } = alignShapingEnds([toeUp(8)], { sts: 30, rows: 40 }, { sts: 20, rows: 28 }, range, panelContext(text));
    const times = buildShapingTargets(sections[0]!, 0, 30, 20, 40, 28).find(t => t.type === "shaping_event_count")!;
    assert.equal(times.numStsPtrn, 7);
    assert.equal(20 + 4 * (times.precomputedRescaled! + 1), sections[0]!.new_stitch_count);
    const stamps = findItemStamps([times], text, 0, range, panelContext(text));
    assert.equal(stamps.length, 1);
    assert.equal(text.slice(stamps[0]!.index, stamps[0]!.index + 7), "7 times");
});

test("a further N times is found in a later size's slot of a size list", () => {
    const text = "Make 10 wraps to CO 20 sts. Round 1: inc 4 sts. Round 2: knit. Repeat Rounds 1 & 2 a further 6 (7, 8) times, until you have 52 sts.";
    const range = new Map([[0, { start: 0, end: text.length }]]);
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 2, totalSizes: 3 } as any };
    const { sections } = alignShapingEnds([toeUp(8)], { sts: 30, rows: 40 }, { sts: 20, rows: 28 }, range, context);
    const times = buildShapingTargets(sections[0]!, 0, 30, 20, 40, 28).find(t => t.type === "shaping_event_count")!;
    assert.equal(times.numStsPtrn, 7);
    assert.equal(findItemStamps([times], text, 0, range, context).length, 1);
});

// toe.ts can't take a toe from an odd round (52 at 24 sts from 32 is 39), so
// the shaping fit lands it where its decreases reach instead.
test("a top-down toe the toe module can't work out is fitted like other shaping", () => {
    const text = "Dec every 3rd round 8 times. Graft the remaining 20 sts.";
    const foot = { name: "Foot", stitch_count: 52, repeat_multiple: 1, row_count: 0, shaping_phases: [] };
    const toe = { name: "Toe", stitch_count: 20, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 52, stitches_per_event: 4, event_count: 8, interval_rows: 3 }] };
    const { sections } = alignShapingEnds([foot, toe], { sts: 32, rows: 44 }, { sts: 24, rows: 32 }, new Map([[1, { start: 0, end: text.length }]]), panelContext(text));
    const end = sections[1]!.new_stitch_count!;
    assert.notEqual(end, undefined);
    assert.equal((39 - end) % 4, 0, `end ${end}`);
    assert.ok(Math.abs(end - 15) <= 2, `end ${end}`);
});

test("a total of N times isn't taken for N more times", () => {
    const text = "Make 10 wraps to CO 20 sts. Repeat Rounds 1 & 2 a total of 7 times, until you have 52 sts.";
    const { sections } = alignShapingEnds([toeUp(8)], { sts: 30, rows: 40 }, { sts: 20, rows: 28 }, new Map([[0, { start: 0, end: text.length }]]), panelContext(text));
    assert.equal(sections[0]!.shaping_offsets![0]!.more, undefined);
});

test("inches and including aren't a decrease or increase", () => {
    const plain = { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: 6, repeatMultiple: 1, sectionName: "Sleeve", sectionIndex: 0, type: "shaping_plain_rows", precomputedRescaled: 5 };
    for (const text of ["Work until piece measures 12 inches. Work 6 rows of rib.", "Including the edge, work 6 rows."]) {
        assert.equal(findItemStamps([plain], text, 0, new Map([[0, { start: 0, end: text.length }]]), panelContext(text)).length, 0, text);
    }
});

test("where the page says every Nth, other plain rows are left alone", () => {
    const text = "Dec every 7th row 8 times. Work 6 rows of rib.";
    const [section] = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, new Map([[0, { start: 0, end: text.length }]]), panelContext(text)).sections;
    const types = buildShapingTargets(section!, 0, 18, 18, 24, 28).map(t => t.type);
    assert.ok(types.includes("shaping_interval"));
    assert.ok(!types.includes("shaping_plain_rows"));
});

test("a sleeve with two spacings that don't speed up to every other row rescales both", () => {
    const twoRates = { name: "Sleeve", stitch_count: 38, repeat_multiple: 1, row_count: 0, shaping_phases: [
        { start_stitch_count: 54, stitches_per_event: 2, event_count: 5, interval_rows: 6 },
        { start_stitch_count: 44, stitches_per_event: 2, event_count: 3, interval_rows: 8 },
    ] };
    // Half again as many rows to the inch.
    const fitted = fitSectionShaping(twoRates, 18, 18, 24, 36);
    assert.ok(fitted[0]!.intervalRows > 6 && fitted[1]!.intervalRows > 8, JSON.stringify(fitted));
});

test("a section whose end was settled before still gets its note", () => {
    const text = "Decrease 1 st at each end of every 7th row 8 times. 38 sts.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const { notes } = alignShapingEnds([{ ...sleeve(), new_stitch_count: 50 }], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[0, { start: 0, end: text.length }]]), context);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.text, "Decrease every 7th row 8 times and every 6th row 3 times, mixed evenly");
});

test("the shaping ends on a count that suits the cuff's rib after it", () => {
    const text = "Dec every 7th row 8 times. 38 sts.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const rib = { name: "Cuff", stitch_count: 38, repeat_multiple: 4, row_count: 0, shaping_phases: [] };
    // On its own the sleeve would end on 60, which a k2, p2 rib on 4n + 2 can't take.
    assert.equal(fitSectionShaping(sleeve(), 18, 28, 24, 32)[0]!.newEnd, 60);
    const [aligned, cuff] = alignShapingEnds([sleeve(), rib], { sts: 18, rows: 24 }, { sts: 28, rows: 32 }, new Map([[0, { start: 0, end: text.length }]]), context).sections;
    assert.equal(aligned!.new_stitch_count, 58);
    assert.equal(cuff!.new_stitch_count, 58);
});

test("plain rounds that drop to every round get a note, not 'these 1 rounds'", () => {
    const ranges = new Map([[0, { start: 0, end: PANEL.length }]]);
    const { sections: [section], notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 29, rows: 6 }, ranges, panelContext());
    const types = buildShapingTargets(section!, 0, 18, 29, 24, 6).map(t => t.type);
    assert.ok(!types.includes("shaping_plain_rows") && !types.includes("shaping_repeat_rows"));
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.text, "Decrease every round 13 times");
});

test("the plain rounds between decreases are found, not a setup 'Knit 6 rounds' before them", () => {
    const text = "Decrease round: k1, ssk, k to 3 sts before end, k2tog, k1. Knit 6 rounds even before starting shaping. Work Decrease round. Knit 6 rounds. Rep these 7 rounds 7 more times.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null as any };
    const [section] = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, new Map([[0, { start: 0, end: text.length }]]), context).sections;
    assert.equal(section!.shaping_offsets![0]!.plain, text.indexOf("6 rounds."));
});

test("a round label isn't plain rounds", () => {
    const plain = { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: 6, repeatMultiple: 1, sectionName: "Sleeve", sectionIndex: 0, type: "shaping_plain_rows", precomputedRescaled: 5 };
    for (const text of ["Decrease round done. Work 6 Rounds: k all sts.", "Decrease round done. Work 6 rounds 1-6 of chart."]) {
        assert.equal(findItemStamps([plain], text, 0, new Map([[0, { start: 0, end: text.length }]]), panelContext(text)).length, 0, text);
    }
});

const plainContext = (text: string): MatchContext => ({ patternText: text, slots: findSizeListSlots(text), resolved: null as any });
const whole = (text: string) => new Map([[0, { start: 0, end: text.length }]]);

test("a shaping note with no room doesn't send the pattern back through the yoke", () => {
    const text = "Decrease 1 st at each end of every 7th row 8 times. 38 sts.";
    const { notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, whole(text), plainContext(text));
    assert.equal(notes[0]!.needed, true);
    assert.equal(notes[0]!.noRetry, true);
});

test("'every 7th' that drops to every round gets a note, not 'every 1th'", () => {
    const text = "Dec 1 st at each end of every 7th round 8 times. 38 sts.";
    const { sections: [section], notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 29, rows: 6 }, whole(text), plainContext(text));
    assert.ok(!buildShapingTargets(section!, 0, 18, 29, 24, 6).some(t => t.type === "shaping_interval"));
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.text, "Decrease every round 13 times");
    assert.equal(notes[0]!.offset, text.indexOf("7th"));
});

test("plain rounds with no 'these N rounds' after them aren't stamped; a note gives the spacing", () => {
    const text = "Crown Decreases: Knit 6 rounds even. Dec rnd: *k6, k2tog*; knit 6 rounds. Work these steps 8 times in all.";
    const { sections: [section], notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, whole(text), plainContext(text));
    const types = buildShapingTargets(section!, 0, 18, 18, 24, 28).map(t => t.type);
    assert.ok(!types.includes("shaping_plain_rows") && !types.includes("shaping_interval"));
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.offset, text.indexOf("8 times"));
    assert.equal(notes[0]!.text, "Between decreases, work 7 rounds 8 times");
});

test("a later part that shapes to the same count keeps its own end", () => {
    const text = "Dec every 7th row 8 times. 38 sts.";
    const front = { name: "Front", stitch_count: 38, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 50, stitches_per_event: 3, event_count: 4, interval_rows: 4 }] };
    const [, after] = alignShapingEnds([sleeve(), front], { sts: 18, rows: 24 }, { sts: 24, rows: 32 }, new Map([[0, { start: 0, end: text.length }]]), plainContext(text)).sections;
    assert.notEqual(fitSectionShaping(after!, 18, 24, 24, 32)[0], null);
});

test("a note with every decrease already worked is left out", () => {
    assert.equal(mixNoteFor(mixed({ eventCount: 1, statedCount: 0, unstated: 1, intervalRows: 1, mix: undefined }), "round", false), "");
});

test("plain rounds that drop to one get a note, not 'Work 1 rounds'", () => {
    const ranges = whole(PANEL);
    const { sections: [section], notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 7 }, ranges, panelContext());
    assert.ok(!buildShapingTargets(section!, 0, 18, 18, 24, 7).some(t => t.type === "shaping_plain_rows" || t.type === "shaping_repeat_rows"));
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.text, "Between decreases, work 1 round 8 times");
});

test("an ordinal is stamped with its new ending", () => {
    assert.deepEqual(stampedText("every 4th row", 6, "4", 3), { text: "3rd", length: 3 });
    assert.deepEqual(stampedText("every 3rd row", 6, "3", 4), { text: "4th", length: 3 });
    assert.deepEqual(stampedText("every 10th row", 6, "10", 12), { text: "12th", length: 4 });
    assert.deepEqual(stampedText("every 4 rows", 6, "4", 3), { text: "3", length: 1 });
    // "4 sts" isn't an ordinal.
    assert.deepEqual(stampedText("k4 sts", 1, "4", 3), { text: "3", length: 1 });
});

test("a stitch count written '80st' isn't an ordinal", () => {
    assert.deepEqual(stampedText("Cast on 80st.", 8, "80", 88, "stitches"), { text: "88", length: 2 });
    assert.deepEqual(stampedText("Cast on 80st.", 8, "80", 88), { text: "88", length: 2 });
    assert.deepEqual(stampedText("every 21st row", 6, "21", 24, "shaping_interval"), { text: "24th", length: 4 });
});

test("a changed spacing the page doesn't print in either form still gets a note", () => {
    const text = "Decrease at each end on the 7th row from here, and so on, 8 times in all. 38 sts.";
    const { notes } = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, whole(text), plainContext(text));
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.offset, text.indexOf("8 times"));
    assert.equal(notes[0]!.text, "Decrease every 8th row 8 times");
});

test("'decreasing' describes the shaping round", () => {
    const text = "Next rnd (decreasing): *k6, k2tog* around. Work 6 rounds even. Work these 7 rounds 8 times.";
    const [section] = alignShapingEnds([sleeve()], { sts: 18, rows: 24 }, { sts: 18, rows: 28 }, whole(text), plainContext(text)).sections;
    assert.equal(section!.shaping_offsets![0]!.plain, text.indexOf("6 rounds"));
});

test("a sleeve's long rate that speeds up to every other row is still rescaled", () => {
    const sleeveTwoRates = { name: "Sleeve", stitch_count: 34, repeat_multiple: 1, row_count: 0, shaping_phases: [
        { start_stitch_count: 54, stitches_per_event: 2, event_count: 6, interval_rows: 8 },
        { start_stitch_count: 42, stitches_per_event: 2, event_count: 4, interval_rows: 2 },
    ] };
    // A third more rows to the inch: the 8th grows, every other row stays.
    const fitted = fitSectionShaping(sleeveTwoRates, 18, 18, 24, 32);
    assert.ok(fitted[0]!.intervalRows > 8, JSON.stringify(fitted));
    assert.equal(fitted[1]!.intervalRows, 2);
});

test("a section counted at its first step's total ends where its last step does", () => {
    const text = "Sizes: 1 (2, 3). Cast on (152, 168, 178) sts. Work R1-2 3 times. You should now have (176, 192, 202) sts. Work R3 4 times. You should now have (184, 200, 218) sts.";
    const step = (start_stitch_count: number, stitches_per_event: number, event_count: number) => ({ start_stitch_count, stitches_per_event, event_count, interval_rows: 2 });
    const complete = (stitch_count: number, shaping_phases: ReturnType<typeof step>[]) =>
        completeCutShortSections([{ name: "Yoke", stitch_count, shaping_phases }], new Map([[0, { start: 0, end: text.length }]]), buildMatchContext(text, "3"))[0]!.stitch_count;
    const steps = [step(178, 8, 3), step(202, 4, 4)];
    assert.equal(complete(202, steps), 218);
    assert.equal(complete(218, steps), 218);
    // Not where the step before doesn't add up, the total isn't printed, or
    // there's only one step, which can give its end as its start.
    assert.equal(complete(202, [step(178, 8, 2), step(202, 4, 4)]), 202);
    assert.equal(complete(202, [step(178, 8, 3), step(202, 4, 5)]), 202);
    assert.equal(complete(202, [step(202, 4, 4)]), 202);
    // A total printed before the step is where the shaping came from, not
    // where it goes: 178 up to 202, then on to an unprinted 226.
    assert.equal(complete(202, [step(178, 8, 3), step(202, 8, 3)]), 202);
});

test("a waist decreased and increased back by the same amount ends where it started", () => {
    const text = "Sizes: 1 (2, 3). You have (150, 156, 162) sts. Decrease 3 times to (132, 138, 144) sts. Increase 3 times to (150, 156, 162) sts.";
    const step = (start_stitch_count: number) => ({ start_stitch_count, stitches_per_event: 6, event_count: 3, interval_rows: 8 });
    const [waist] = completeCutShortSections([{ name: "Waist", stitch_count: 144, shaping_phases: [step(162), step(144)] }], new Map([[0, { start: 0, end: text.length }]]), buildMatchContext(text, "3"));
    assert.equal(waist!.stitch_count, 162);
});

test("a section counted where its shaping starts ends where its steps lead", () => {
    // Made-up wording and numbers.
    const text = "Sizes: 1 (2, 3). Gather (70, 76, 84) sts. Lessening round leaves (68, 74, 82) sts. Work it 10 more times, then 4 times closer, until (40, 46, 54) sts stay.";
    const step = (start_stitch_count: number, event_count: number) => ({ start_stitch_count, stitches_per_event: 2, event_count, interval_rows: 4 });
    const read = (stitch_count: number, shaping_phases: ReturnType<typeof step>[], name = "Arm") =>
        endShapedSections([{ name, stitch_count, shaping_phases }], new Map([[0, { start: 0, end: text.length }]]), buildMatchContext(text, "3"))[0]!;
    const steps = [step(82, 10), step(62, 4)];
    assert.deepEqual([read(84, steps).stitch_count, read(84, steps).given_count], [54, 84]);
    // Already the end, steps that don't follow on, an end that isn't printed,
    // or a sock's part: as read.
    assert.equal(read(54, steps).stitch_count, 54);
    assert.equal(read(84, [step(82, 9), step(62, 4)]).stitch_count, 84);
    assert.equal(read(84, [step(82, 10), step(62, 3)]).stitch_count, 84);
    assert.equal(read(84, steps, "Heel flap").stitch_count, 84);
    // A count the steps have already gone past.
    assert.equal(read(82, [step(84, 11), step(62, 4)]).stitch_count, 82);
    // Decreased and increased back: already where it ends, though 64, another
    // decrease on, is printed too.
    const waist = "Sizes: 1 (2, 3). Cast on (70, 76, 84) sts. Narrow until (60, 66, 74) sts. Widen to (70, 76, 84) sts. Hem on (50, 56, 64) sts.";
    const back = { name: "Waist", stitch_count: 84, shaping_phases: [step(84, 5), step(74, 5)] };
    assert.equal(endShapedSections([back], new Map([[0, { start: 0, end: waist.length }]]), buildMatchContext(waist, "3"))[0]!.stitch_count, 84);
    // The count given is still recalculated, at 22 sts for 25.
    const targets = buildShapingTargets(read(84, steps), 0, 25, 22, 30, 30);
    assert.deepEqual(targets.filter(t => t.numStsPtrn === 84).map(t => t.precomputedRescaled), [74]);
    // It stays one round of 2 sts from the start the repeats are counted from,
    // where rounding it alone (63, for a start of 62) would not.
    const arm = read(84, steps);
    const given = buildShapingTargets(arm, 0, 16, 12, 30, 30).find(t => t.numStsPtrn === 84)!.precomputedRescaled!;
    assert.equal(given - fitSectionShaping(arm, 16, 12, 30, 30)[0]!.newStart, 2);
});
