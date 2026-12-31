import { FEWEST_SIZES, countOf, fullSizeLists, sameValues, type SizeList, type SplitLink } from "./links.js";
import { WORKED_ROWS_REGEX, type MatchContext } from "./matchRules.js";

// Splits a pattern spells out as an instruction, with no part named:
//   "K51 (54, 57), pm, k90 (96, 102), pm, k51 (54, 57)" out of 192 (204, 216)
//   "[k2, p8 (8, 10), k2, PM, k22 (26, 28), PM] twice" out of 68 (76, 84)
//   "k3 (3, 4), p12 (14, 14), knit to end" out of 36 (40, 44)
// Counts worked one after another are a split where they add up to a count
// printed nearby in every size. A part's size list printed again nearby,
// as stitches to work, is the same count. Nothing here knows what the parts
// are for.
// partCounts.ts reads the lists that name their parts.

// Words before or after a number that make it stitches to work.
const WORKED_BEFORE = /\b(?:knit|purl|k|p|cast\s+(?:on|off)|co|bind\s+off|bo|next)\s*[([]?$/i;
// Rows, repeats or a length, whatever comes before: "knit 40 rows", "k 5 cm".
const NOT_STITCHES_AFTER = /^[\s)\]]*(?:times\b|cm\b|mm\b|inch(?:es)?\b|in\.|["”])/i;
// "55 sts", or with the part named first: "55 Neck sts", "46 Left Front sts".
const PART_WORD = String.raw`(?:neck|front|back|sleeve|shoulder|underarm|side|edge|cent(?:er|re)|middle|left|right)`;
const STITCHES_AFTER = new RegExp(String.raw`^[\s)\]]*(?:${PART_WORD}\s+){0,2}(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\b`, "i");
// "k2tog", "k1tbl": the name of a stitch, not a count.
const STITCH_NAME = /^\s?(?:tog|tbl)/i;
// What can stand between two parts: ordinary words for working stitches and
// saying where they are, and anything in brackets without a number.
const BETWEEN = new RegExp(String.raw`^(?:[\s,;:.()[\]&=*-]|\([^()\d]*\)|\b(?:sts?|s(?:ti|\uFFFD)tch(?:es)?|knit|purl|k|p|co|bo|cast|bind|on|off|pm|sm|place|slip|markers?|m|and|then|next|the|a|for|of|to|in|each|half|rib|front|back|neck|sleeve|shoulder|underarm|side|edge|rem(?:aining)?|cent(?:er|re)|middle|left|right)\b)*$`, "i");
const MOST_BETWEEN = 70;
// Where the total can be: in the last few steps, or just after the parts.
const TOTAL_BEFORE = 2500;
const TOTAL_AFTER = 120;
const MOST_PARTS = 14;
// How far off a part is still the same count.
const MENTIONED_WITHIN = 3000;
// "knit to end" straight after the last part: whatever is left.
const TO_END = /^[^.;:\d]{0,12}\b(?:knit|purl|k|p|work)\s+(?:to|until)\s+(?:the\s+)?end\b/i;
// The parts are worked twice: "[...] twice", "*..., repeat from * once more".
const OPENS_REPEAT = /[[*]\s*(?:knit|purl|k|p)?\s*$/i;
const TWICE = /^[\s)\],;.]*(?:(?:pm|sm|place\s+marker)[\s)\],;.]*)?(?:twice\b|2\s+times\b|rep(?:eat)?\s+from\s+\*\s+(?:once(?:\s+more)?\b|to\s+end\b))/i;

export function findSplits(context: MatchContext): SplitLink[] {
    const { patternText: text, resolved, slots } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES) return [];
    const lists = fullSizeLists(context).filter(list => list.values.every(value => value !== null));
    // A number outside any size list is the same in every size.
    const lone: SizeList[] = [...text.matchAll(/(?<![\d.])\d+(?![\d.]*\d)/g)].filter(m => !slots.has(m.index))
        .map(m => ({ start: m.index, end: m.index + m[0].length, own: m.index, values: Array(resolved.totalSizes).fill(Number(m[0])) }));
    const numbers = [...lists, ...lone].sort((a, b) => a.start - b.start);
    const isWorked = (n: SizeList) => !STITCH_NAME.test(text.slice(n.end, n.end + 5))
        && !NOT_STITCHES_AFTER.test(text.slice(n.end, n.end + 14)) && !WORKED_ROWS_REGEX.test(text.slice(n.end, n.end + 60))
        && (WORKED_BEFORE.test(text.slice(Math.max(0, n.start - 14), n.start)) || STITCHES_AFTER.test(text.slice(n.end, n.end + 30)));
    const varies = (n: SizeList) => new Set(n.values).size > 1;
    const follows = (a: SizeList, b: SizeList) => b.start - a.end <= MOST_BETWEEN && BETWEEN.test(text.slice(a.end, b.start));
    // The nearest count the parts add up to: a printed total just after them
    // first, then the last one before. Not a list with too few different
    // counts to tell it from chance.
    const totals = lists.filter(list => new Set(list.values).size >= 3);
    const sameAs = (a: SizeList) => (b: SizeList) => sameValues(a, b);
    const totalOf = (from: number, to: number, sums: number[]) => {
        const adds = (list: SizeList) => list.values.every((value, i) => value === sums[i]);
        return totals.find(list => list.start >= to && list.start - to <= TOTAL_AFTER && adds(list))
            ?? totals.findLast(list => list.end <= from && from - list.end <= TOTAL_BEFORE && adds(list));
    };

    const found: SplitLink[] = [];
    for (let i = 0; i < numbers.length; i++) {
        let best: { link: SplitLink; last: number } | null = null;
        for (let j = i; j < numbers.length && j - i < MOST_PARTS && isWorked(numbers[j]!) && (j === i || follows(numbers[j - 1]!, numbers[j]!)); j++) {
            const parts = numbers.slice(i, j + 1);
            if (parts.length < 2 || !parts.some(varies)) continue;
            const from = parts[0]!.start, to = parts.at(-1)!.end;
            const before = text.slice(Math.max(0, from - 12), from), after = text.slice(to, to + 60);
            // How often each part counts, and how often the parts are worked.
            const readings = [{ weights: parts.map(() => 1), copies: 1 }];
            if (OPENS_REPEAT.test(before) && TWICE.test(after)) readings.unshift({ weights: parts.map(() => 1), copies: 2 });
            // Side, middle, and the same side again to the end of the round,
            // or of half of it.
            if (parts.length === 2 && TO_END.test(after)) readings.push(...[1, 2].map(copies => ({ weights: [2, 1], copies })));
            for (const { weights, copies } of readings) {
                const sums = numbers[i]!.values.map((_, size) => copies * parts.reduce((sum, part, p) => sum + weights[p]! * part.values[size]!, 0));
                const total = totalOf(from, to, sums);
                if (!total) continue;
                best = { last: j, link: {
                    kind: "split", total: countOf(context, total), copies, mentions: [],
                    // Counts that are the same in every size as each other stay
                    // equal; one that never changes belongs to the stitch pattern.
                    parts: parts.map((part, p) => ({ offset: part.own, value: part.values[resolved.position - 1]!, parts: [part.values.join()], weight: weights[p]!, fixed: !varies(part) })),
                } };
                break;
            }
        }
        if (!best) continue;
        found.push(best.link);
        i = best.last;
    }
    // Not a number that's itself a part or a total, or one that two parts
    // printed alike could both be.
    const linked = new Set(found.flatMap(link => [link.total.offset, ...link.parts.map(part => part.offset)]));
    const parts = found.flatMap(link => link.parts.flatMap(part => {
        const list = part.fixed ? undefined : totals.find(l => l.own === part.offset);
        return list ? [{ link, list }] : [];
    }));
    for (const list of totals) {
        if (linked.has(list.own) || !isWorked(list)) continue;
        const of = parts.filter(part => sameAs(list)(part.list) && Math.abs(list.start - part.list.start) <= MENTIONED_WITHIN);
        const nearest = of.sort((a, b) => Math.abs(a.list.start - list.start) - Math.abs(b.list.start - list.start))[0];
        if (nearest) nearest.link.mentions.push({ ...countOf(context, list), of: nearest.list.own });
    }
    return found;
}
