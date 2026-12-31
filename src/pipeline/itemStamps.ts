import type { SectionRanges, Target } from "../types.js";
import { ordinal, rescaleCount } from "../rules/rescale.js";
import { type MatchContext, findAcceptableNumberIndex, isMoreTimes } from "../rules/matchRules.js";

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
    if (!range || range.start < 0 || !(itemOffset + str.length > range.start && itemOffset < range.end)) return -1;
    // A section can begin partway along a line, and only the numbers from there
    // on are its own. It keeps the rest of a line it ends partway along: the
    // next section can be quoting the total this one ends on.
    return findAcceptableNumberIndex(str, itemOffset, numberText, target.type, context, Math.max(0, range.start - itemOffset));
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
    for (const target of [...targets.filter(t => t.first), ...targets.filter(t => !t.first && !isPlainCount(t)), ...targets.filter(t => !t.first && isPlainCount(t))]) {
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
