import type { PlacedCount, Printed, YokeNote } from "../patterns/placements.js";
import type { ParseInput, PlacedTarget, Range, SectionRanges, Target, WorkingSection } from "../types.js";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { numberAt, toNumberWordLike } from "../rules/numberWords.js";
import { checkRowMultiple, findSpelledRepeats, findTotalMentions } from "../rules/rowRepeats.js";
import { findYoke } from "../patterns/yoke.js";
import { rescalePartCounts, settlePartTotals } from "../rules/partCounts.js";
import { alignUnderarms } from "../rules/underarm.js";
import { readToeUpSock } from "../patterns/toeUpSock.js";
import { cuffPanelOffsets, findCuffPanel, keepPanelRoundsEven } from "../patterns/cuffPanel.js";
import { type MissedNumber, findMissedNumbers, keepSuggestion, wordsAround } from "../rules/missedNumbers.js";
import { addsUp, knitBeforeFirstHole, knitToCenterHole, lastStitchesBeforeSecondHole, rescaleArmHoles } from "../patterns/armHoles.js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { ordinal, rescaleCount } from "../rules/rescale.js";
import { type Gauge, type HeelTurn, extraTurnCenter, extraTurnHeel, flapRows, gussetFromHeel, rescaleHeelTurn, turnRepeats, turnStyle, unworkedStitches } from "../patterns/heelTurn.js";
import { rescaleToeEnd, toeRounds } from "../patterns/toe.js";
import { type MatchContext, findAcceptableNumberIndex, isMoreTimes } from "../rules/matchRules.js";
import { type StampLayout, characterEdges, fallbackWidth, layoutStamp, placeInMargin, placeNote, readGlyphs, spacesDrawn } from "./stampLayout.js";
import { InsufficientPatternTextError, MIN_PATTERN_TEXT_LENGTH, NO_TEXT_MESSAGE, buildMatchContext, prepareParse, prompting } from "./parse.js";
import { type TextItemInfo, extractPatternText, findWordItems } from "./pdfText.js";
import { SIZE_LIST, fixedTarget, isPrintedInRange, printedNumbers, uniquePairs } from "./printedNumbers.js";
import { computeSectionRanges } from "./sectionRanges.js";
import { alignShaping, alignShapingEnds, buildShapingTargets, fitSectionShaping } from "./shaping.js";
export { extractPatternText } from "./pdfText.js";
export { InsufficientPatternTextError, UnknownSizeError, checkPreferredSize, keepOnlyPrintedRowCounts, parsePattern, readPatternSizes } from "./parse.js";

const DEBUG = process.env.DEBUG === "1";

// What's drawn over a number, and how much of the text it covers: "every
// 4th" becomes "every 3rd", not "every 3th", so the ending goes with it. Only
// the right ending for the printed number is one, and never on a stitch count:
// "80st" is 80 stitches.
export function stampedText(str: string, index: number, numberText: string, rescaled: number, type = ""): { text: string; length: number } {
    const ending = /^(?:st|nd|rd|th)\b/i.exec(str.slice(index + numberText.length))?.[0];
    const isStitches = type === "stitches" || type === "heel_stitches" || type === "heel_pickup";
    const suffix = ending && !isStitches && ordinal(Number(numberText)).toLowerCase() === (numberText + ending).toLowerCase() ? ending : undefined;
    return suffix ? { text: ordinal(rescaled), length: numberText.length + suffix.length } : { text: String(rescaled), length: numberText.length };
}

// Reads the flap's numbers off the page. The parser gets a turn's numbers
// right but often leaves out the flap's, which have a fixed form: a repeat
// count and the total rows it makes ("Repeat 14 more times for a total of 30
// rows"). Anything not printed that way stays as parsed.
function readFlap(heel: HeelTurn, range: Range | undefined, context: MatchContext): HeelTurn {
    const read = { ...heel };
    if (!printedNumbers("heel_stitches", range, context).includes(heel.heel_stitches - 1)) read.flap_row_stitches = 0;
    else read.flap_row_stitches = heel.heel_stitches - 1;
    const totals = printedNumbers("heel_rows", range, context);
    for (const repeats of printedNumbers("heel_repeat", range, context)) {
        const before = totals.map(total => total - 2 * repeats).find(rows => rows === 0 || rows === 2 || rows === 4);
        if (before === undefined) continue;
        read.flap_repeat_count = repeats;
        read.flap_rows_before_repeat = before;
        break;
    }
    return read;
}

// The flap's own section, when the heel turn's section follows one.
function flapSectionIndex(sections: WorkingSection[], index: number, heel: HeelTurn): number {
    return index > 0 && Number(sections[index - 1]?.stitch_count) === heel.heel_stitches ? index - 1 : index;
}

// The instep is whatever the heel leaves of the round worked before it.
function setHeld(heel: HeelTurn, sections: WorkingSection[], index: number): void {
    const round = sections.slice(0, index).map((s: WorkingSection) => Number(s.stitch_count)).reverse().find(count => count > heel.heel_stitches);
    if (round) heel.held_stitches = round - heel.heel_stitches;
}

// Gets a sock's sections ready to rescale together; other patterns are
// returned as they are. Fills in the flap (see readFlap) and gives every
// section worked on the full round one shared multiple. The round has the same
// count in the cuff, leg, foot and at the end of the gusset, but the parser can
// give each a different multiple, which rescaled one round to both 36 and 35.
export function alignSock(sections: WorkingSection[], ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    const index = sections.findIndex((s: WorkingSection) => s.heel_turns?.length);
    if (index === -1) return sections;
    const parsed = sections[index]?.heel_turns?.[0];
    if (!parsed) return sections;
    let aligned = sections;
    let heel = readFlap(parsed, ranges.get(flapSectionIndex(sections, index, parsed)), context);
    setHeld(heel, aligned, index);
    if (!turnStyle(heel)) {
        // The parser sometimes gives one number from another size. The others
        // say what it should be, but more than one could be the odd one out, so
        // only the fix that's printed on the page counts, and only if one is.
        const center = extraTurnCenter(heel);
        const centerPrinted = center !== null && printedNumbers("heel_row", ranges.get(index), context).includes(center);
        const stitches = extraTurnHeel(heel);
        const flapRanges = [ranges.get(index - 1), ranges.get(index)];
        const stitchesPrinted = stitches !== null && flapRanges.some(range => isPrintedInRange(stitches, "heel_stitches", range, context));
        if (centerPrinted && !stitchesPrinted) heel.turn_center_stitches = center;
        else if (stitchesPrinted && !centerPrinted) {
            aligned = sections.map((s: WorkingSection, i: number) => i === index - 1 && Number(s.stitch_count) === parsed.heel_stitches ? { ...s, stitch_count: stitches } : s);
            const corrected = { ...parsed, heel_stitches: stitches };
            heel = readFlap(corrected, ranges.get(flapSectionIndex(aligned, index, corrected)), context);
            setHeld(heel, aligned, index);
        }
    }
    const filled = aligned.map((s: WorkingSection, i: number) => i === index ? { ...s, heel_turns: [heel] } : s);
    if (!turnStyle(heel)) return filled;

    const roundCount = heel.heel_stitches + heel.held_stitches;
    const atRound = (s: WorkingSection) => Number(s.stitch_count) === roundCount;
    let multiple = Math.max(1, ...filled.slice(0, index).filter(atRound).map((s: WorkingSection) => Number(s.repeat_multiple) || 1));
    // When the instep's half is written out as its own repeat ("k2, *p1, k3;
    // repeat from * to last 2 sts"), the half has to fit whole repeats, so the
    // round needs twice as many. "Work the instep in pattern" doesn't.
    const gussetEnd = filled.findIndex((s: WorkingSection, i: number) => i > index && atRound(s));
    const instepWrittenOut = filled.some((_: WorkingSection, i: number) => {
        const range = i > index && i <= gussetEnd ? ranges.get(i) : undefined;
        return range !== undefined && /\brepeat\s+from\s+\*/i.test(context.patternText.slice(range.start, range.end));
    });
    if (instepWrittenOut && heel.held_stitches === heel.heel_stitches && heel.held_stitches % multiple === 0) multiple *= 2;
    return filled.map((s: WorkingSection) => atRound(s) ? { ...s, repeat_multiple: multiple } : s);
}

// "Repeat rounds 1-4 an additional 15 times": the rounds in the block, and how
// many more times it's worked.
const ROUND_REPEAT_REGEX = /\brepeat\s+(?:rounds?|rnds?)\s+(\d+)\s*(?:-|–|&|and|to)\s*(\d+)\s+(?:(?:an\s+additional|another)\s+(\d+)|(\d+)\s+more)\s+times\b/gi;

// The most extra stitches a gusset is likely to pick up on each side.
const MAX_EXTRA_PICKUP = 4;

// The stamp targets for a sock's heel turn, the flap before it when that has
// its own section, the gusset sections after it, and round repeats in the cuff
// and leg (see heelTurn.ts). Empty if the heel can't be worked out, which
// leaves it as printed: one new number among the old ones is worse than none.
export function buildHeelTargets(sections: WorkingSection[], index: number, pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext): Target[] {
    const heel: HeelTurn | undefined = sections[index]?.heel_turns?.[0];
    if (!heel || sections.findIndex((s: WorkingSection) => s.heel_turns?.length && turnStyle(s.heel_turns[0]!)) !== index) return [];

    // The round the flap is split from, so the heel agrees with the count
    // stamped there.
    const roundCount = heel.heel_stitches + heel.held_stitches;
    const round = sections.slice(0, index).reverse().find((s: WorkingSection) => Number(s.stitch_count) === roundCount);
    if (!round) return [];
    const multiple = Number(round.repeat_multiple ?? 1) || 1;
    const newRound = round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, roundCount, multiple, round.name ?? "", "stitches");
    const rescaled = rescaleHeelTurn(heel, newRound, multiple, pattern, knitter);
    if (!rescaled) return [];

    const isExtra = turnStyle(heel) === "extra";
    const stitchFields = ["heel_stitches", "held_stitches", "flap_row_stitches", "turn_first_knit", "stitches_remaining"] as const;
    const heelPairs = uniquePairs([
        ...stitchFields.map((field): [number, number] => [heel[field], rescaled[field]]),
        isExtra ? [unworkedStitches(heel), unworkedStitches(rescaled)] : [heel.turn_center_stitches, rescaled.turn_center_stitches],
    ]);
    if (!heelPairs) return [];

    const targets: Target[] = [];
    for (const i of new Set([flapSectionIndex(sections, index, heel), index])) {
        targets.push(
            ...heelPairs.map(([from, to]) => fixedTarget(sections, i, from, to, "heel_stitches")),
            fixedTarget(sections, i, heel.flap_repeat_count, rescaled.flap_repeat_count, "heel_repeat"),
            fixedTarget(sections, i, flapRows(heel), flapRows(rescaled), "heel_rows")
        );
    }
    if (isExtra) {
        // "Work rows 3-4 a total of 5 times".
        if (turnRepeats(heel) !== heel.flap_repeat_count) {
            targets.push(fixedTarget(sections, index, turnRepeats(heel), turnRepeats(rescaled), "heel_repeat"));
        }
        // Each short row's center is one stitch wider than the last. Patterns
        // that write them out stop by row 6.
        for (let row = 0; row < 5; row++) {
            targets.push(fixedTarget(sections, index, heel.turn_center_stitches + row, rescaled.turn_center_stitches + row, "heel_row"));
        }
    }

    sections.slice(0, index).forEach((section: WorkingSection, i: number) => {
        const range = ranges.get(i);
        if (!range || Number(section.stitch_count) !== roundCount || section.shaping_phases?.length) return;
        for (const m of context.patternText.slice(range.start, range.end).matchAll(ROUND_REPEAT_REGEX)) {
            const blockRounds = Number(m[2]) - Number(m[1]) + 1;
            const more = Number(m[3] ?? m[4]);
            if (blockRounds < 1) continue;
            const newMore = Math.round((more + 1) * knitter.rows / pattern.rows) - 1;
            if (newMore >= 0) targets.push({ ...fixedTarget(sections, i, more, newMore, "shaping_event_count"), canBeZero: true });
        }
    });

    // The gusset's round starts at the middle of the sole, and the foot's at its
    // side: half the sole away, or the smaller half if it's odd, since the
    // bigger one is worked before the gusset's marker. Not a "heel_" type, which
    // would replace the foot's other targets.
    for (let i = index + 1; i < sections.length; i++) {
        targets.push(fixedTarget(sections, i, Math.floor(heel.heel_stitches / 2), Math.floor(rescaled.heel_stitches / 2), "round_shift"));
    }

    // The gusset runs from the section after the heel through the one whose
    // decreases bring the round back to its original count.
    const gussetEnd = sections.findIndex((s: WorkingSection, i: number) => i > index && Number(s.stitch_count) === roundCount);
    const gussetStart = index + 1;
    if (gussetEnd === -1) return targets;
    const isPrinted = (value: number, type: string) => {
        for (let i = gussetStart; i <= gussetEnd; i++) {
            if (isPrintedInRange(value, type, ranges.get(i), context)) return true;
        }
        return false;
    };
    const printedTotal = Number(sections[gussetStart]?.stitch_count);
    for (let extra = 0; extra <= MAX_EXTRA_PICKUP; extra++) {
        const original = gussetFromHeel(heel, extra);
        const replacement = gussetFromHeel(rescaled, extra);
        if (!original || !replacement || !isPrinted(original.pickup, "heel_pickup")) continue;
        // Besides the pick-up count itself, either the total or both halves
        // of the round have to agree. The total alone isn't required, since
        // printed totals can be wrong: Atherley's two largest sizes say 86
        // and 90 where their own parts add up to 90 and 94.
        const halvesAgree = isPrinted(original.round_start_to_instep, "heel_stitches") && isPrinted(original.instep_to_round_end, "heel_stitches");
        if (!isPrinted(original.total, "heel_stitches") && !halvesAgree) continue;

        const { pickup, pickup_slipped, ...counts } = original;
        const keys = (Object.keys(counts) as Array<keyof typeof counts>)
            // An even heel has two equal halves, which an odd new one can't
            // match. The half worked to reach the center is the printed one.
            .filter(key => original.heel_to_center !== original.heel_after_center || (key !== "heel_after_center" && key !== "round_start_to_instep"));
        const pickups = uniquePairs([[pickup, replacement.pickup], [pickup_slipped, replacement.pickup_slipped]]);
        const pairs = uniquePairs([
            ...keys.map((key): [number, number] => [original[key], replacement[key]]),
            ...(halvesAgree && printedTotal !== roundCount ? [[printedTotal, replacement.total] as [number, number]] : []),
        ]);
        if (!pickups || !pairs) break;
        // Two stitches go in every second round.
        const decreases = (original.total - original.round) / 2;
        const newDecreases = (replacement.total - replacement.round) / 2;
        for (let i = gussetStart; i <= gussetEnd; i++) {
            targets.push(
                ...pickups.map(([from, to]) => fixedTarget(sections, i, from, to, "heel_pickup")),
                ...pairs.map(([from, to]) => fixedTarget(sections, i, from, to, "heel_stitches"))
            );
            if (Number.isInteger(decreases) && Number.isInteger(newDecreases)) {
                targets.push(
                    fixedTarget(sections, i, decreases, newDecreases, "heel_repeat"),
                    fixedTarget(sections, i, decreases * 2, newDecreases * 2, "heel_rows")
                );
            }
        }
        break;
    }
    return targets;
}

const ARM_HOLE_ROUND_REGEX = new RegExp(String.raw`\b(?:knit|k)\s*${SIZE_LIST},?\s*CO\s*${SIZE_LIST}\s*sts,?\s*(?:knit|k)\s*${SIZE_LIST},?\s*CO\s*${SIZE_LIST}\s*sts,?\s*(?:knit|k)\s*${SIZE_LIST}`, "di");
const CENTER_HOLE_REGEX = new RegExp(String.raw`\b(?:knit|k)\s*${SIZE_LIST},?\s*CO\s*(\d+)(?!\s*[\d(])`, "di");

// The stamp targets for a section's arm holes (see armHoles.ts). Empty for any
// other section, or if the printed numbers don't add up to its round.
export function buildArmHoleTargets(sections: WorkingSection[], index: number, patternSts: number, knitterSts: number, ranges: SectionRanges, context: MatchContext): Target[] {
    const section = sections[index];
    const range = ranges.get(index);
    if (!section || !range) return [];
    const text = context.patternText.slice(range.start, range.end);
    // The knitter's size in each of a match's size lists.
    const read = (match: RegExpExecArray, group: number): number => {
        const [start, end] = match.indices![group]!;
        return printedNumbers("arm_hole", { start: range.start + start, end: range.start + end }, context)[0] ?? 0;
    };

    const holeRound = ARM_HOLE_ROUND_REGEX.exec(text);
    if (!holeRound) return [];
    const [side, hole, back, secondHole, secondSide] = [1, 2, 3, 4, 5].map(group => read(holeRound, group)) as [number, number, number, number, number];
    const original = { round: Number(section.stitch_count), side, hole, back };
    if (!addsUp(original) || secondHole !== hole || secondSide !== side) return [];
    const newRound = section.new_stitch_count ?? rescaleCount(patternSts, knitterSts, original.round, Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "stitches");
    const rescaled = rescaleArmHoles(original, newRound, patternSts, knitterSts);
    if (!rescaled) return [];

    const pairs: Array<[number, number]> = [
        [original.side, rescaled.side],
        [original.hole, rescaled.hole],
        [original.back, rescaled.back],
        [knitBeforeFirstHole(original), knitBeforeFirstHole(rescaled)],
        [lastStitchesBeforeSecondHole(original), lastStitchesBeforeSecondHole(rescaled)],
    ];
    const centerHole = CENTER_HOLE_REGEX.exec(text.slice(holeRound.index + holeRound[0].length));
    if (centerHole) {
        const width = Number(centerHole[2]);
        const before = knitToCenterHole(original.round, width);
        const newBefore = knitToCenterHole(newRound, width);
        // Bound off one stitch sooner, for the increase beside it.
        if (!isPrintedInRange(before, "arm_hole", range, context) || newBefore < 2) return [];
        pairs.push([before, newBefore], [before - 1, newBefore - 1]);
    }
    return (uniquePairs(pairs) ?? []).map(([from, to]) => fixedTarget(sections, index, from, to, "arm_hole"));
}

const RIBBED_EDGES_REGEX = new RegExp(String.raw`\bfirst\s+and\s+last\s+${SIZE_LIST}\s*sts`, "di");
const ROUND_TOTAL_REGEX = /\bwork\s+round\s+(\d+)\s+a\s+total\s+of\s+([\dX\s,()]+?)\s*times\b/dgi;

// Ribbing worked over the first and last stitches of a round and then bound off
// (Edinburgh: 72 less 10 at each end leaves 52), and the flat piece decreased
// from what's left. Works the edge out first, then what it leaves:
// - The rib runs across the start of the round, so an even edge stays even and
//   an odd one odd. Otherwise two knit stitches end up side by side.
// - The flat piece loses two stitches a row, so it ends on a count two at a
//   time can reach, and the sections that share that count share the new one.
export function alignRibbedEdges(sections: WorkingSection[], pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    const aligned = sections.map((s: WorkingSection) => ({ ...s }));
    if (!(pattern.sts > 0 && knitter.sts > 0)) return aligned;
    const rescaled = (s: WorkingSection, multiple = Number(s.repeat_multiple ?? 1) || 1) => rescaleCount(pattern.sts, knitter.sts, Number(s.stitch_count), multiple, s.name ?? "", "stitches");

    for (let i = 1; i < aligned.length; i++) {
        const range = ranges.get(i);
        if (!range) continue;
        const text = context.patternText.slice(range.start, range.end);
        const match = RIBBED_EDGES_REGEX.exec(text);
        if (!match || !/\brib/i.test(text)) continue;
        const readList = ([start, end]: [number, number]) => printedNumbers("listed", { start: range.start + start, end: range.start + end }, context)[0] ?? 0;

        const prev = aligned[i - 1]!;
        const curr = aligned[i]!;
        const round = Number(prev.stitch_count);
        const edge = readList(match.indices![1]!);
        const left = round - 2 * edge;
        if (!(edge > 1 && left > 0) || Number(curr.stitch_count) !== left) continue;
        const newRound = prev.new_stitch_count ?? rescaled(prev);
        const newEdge = rescaleCount(pattern.sts, knitter.sts, edge, 2, curr.name ?? "", "edge");
        const newLeft = newRound - 2 * newEdge;
        if (newLeft < 1) continue;

        curr.new_stitch_count = newLeft;
        // The bind-off starts one stitch sooner, for the increase beside it.
        const fixedCounts: Array<[number, number, string]> = [[edge, newEdge, "listed"], [edge + 1, newEdge + 1, "listed"]];
        for (const total of text.matchAll(ROUND_TOTAL_REGEX)) {
            const times = readList(total.indices![2]!);
            const roundsBefore = Number(total[1]) - 1;
            if (!times || !(pattern.rows > 0 && knitter.rows > 0)) continue;
            const newTimes = Math.max(1, Math.round((times + roundsBefore) * knitter.rows / pattern.rows) - roundsBefore);
            fixedCounts.push([times, newTimes, "heel_repeat"]);
        }
        curr.fixed_counts = fixedCounts;

        const next = aligned[i + 1];
        const nextRange = ranges.get(i + 1);
        if (!next || !nextRange || !/\bssk\b[\s\S]*\bk2tog\b/i.test(context.patternText.slice(nextRange.start, nextRange.end))) continue;
        const flat: WorkingSection[] = [];
        for (let j = i + 1; j < aligned.length && Number(aligned[j]!.stitch_count) === Number(next.stitch_count); j++) flat.push(aligned[j]!);
        const largest = Math.max(...flat.map(s => Number(s.repeat_multiple) || 1));
        const newFlat = rescaled(next, largest % 2 === 0 ? largest : largest * 2);
        if (newFlat < newLeft && (newLeft - newFlat) % 2 === 0) flat.forEach(s => { s.new_stitch_count = newFlat; });
    }
    return aligned;
}

// The stamp targets for a sock's toe (see toe.ts): the round it starts from
// split into sole and instep, the count it ends on, whole and per needle, and
// how many more times its decrease round is repeated. Empty for any other
// section, or a toe that can't be worked out.
export function buildToeTargets(sections: WorkingSection[], index: number, pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext): Target[] {
    const ends = toeEnds(sections, index, pattern, knitter);
    if (!ends) return [];
    const { start, end, newStart, newEnd } = ends;

    const pairs: Array<[number, number]> = [[start / 2, newStart / 2], [end / 2, newEnd / 2]];
    const repeats: Array<[number, number]> = [];
    const rounds = toeRounds(start, end);
    const newRounds = toeRounds(newStart, newEnd);
    const printed = printedNumbers("heel_repeat", ranges.get(index), context);
    if (printed.includes(rounds - 1) && newRounds > 1) {
        // One round written out, then "repeat 7 more times".
        repeats.push([rounds - 1, newRounds - 1]);
    } else if (printed.length === 2 && printed[0]! + printed[1]! === rounds && newRounds > 1) {
        // Two rates: "a total of 6 times [36 sts]", then "a further 4 times".
        // The rounds are shared out in the same proportion.
        const first = Math.min(newRounds - 1, Math.max(1, Math.round(newRounds * printed[0]! / rounds)));
        repeats.push([printed[0]!, first], [printed[1]!, newRounds - first]);
        pairs.push([start - (start - end) * printed[0]! / rounds, newStart - (newStart - newEnd) * first / newRounds]);
    }
    return [
        fixedTarget(sections, index, end, newEnd, "stitches"),
        ...(uniquePairs([[end, newEnd], ...pairs]) ?? []).filter(([original]) => original !== end).map(([original, value]) => fixedTarget(sections, index, original, value, "heel_stitches")),
        ...(uniquePairs(repeats) ?? []).map(([original, value]) => fixedTarget(sections, index, original, value, "heel_repeat"))
    ];
}

// Where a toe worked down from the round before it starts and ends, before
// and after; null for any other section, a toe-up toe (nothing before it to
// start from) or a toe that can't be worked out.
export function toeEnds(sections: WorkingSection[], index: number, pattern: Gauge, knitter: Gauge): { start: number; end: number; newStart: number; newEnd: number } | null {
    const section = sections[index];
    if (!section || !/\btoe\b/i.test(section.name ?? "")) return null;
    const round = sections.slice(0, index).reverse().find((s: WorkingSection) => Number(s.stitch_count) > 0);
    if (!round) return null;
    const start = Number(round.stitch_count);
    const end = Number(section.stitch_count);
    const newStart = round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, start, Number(round.repeat_multiple ?? 1) || 1, round.name ?? "", "stitches");
    const newEnd = rescaleToeEnd(start, end, newStart, pattern.sts, knitter.sts);
    return newEnd === null ? null : { start, end, newStart, newEnd };
}

// One row per number drawn on the PDF.
export interface StampDiagnostic {
    page: number;
    text: string;
    originalNumber: string;
    rescaledNumber: number;
    sectionName: string;
    type: string;
    // Where the new number is drawn, and at what size.
    x: number;
    y: number;
    fontSize: number;
    // Where the text it's in starts in the pattern's text, and the number itself.
    offset: number;
    numberOffset: number;
}

export interface StampedNote {
    page: number;
    text: string;
    // The number in the pattern's text that the note is about.
    offset: number;
}

export interface StampedPattern {
    pdfBytes: Uint8Array;
    stamps: StampDiagnostic[];
    notes: StampedNote[];
    // Numbers for the knitter's size still at the pattern's gauge, or null if
    // the pattern has no sizes to check by (see missedNumbers.ts).
    missed: MissedOnPage[] | null;
    // Every number redrawn, in the pattern's order, for the results page.
    changes: PatternChange[];
}

// One number as the page lists it: "Cast on 14 sts" became 18. `words` are the
// pattern's own, with size lists cut down to the knitter's size, and `at` is
// where `was` starts in them.
export interface PatternChange {
    section: string;
    page: number;
    was: string;
    now: string;
    words: string;
    at: number;
}

// A number left at the pattern's gauge, for the knitter to work out.
// `suggestion` is a rough count, given only where scaling it on its own is safe
// (see canSuggest in missedNumbers.ts); it's shown on the page, never stamped.
export interface MissedChange {
    section: string;
    page: number;
    was: string;
    words: string;
    at: number;
    suggestion: number | null;
}

// What the results page shows. `missedParts` are the sections with numbers
// still at the pattern's gauge, and `missed` the numbers themselves, in the
// pattern's order.
export interface PatternResults {
    changes: PatternChange[];
    notes: Array<{ page: number; text: string }>;
    missedParts: string[];
    missed: MissedChange[];
}

export function describeResults({ changes, notes, missed }: Pick<StampedPattern, "changes" | "notes" | "missed">): PatternResults {
    const inOrder = [...(missed ?? [])].sort((a, b) => a.offset - b.offset);
    return {
        changes,
        notes: notes.map(({ page, text }) => ({ page, text })),
        missedParts: [...new Set(inOrder.map(({ sectionName }) => sectionName || "Other parts"))],
        missed: inOrder.map(({ sectionName, page, original, text, textIndex, suggestion }) =>
            ({ section: sectionName, page, was: original, words: text, at: textIndex, suggestion }))
    };
}

export interface MissedOnPage extends MissedNumber {
    page: number;
    sectionName: string;
}

// Where a target's number is in a text item, or -1. One with a known offset is
// only ever there; the rest are searched for within their section.
function findTargetIndex(target: Target, str: string, itemOffset: number, ranges: SectionRanges, context: MatchContext): number {
    const numberText = String(target.numStsPtrn);
    if (target.offset !== undefined) {
        const index = target.offset - itemOffset;
        return itemOffset >= 0 && index >= 0 && str.startsWith(numberText, index) ? index : -1;
    }
    const range = ranges.get(target.sectionIndex);
    // A start of -1 is a section that wasn't found, whose range would otherwise
    // take in the introduction and materials.
    if (!range || range.start < 0 || !(itemOffset >= range.start && itemOffset < range.end)) return -1;
    return findAcceptableNumberIndex(str, itemOffset, numberText, target.type, context);
}

interface ItemStamp {
    target: Target;
    index: number;
    rescaled: number;
}

// The new numbers for one text item, at most one per place. A section's plain
// stitch and row counts are only a guess at which number is meant, so anything
// worked out for that number in particular (arm holes, shaping, a yoke) wins.
export function findItemStamps(targets: Target[], str: string, itemOffset: number, ranges: SectionRanges, context: MatchContext): ItemStamp[] {
    const isPlainCount = (target: Target) => target.type === "stitches" || target.type === "rows";
    const stamps = new Map<number, ItemStamp>();
    for (const target of [...targets.filter(t => !isPlainCount(t)), ...targets.filter(isPlainCount)]) {
        const index = findTargetIndex(target, str, itemOffset, ranges, context);
        if (index === -1 || stamps.has(index)) continue;
        // Shaping targets carry a precomputed value from fitSectionShaping() (it
        // depends on the section's own rescaled start/end stitch counts and row
        // count, not a flat ptrnCnt/knitterCnt ratio), as do the parts worked
        // out together; the rest go through rescaleCount().
        const rescaled = target.precomputedRescaled !== undefined
            ? target.precomputedRescaled
            : rescaleCount(target.ptrnCnt, target.knitterCnt, target.numStsPtrn, target.repeatMultiple, target.sectionName, target.type);
        // 0 means it couldn't be worked out, e.g. with no row gauge, unless
        // it's how many more times to repeat a round already worked once, or
        // was worked out as 0 for this number in particular.
        const isZeroMore = rescaled === 0 && target.canBeZero && (target.type === "placed" || isMoreTimes(context, itemOffset + index, String(target.numStsPtrn)));
        if (!(rescaled > 0 && Number.isFinite(rescaled)) && !isZeroMore) continue;
        stamps.set(index, { target, index, rescaled });
    }
    return [...stamps.values()];
}

// Every adjustment that makes one section's numbers agree with another's. Later
// ones build on the counts earlier ones settle.
function alignSections(patternResults: ParseInput, knitterGaugeSts: number, knitterGaugeRow: number, ranges: SectionRanges, context: MatchContext, textItems: TextItemInfo[][]): { sectionList: WorkingSection[]; placedTargets: PlacedTarget[]; extraLetters: number[]; notes: YokeNote[]; settled: Range[]; leftAsPrinted: number[] } {
    const pattern = { sts: Number(patternResults.stitches_per_4in || 0), rows: Number(patternResults.rows_per_4in || 0) };
    const knitter = { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) };
    // A toe-up sock is read here rather than in findYoke(): it isn't a yoke.
    const yoke = findYoke(context, patternResults.sections.sections.map((s: WorkingSection) => Number(s.stitch_count)), pattern, knitter) ?? readToeUpSock(context, pattern, knitter);
    // The whole size list goes with each number: in "2 (3, 3, 4)" the other 3 is
    // another size's.
    const takenLists = new Set(yoke?.placed.map(count => context.slots.get(count.offset)?.listStart));
    context.taken = new Set([...context.slots].filter(([, slot]) => takenLists.has(slot.listStart)).map(([offset]) => offset));
    for (const { start, end } of yoke?.settled ?? []) {
        for (const m of context.patternText.slice(start, end).matchAll(/\d+/g)) context.taken.add(start + m.index);
    }
    const sectionAt = (offset: number) => [...ranges].find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const spelled = findSpelledRepeats(context.patternText, pattern, knitter).map((repeat, i, all) => {
        // Later mentions of the total, up to the next repeat.
        const end = Math.min(ranges.get(sectionAt(repeat.offset) ?? -1)?.end ?? 0, all[i + 1]?.offset ?? Infinity);
        return { ...repeat, mentions: findTotalMentions(repeat.total, end, context) };
    }).filter(({ offset, repeatsFrom, word, total, extraS, mentions, canChange }) => {
        const index = sectionAt(offset) ?? -1;
        // The rounds it repeats have to be in the same section.
        const section = repeatsFrom >= (ranges.get(index)?.start ?? Infinity) ? patternResults.sections.sections[index] : undefined;
        const printed = numberAt(context.patternText, word.offset);
        const itemsAt = (at: number, length: number) => textItems.map(items => findWordItems(items, at, length)).find(found => found)?.length ?? 0;
        // A number can be in two pieces of text, but has to be all on one line.
        const onPage = printed !== undefined && itemsAt(word.offset, printed.length) > 0 && itemsAt(total.offset, String(total.from).length) > 0
            && (extraS === undefined || itemsAt(extraS, 1) > 0)
            && mentions.every(at => itemsAt(at, String(total.from).length) > 0);
        if (canChange && onPage && section && !section.shaping_phases?.length && !section.heel_turns?.length && !/\bheel\b/i.test(section.name ?? "")) return true;
        // Nothing else may change the total either.
        for (const at of [total.offset, ...mentions]) context.taken!.add(at);
        return false;
    });
    const sections = patternResults.sections.sections.map((s: WorkingSection, i: number) => {
        const count = yoke?.counts.get(Number(s.stitch_count));
        const within = yoke?.countsWithin;
        const range = ranges.get(i);
        if (count === undefined) return s;
        if (within && range) {
            if (range.end <= within.start || range.start >= within.end) return s;
            // Its count isn't for a piece after this one, either.
            ranges.set(i, { ...range, end: Math.min(range.end, within.end) });
        }
        return { ...s, new_stitch_count: count };
    }).map((s: WorkingSection, i: number) => ({ ...s, row_repeat_multiple: checkRowMultiple(Number(s.row_count), Number(s.row_repeat_multiple ?? 1) || 1, ranges.get(i), context) }));
    // Lists of parts and their mentions, without the numbers the yoke, a cuff
    // panel or a spelled repeat takes.
    const notParts = new Set([
        ...(yoke?.placed ?? []).map(({ offset }) => offset),
        ...cuffPanelOffsets(context),
        ...spelled.flatMap(({ word, total, mentions }) => [word.offset, total.offset, ...mentions]),
    ]);
    const partRuns = settlePartTotals(context, sections, ranges, pattern, knitter, notParts);
    const sock = keepPanelRoundsEven(alignSock(sections, ranges, context), context);
    const shaped = alignShapingEnds(alignRibbedEdges(alignShaping(sock, pattern.sts, knitter.sts, ranges, context), pattern, knitter, ranges, context), pattern, knitter, ranges, context);
    const sectionList = shaped.sections;
    // The cast-on's own section, if the parse has it on the right round.
    const castOnSection = (castOn: Printed) => {
        const own = sectionList[sectionAt(castOn.offset) ?? -1];
        return Number(own?.stitch_count) === castOn.value ? own : undefined;
    };
    const panel = findCuffPanel(context, castOn => {
        // Or if the parse has that wrong, another that's worked on the same round.
        const round = castOnSection(castOn) ?? sectionList.find((s: WorkingSection) => Number(s?.stitch_count) === castOn.value);
        return round && (round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, castOn.value, Number(round.repeat_multiple ?? 1) || 1, round.name ?? "", "stitches"));
    });
    // The heel can have the same numbers, and a range that covers the cuff, so
    // the panel's are taken and named after the cuff, not whatever range they're in.
    const panelNames = new Map(panel.map(({ offset, castOn }) => [offset, castOnSection(castOn)?.name || "cuff"]));
    for (const offset of panelNames.keys()) context.taken!.add(offset);
    // How a total is split between the yoke's parts, and the parts' later mentions.
    // The underarms where the sleeves are split off, and the sleeves' held
    // count, which the part lists then split around.
    const sleeveStart = (index: number) => {
        const section = sectionList[index];
        const phase = section?.shaping_phases?.[0];
        if (!phase || !fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows)[0]) return undefined;
        return section.new_start_count ?? rescaleCount(pattern.sts, knitter.sts, Number(phase.start_stitch_count), Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "shaping-start");
    };
    const underarms = alignUnderarms(context, sectionList, ranges, pattern, knitter, partRuns, sleeveStart, notParts);
    // What only the underarms settle isn't the part lists' to stamp again.
    const takeRanges = (list: { start: number; end: number }[]) => {
        for (const { start, end } of list) {
            for (const m of context.patternText.slice(start, end).matchAll(/\d+/g)) context.taken!.add(start + m.index);
        }
    };
    takeRanges(underarms.taken);
    const parts = rescalePartCounts(context, sectionList, ranges, pattern, knitter, partRuns, notParts);
    takeRanges([...parts.taken, ...underarms.shared]);
    const partOffsets = new Set(parts.placed.map(({ offset }) => offset));
    const placedTargets: PlacedTarget[] = [...(yoke?.placed ?? []), ...panel, ...parts.placed, ...underarms.placed.filter(({ offset }) => !partOffsets.has(offset)), ...spelled.flatMap(({ word, total, mentions }) => [word, total, ...mentions.map(offset => ({ ...total, offset }))])].map(({ offset, from, to, canBeZero }: PlacedCount) => {
        const index = [...ranges].find(([, range]) => offset >= range.start && offset < range.end)?.[0];
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName: panelNames.get(offset) ?? ((index !== undefined && sectionList[index]?.name) || "yoke"), sectionIndex: index ?? -1, type: "placed", precomputedRescaled: to, offset, canBeZero: canBeZero ?? false };
    });
    return { sectionList, placedTargets, extraLetters: spelled.flatMap(({ extraS }) => extraS ?? []), notes: [...(yoke?.notes ?? []), ...shaped.notes], settled: [...(yoke?.settled ?? []), ...parts.taken, ...underarms.taken, ...underarms.shared], leftAsPrinted: yoke?.leftAsPrinted ?? [] };
}

export async function extractAndStamp(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput) {
    return (await stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parsed)).pdfBytes;
}

// The numbers extractAndStamp draws, without the PDF.
export async function extractStampDiagnostics(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput) {
    return (await stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parsed)).stamps;
}

interface Candidate {
    layout: StampLayout;
    baselineY: number;
    stsRescaled: string;
}

// The stamped PDF, with a list of everything drawn on it for the scripts that
// check the stamps. `keepAllRows` is for a page with no room for a note that
// says to leave some out.
export async function stampPattern(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput, keepAllRows: boolean = false): Promise<StampedPattern> {
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const measureChar = (fontSize: number) => fallbackWidth(text => font.widthOfTextAtSize(text, fontSize));

    const pages = pdfDoc.getPages();
    if (!pages || pages.length === 0) throw new Error("page not found");

    const { patternText, pageTextInfoArrays, pdf } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    }

    const parse = parsed ?? await prompting(patternText, preferredSize);
    const patternResults = prepareParse(structuredClone(parse), patternText, preferredSize);

    const rangeByIndex = computeSectionRanges(patternText, patternResults.sections.sections);
    const matchContext = { ...buildMatchContext(patternText, preferredSize), keepAllRows };
    // alignSections cuts some ranges short, and a missed number still needs its section.
    const fullRanges = [...rangeByIndex];
    const { sectionList, placedTargets, extraLetters, notes, settled, leftAsPrinted } = alignSections(patternResults, knitterGaugeSts, knitterGaugeRow, rangeByIndex, matchContext, pageTextInfoArrays);

    const stamps: StampDiagnostic[] = [];
    const stampedNotes: StampedNote[] = [];

    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
        const page = await pdf.getPage(pageIndex);
        const currentPage = pages[pageIndex - 1];
        if (!currentPage) continue;
        const textContent = await page.getTextContent();

        const stsCnt = patternResults.stitches_per_4in;
        const rowCnt = patternResults.rows_per_4in;
        if (stsCnt === 0 && rowCnt === 0) continue;

        const gaugeInfoSts = sectionList.map((s: WorkingSection, index: number) => ({
            ptrnCnt: Number(stsCnt || 0),
            knitterCnt: Number(knitterGaugeSts || 0),
            numStsPtrn: Number(s.stitch_count ?? 0),
            repeatMultiple: Number(s.repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "stitches",
            precomputedRescaled: s.new_stitch_count
        }));

        const gaugeInfoRows = sectionList.map((s: WorkingSection, index: number) => ({
            ptrnCnt: Number(rowCnt || 0),
            knitterCnt: Number(knitterGaugeRow || 0),
            numStsPtrn: Number(s.row_count ?? 0),
            repeatMultiple: Number(s.row_repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "rows"
        }));

        const gaugeInfoShaping = sectionList.flatMap((s: WorkingSection, index: number) =>
            buildShapingTargets(s, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), Number(rowCnt || 0), Number(knitterGaugeRow || 0))
        );

        // A heel and gusset's own targets replace those sections' other ones.
        const gaugeInfoHeel = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildHeelTargets(sectionList, index, { sts: Number(stsCnt || 0), rows: Number(rowCnt || 0) }, { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) }, rangeByIndex, matchContext)
        );
        const gaugeInfoToe = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildToeTargets(sectionList, index, { sts: Number(stsCnt || 0), rows: Number(rowCnt || 0) }, { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) }, rangeByIndex, matchContext)
        );
        const gaugeInfoArmHoles = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildArmHoleTargets(sectionList, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), rangeByIndex, matchContext)
        );
        const gaugeInfoFixed = sectionList.flatMap((s: WorkingSection, index: number) =>
            (s.fixed_counts ?? []).map(([from, to, type]: [number, number, string]) => fixedTarget(sectionList, index, from, to, type))
        );
        const gaugeInfoArray = [...gaugeInfoSts, ...gaugeInfoRows, ...gaugeInfoShaping]
            .filter((entry: Target) => !sectionList[entry.sectionIndex]?.heel_turns?.length && !gaugeInfoHeel.some((heel: Target) => heel.sectionIndex === entry.sectionIndex && heel.type.startsWith("heel_")))
            // A toe replaces its section's stitch count, and its shaping if the
            // toe's repeats were worked out.
            .filter((entry: Target) => entry.type === "rows" || !gaugeInfoToe.some((toe: Target) => toe.sectionIndex === entry.sectionIndex && (entry.type === "stitches" || toe.type === "heel_repeat")))
            .concat(gaugeInfoHeel, gaugeInfoToe, gaugeInfoArmHoles, gaugeInfoFixed, placedTargets);

        // Drop targets that can't be searched for reliably: a repeat
        // multiple of 0 would divide-by-zero in the rounding step, and a
        // count of 0 or ±1 is too common/ambiguous a token to search for in
        // free-form pattern prose (a section whose real row count is "1"
        // would otherwise match nearly every "1" digit anywhere in its text).
        // One with a known offset isn't searched for, so it can be either.
        // This also naturally drops shaping targets for sections with no
        // periodic shaping (buildShapingTargets() returns [] for an empty
        // shaping_phases array).
        const filteredGaugeInfo = gaugeInfoArray.filter((entry: Target) =>
            entry.repeatMultiple !== 0 &&
            (Math.abs(entry.numStsPtrn) > 1 || entry.offset !== undefined) &&
            !Number.isNaN(entry.numStsPtrn) &&
            entry.sectionName
        );

        if (DEBUG) console.log({ filteredCount: filteredGaugeInfo.length, sample: filteredGaugeInfo.slice(0, 3) });

        const pageItemInfos = pageTextInfoArrays[pageIndex - 1] ?? [];

        // First pass over this page: find every text item that both contains
        // one of our target numbers as a whole number and falls within that
        // number's own section's character range, and work out where its
        // replacement goes. Drawing happens in a second pass.
        const candidates: Candidate[] = [];
        const { widths: glyphWidths, drawn } = await readGlyphs(page);
        const repeats = new Map(spacesDrawn(textContent.items.map(item => "str" in item ? item.str : ""), drawn).map((spaces, i) => [textContent.items[i], spaces]));

        textContent.items.forEach((item: TextItem | TextMarkedContent, idx: number) => {
            const itemInfo = pageItemInfos[idx];
            if (!itemInfo) return;
            if (!("str" in item)) return;
            // Some PDFs embed a font with a broken/incomplete glyph program
            // (pdfjs logs "TT: undefined function: N" warnings for these) —
            // pdfjs can't decode certain glyphs at all and substitutes the
            // Unicode replacement character (U+FFFD, "�") instead, most
            // often for ligatures like "tt". That string later gets passed
            // to pdf-lib for width measurement (never actually drawn — only
            // the rescaled number itself is drawn), and pdf-lib's WinAnsi
            // encoding has no mapping for U+FFFD, throwing and aborting the
            // whole stamping pass. Swapping it for a plain space (same
            // length, so substringIndex/prefix math computed against the
            // unmodified extractPatternText offsets below stays aligned)
            // avoids the crash; the small width-measurement inaccuracy this
            // introduces is negligible next to the alternative of the whole
            // pattern failing to stamp at all.
            const str = item.str.replace(/�/g, " ");

            for (const { target, index: substringIndex, rescaled: stsRescaled } of findItemStamps(filteredGaugeInfo, str, itemInfo.offset, rangeByIndex, matchContext)) {

                // pdfjs's transform matrix gives font size (via the a/b
                // components) and glyph origin (e, f = x, y in PDF
                // coordinate space, which pdf-lib shares).
                const fontSize = Math.hypot(item.transform[0], item.transform[1]) || Math.abs(item.transform[3]) || 10;
                const originalNumberText = String(target.numStsPtrn);
                const { text: drawnText, length: replacedLength } = stampedText(str, substringIndex, originalNumberText, stsRescaled, target.type);
                const layout = layoutStamp(
                    str, substringIndex, substringIndex + replacedLength,
                    characterEdges(item.str, item.width, fontSize, glyphWidths.get(item.fontName), measureChar(fontSize), repeats.get(item)),
                    item.transform[4], item.transform[5], fontSize, font.widthOfTextAtSize(drawnText, fontSize)
                );
                candidates.push({ layout, baselineY: item.transform[5], stsRescaled: drawnText });
                stamps.push({
                    page: pageIndex,
                    text: str,
                    originalNumber: originalNumberText,
                    rescaledNumber: stsRescaled,
                    sectionName: target.sectionName,
                    type: target.type,
                    x: layout.textX + (stampDx || 0),
                    y: item.transform[5],
                    fontSize: layout.fontSize,
                    offset: itemInfo.offset,
                    numberOffset: itemInfo.offset + substringIndex
                });
                if (DEBUG) console.log("STAMP", { page: pageIndex, text: str, original: originalNumberText, rescaled: stsRescaled, ...layout });
            }
        });

        // Numbers placed by offset can be split over two text items ("nine" +
        // "teen", or "7" + "6, 81)"), so they're laid out across both.
        const measureWord = (offset: number, length: number) => {
            const parts = (findWordItems(pageItemInfos, offset, length) ?? []).map(idx => ({ item: textContent.items[idx] as TextItem, start: pageItemInfos[idx]!.offset }));
            const first = parts[0];
            if (!first) return null;
            const fontSize = Math.hypot(first.item.transform[0], first.item.transform[1]) || 10;
            const str = parts.map(p => p.item.str).join("");
            const edges = parts.flatMap(({ item }, i) => {
                const own = characterEdges(item.str, item.width, fontSize, glyphWidths.get(item.fontName), measureChar(fontSize), repeats.get(item));
                return (i === parts.length - 1 ? own : own.slice(0, -1)).map(x => x + item.transform[4] - first.item.transform[4]);
            });
            return { str, edges, fontSize, from: offset - first.start, start: first.start, isSplit: parts.length > 1, x: first.item.transform[4], y: first.item.transform[5] };
        };
        for (const { offset, numStsPtrn, precomputedRescaled, canBeZero, sectionName } of placedTargets) {
            const word = numberAt(patternText, offset);
            if (!word) continue;
            const isDigits = /^\d/.test(word);
            const measured = measureWord(offset, word.length);
            if (!measured) continue;
            // Digits in one piece are already done.
            if (isDigits && (!measured.isSplit || word !== String(numStsPtrn) || !(precomputedRescaled > 0 || canBeZero))) continue;
            const { str, edges, fontSize, from, start, x, y } = measured;
            // A longer word than there's room for goes in as digits.
            const spelled = isDigits ? String(precomputedRescaled) : toNumberWordLike(precomputedRescaled, word);
            const text = font.widthOfTextAtSize(spelled, fontSize) <= 1.2 * (edges[from + word.length]! - edges[from]!) ? spelled : String(precomputedRescaled);
            const layout = layoutStamp(str, from, from + word.length, edges, x, y, fontSize, font.widthOfTextAtSize(text, fontSize));
            // Letters like "y" hang lower than digits do.
            if (!isDigits) {
                layout.cover.y -= 0.06 * fontSize;
                layout.cover.height += 0.06 * fontSize;
            }
            candidates.push({ layout, baselineY: y, stsRescaled: text });
            stamps.push({
                page: pageIndex,
                text: str,
                originalNumber: word,
                rescaledNumber: precomputedRescaled,
                sectionName,
                type: "placed",
                x: layout.textX + (stampDx || 0),
                y,
                fontSize: layout.fontSize,
                offset: start,
                numberOffset: offset
            });
        }
        // The "s" of "times" is covered, with nothing in its place.
        for (const offset of extraLetters) {
            const measured = measureWord(offset, 1);
            if (!measured) continue;
            const { str, edges, fontSize, from, x, y } = measured;
            candidates.push({ layout: layoutStamp(str, from, from + 1, edges, x, y, fontSize, 0), baselineY: y, stsRescaled: "" });
        }

        // Second pass: hide every old number, then draw every new one, so a
        // box can't cover a new number beside it. `stampDx` is an optional
        // manual nudge, for cases where the placement is still slightly off.
        for (const { layout } of candidates) {
            currentPage.drawRectangle({ ...layout.cover, color: rgb(1, 1, 1) });
        }
        for (const { layout, baselineY, stsRescaled } of candidates) {
            currentPage.drawText(String(stsRescaled), { x: layout.textX + (stampDx || 0), y: baselineY, size: layout.fontSize, font, color: rgb(1, 0, 0) });
        }

        const textBoxes = textContent.items.map(item => {
            const hasStr = "str" in item;
            return {
                x: hasStr ? item.transform?.[4] ?? 0 : 0,
                y: hasStr ? item.transform?.[5] ?? 0 : 0,
                width: hasStr && item.str.trim() ? item.width : 0,
                size: hasStr ? Math.hypot(item.transform?.[0] ?? 0, item.transform?.[1] ?? 0) || 10 : 10
            };
        });
        for (const note of notes) {
            const index = textContent.items.findIndex((item, i) => {
                const start = pageItemInfos[i]?.offset ?? -1;
                return "str" in item && start >= 0 && note.offset >= start && note.offset < start + item.str.length;
            });
            const anchor = textBoxes[index];
            if (!anchor) continue;
            const size = Math.max(7, 0.9 * anchor.size);
            const width = font.widthOfTextAtSize(note.text, size);
            const edges = currentPage.getCropBox();
            const spot = placeNote(anchor, textBoxes, width, size)
                ?? (note.needed ? placeInMargin(textBoxes, width, size, edges.y, edges.y + edges.height) : null);
            if (!spot) continue;
            currentPage.drawText(note.text, { ...spot, size, font, color: rgb(1, 0, 0) });
            stampedNotes.push({ page: pageIndex, text: note.text, offset: note.offset });
            // So the next note by the same number goes somewhere else.
            textBoxes.push({ ...spot, width, size });
        }
    }

    const isMissingNote = notes.some(note => note.needed && !note.noRetry && !stampedNotes.some(stamped => stamped.offset === note.offset && stamped.text === note.text));
    if (isMissingNote && !keepAllRows) return stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, patternResults, true);
    // In a stretch that was worked out as a whole, a number that isn't placed was
    // left alone on purpose, unless it didn't add up. One that was placed should
    // have been stamped.
    const placedOffsets = new Set(placedTargets.map((target: Target) => target.offset));
    const isKept = (offset: number) => !placedOffsets.has(offset) && !leftAsPrinted.includes(offset) && settled.some(({ start, end }) => offset >= start && offset < end);
    const patternGauge = { sts: Number(patternResults.stitches_per_4in), rows: Number(patternResults.rows_per_4in) };
    const knitterGauge = { sts: knitterGaugeSts, rows: knitterGaugeRow };
    const missed = findMissedNumbers(matchContext, new Set(stamps.map(stamp => stamp.numberOffset)), patternGauge, knitterGauge, isKept)
        ?.map(number => {
            const section = sectionList[fullRanges.find(([, range]) => range.start >= 0 && number.offset >= range.start && number.offset < range.end)?.[0] ?? -1];
            return {
                ...number,
                suggestion: keepSuggestion(number, section),
                page: pageTextInfoArrays.findLastIndex(items => items.some(item => item.offset >= 0 && item.offset <= number.offset)) + 1,
                sectionName: section?.name ?? ""
            };
        }) ?? null;
    const words = wordsAround(matchContext);
    const changes = [...new Map(stamps.map(stamp => [stamp.numberOffset, stamp])).values()]
        .sort((a, b) => a.numberOffset - b.numberOffset)
        .map(({ sectionName, page, originalNumber, rescaledNumber, numberOffset }) => {
            const { text, textIndex } = words(numberOffset, originalNumber);
            return { section: sectionName, page, was: originalNumber, now: String(rescaledNumber), words: text, at: textIndex };
        });
    return { pdfBytes: await pdfDoc.save(), stamps, notes: stampedNotes, missed, changes };
}
