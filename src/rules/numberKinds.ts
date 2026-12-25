// Which numbers to ask the LLM about, and what its answers mean. Arithmetic
// can't tell a width in stitches from an edge stitch or a repeat count when no
// relation reaches it, so each number is marked in the text and labelled. The
// label only says what a number counts: every new value is worked out in code.
import { isKnittersSlot, type MatchContext } from "./matchRules.js";

// width: stitches that cover a width, so a finer gauge needs more of them.
// fixed: stitches that are as many at any gauge (edges, one round's increases).
export const KINDS = ["width", "fixed", "times", "rows", "measurement", "other"] as const;
export type Kind = typeof KINDS[number];

export interface Marked {
    // The pattern text with ⟦n⟧ after each number asked about.
    text: string;
    // Where number n is printed for the knitter's size.
    offsets: number[];
}

// The knitter's own value in each size list, and every whole number outside one.
export function markNumbers(context: MatchContext): Marked {
    const { patternText, slots } = context;
    const marks: Array<{ offset: number; end: number }> = [];
    for (const [offset, slot] of slots) {
        // After the list's closing bracket.
        const closing = /^[\])]*/.exec(patternText.slice(slot.listEnd, slot.listEnd + 3))![0].length;
        if (context.resolved && isKnittersSlot(context, slot)) marks.push({ offset, end: slot.listEnd + closing });
    }
    const lists = [...slots.values()];
    for (const match of patternText.matchAll(/(?<![\w.,])\d+(?![\w]|[.,]\d)/g)) {
        const at = match.index;
        if (!lists.some(l => at >= l.listStart && at < l.listEnd)) marks.push({ offset: at, end: at + match[0].length });
    }
    marks.sort((a, b) => a.end - b.end);

    let text = "", done = 0;
    marks.forEach(({ end }, n) => {
        text += `${patternText.slice(done, end)}⟦${n}⟧`;
        done = end;
    });
    return { text: text + patternText.slice(done), offsets: marks.map(m => m.offset) };
}
