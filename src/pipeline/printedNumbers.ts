import type { Range, WorkingSection } from "../types.js";
import { type MatchContext, isAcceptableMatch } from "../rules/matchRules.js";

// Where a number is first printed in a section's range, in a spot the stamper
// would accept for that type.
export function findPrintedOffset(value: number, type: string, range: Range | undefined, context: MatchContext, from = range?.start ?? 0): number | undefined {
    return findPrintedOffsets(value, type, range, context, from)[0];
}

export function findPrintedOffsets(value: number, type: string, range: Range | undefined, context: MatchContext, from = range?.start ?? 0): number[] {
    if (!range || !Number.isFinite(value) || value <= 1) return [];
    const { patternText } = context;
    const numberText = String(value);
    const found: number[] = [];
    for (let at = patternText.indexOf(numberText, Math.max(range.start, from)); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
        if (isAcceptableMatch(context, at, numberText, type)) found.push(at);
    }
    return found;
}

// How far after the plain rounds "Work these 7 rounds" can be.
export const REPEAT_REACH = 120;

// Whether a number is printed somewhere in a section's range, in a spot the
// stamper would accept for that type.
export function isPrintedInRange(value: number, type: string, range: Range | undefined, context: MatchContext): boolean {
    if (!range || !Number.isFinite(value) || value <= 1) return false;
    const { patternText } = context;
    const numberText = String(value);
    for (let at = patternText.indexOf(numberText, range.start); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
        if (isAcceptableMatch(context, at, numberText, type)) return true;
    }
    return false;
}

// A target whose new value is already worked out.
export function fixedTarget(sections: WorkingSection[], sectionIndex: number, original: number, value: number, type: string) {
    return {
        ptrnCnt: 0,
        knitterCnt: 0,
        numStsPtrn: original,
        repeatMultiple: 1,
        sectionName: sections[sectionIndex]?.name ?? "",
        sectionIndex,
        type,
        precomputedRescaled: value
    };
}

// Every number in a section's range that the stamper would accept for a type.
export function printedNumbers(type: string, range: Range | undefined, context: MatchContext): number[] {
    if (!range) return [];
    return [...context.patternText.slice(range.start, range.end).matchAll(/\d+/g)]
        .filter(m => isAcceptableMatch(context, range.start + m.index, m[0], type))
        .map(m => Number(m[0]));
}

// "Knit 3 (3) 4 (4), CO 10 (11) 12 (14) Sts, Knit 28 (34) 40 (44), CO ...", and
// the later "Knit 25 (29) 34 (38), CO 4" for a hole every size makes the same.
export const SIZE_LIST = String.raw`(\d+(?:[\s,()]+\d+)+\)?)`;
// Numbers are found on the page by value, so two that print the same but
// rescale differently can't be told apart. Null if there are any.
export function uniquePairs(pairs: Array<[number, number]>): Array<[number, number]> | null {
    const byOriginal = new Map<number, number>();
    for (const [original, value] of pairs) {
        const known = byOriginal.get(original);
        if (known !== undefined && known !== value) return null;
        byOriginal.set(original, value);
    }
    return [...byOriginal];
}
