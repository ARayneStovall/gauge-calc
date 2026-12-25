// Converts, by gauge alone, the numbers that say they are stitches and that no
// relation reaches (relations.ts), so the solver has nothing to say about them.
// Nothing is stamped from it yet.
import { findAcceptableNumberIndex, isKnittersSlot, ROW_UNIT_REGEX, STITCH_UNIT_REGEX, type MatchContext } from "./matchRules.js";
import { collectSizeLists, findRelations, KEY } from "./relations.js";
import { roundToValidCount } from "./rescale.js";
import type { Kind } from "./numberKinds.js";

// The pattern's own gauge ("GAUGE 21 sts x 28 rows") says what it was written
// at, so it stays.
const GAUGE_BEFORE = /\b(?:gauge|tension)\b[^.]{0,40}$/i;
const GAUGE_AFTER = /^\s*(?:sts?|stitches)\s*(?:&|and|x|×|,|\/)\s*\d+(?:\.\d+)?\s*(?:rows?|r\b|rounds?|rnds?)/i;

export interface StitchNumber { offset: number; from: number; to: number }

// `keepUpTo` leaves small numbers as printed: they are often edge, seam or
// stitch pattern stitches, which don't change with the gauge.
// `kinds`, by offset, is what the LLM says a number counts (numberKinds.ts): a
// width is converted with no unit beside it, and nothing else it names is.
export function stitchNumbers(context: MatchContext, ratio: number, multipleOf: (value: number) => number, keepUpTo = 0, kinds: Map<number, Kind> = new Map()): StitchNumber[] {
    if (!(ratio > 0)) return [];
    const { patternText, slots } = context;
    const tied = new Set(findRelations(context).flatMap(r => r.terms.map(t => KEY(t.values))));
    const tiedLists = new Set(collectSizeLists(context).filter(l => tied.has(l.values.join(","))).map(l => l.start));

    const found: StitchNumber[] = [];
    const convert = (offset: number, end: number) => {
        const text = /^\d+(?![\d.])/.exec(patternText.slice(offset, offset + 12))?.[0];
        const from = Number(text);
        if (!text || !(from > keepUpTo)) return;
        const kind = kinds.get(offset);
        const after = patternText.slice(end, end + 25);
        // A row or time printed beside it outweighs the label.
        if (kind ? kind !== "width" || ROW_UNIT_REGEX.test(after) : !STITCH_UNIT_REGEX.test(after)) return;
        if (GAUGE_BEFORE.test(patternText.slice(Math.max(0, offset - 60), offset)) || GAUGE_AFTER.test(patternText.slice(end, end + 40))) return;
        if (findAcceptableNumberIndex(text, offset, text, "stitches", context) !== 0) return;
        const multiple = Math.max(1, multipleOf(from));
        found.push({ offset, from, to: roundToValidCount(from * ratio, multiple, from % multiple, "stitches", "stitches") });
    };
    for (const [offset, slot] of slots) {
        if (context.resolved && isKnittersSlot(context, slot) && !tiedLists.has(slot.listStart)) convert(offset, slot.listEnd);
    }
    for (const match of patternText.matchAll(/(?<![\d.])\d+(?![\d.])/g)) {
        if (!slots.has(match.index)) convert(match.index, match.index + match[0].length);
    }
    return found.sort((a, b) => a.offset - b.offset);
}
