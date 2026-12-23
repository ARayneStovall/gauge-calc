import type { Range, SectionRanges, Target, WorkingSection } from "../types.js";
import { rescaleCount } from "../rules/rescale.js";
import { type HeelTurn, extraTurnCenter, extraTurnHeel, flapRows, gussetFromHeel, rescaleHeelTurn, turnRepeats, turnStyle, unworkedStitches } from "../rules/techniques/heel.js";
import type { Gauge } from "../types.js";
import { rescaleToeEnd, toeRounds } from "../rules/techniques/toe.js";
import type { MatchContext } from "../rules/matchRules.js";
import { fixedTarget, isPrintedInRange, printedNumbers, uniquePairs } from "./printedNumbers.js";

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
        // printed totals can be wrong: one sock's two largest sizes say 86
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
