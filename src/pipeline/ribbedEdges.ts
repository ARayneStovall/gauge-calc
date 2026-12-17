import type { SectionRanges, WorkingSection } from "../types.js";
import { rescaleCount } from "../rules/rescale.js";
import type { Gauge } from "../patterns/heelTurn.js";
import type { MatchContext } from "../rules/matchRules.js";
import { SIZE_LIST, printedNumbers } from "./printedNumbers.js";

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
