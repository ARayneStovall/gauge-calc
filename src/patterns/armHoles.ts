import type { SectionRanges, Target, WorkingSection } from "../types.js";
import { rescaleCount } from "../rules/rescale.js";
import type { MatchContext } from "../rules/matchRules.js";
import { SIZE_LIST, fixedTarget, isPrintedInRange, printedNumbers, uniquePairs } from "../pipeline/printedNumbers.js";
// Openings worked into a round and cast back on ("Knit 4, CO 12, Knit 40, CO
// 12, Knit 4"), as in the Edinburgh Seamless Dog Sweater: two arm holes with
// the start of the round between them, then one harness hole in the middle of
// the back. Every part has to add up to the round, so they're worked out from
// it together.
export interface ArmHoles {
    round: number;
    // Stitches from each end of the round to the nearer hole.
    side: number;
    // Bound off and cast on again for each arm.
    hole: number;
    // Between the two holes, across the back.
    back: number;
}

export function addsUp(h: ArmHoles): boolean {
    return Object.values(h).every(n => Number.isInteger(n) && n > 0) && 2 * h.side + 2 * h.hole + h.back === h.round;
}

// Sides and holes go to the nearest stitch and the back takes the rest. Null if
// that leaves no back, or no stitch to knit before the increase at each hole.
export function rescaleArmHoles(h: ArmHoles, newRound: number, patternSts: number, knitterSts: number): ArmHoles | null {
    if (!addsUp(h) || !(patternSts > 0 && knitterSts > 0)) return null;
    const side = Math.round(h.side * knitterSts / patternSts);
    const hole = Math.round(h.hole * knitterSts / patternSts);
    const rescaled = { round: newRound, side, hole, back: newRound - 2 * side - 2 * hole };
    return side > 1 && addsUp(rescaled) ? rescaled : null;
}

// The round that binds the holes off starts with one stitch fewer, since the
// increase before each hole makes the last one.
export function knitBeforeFirstHole(h: ArmHoles): number {
    return h.side - 1;
}

// "Knit to the last 17 sts": the second hole, the stitches after it, and the
// two that the increase and decrease beside it use up.
export function lastStitchesBeforeSecondHole(h: ArmHoles): number {
    return h.hole + knitBeforeFirstHole(h) + 2;
}

// Stitches to a hole of a fixed width in the middle of the back.
export function knitToCenterHole(round: number, width: number): number {
    return Math.floor((round - width) / 2);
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
