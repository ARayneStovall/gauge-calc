// Whether a stamp that isn't what its key says still fits the pattern's own
// sums. The keys were written by hand and have mistakes, and often more than
// one number is knittable, so a difference from the key isn't always an error.
// Works from the printed text alone, not from what the stamping code found.

import type { MatchContext } from "../rules/matchRules.js";
import { collectSizeLists, FEWEST_SIZES, findRelations, type SizeList } from "../rules/relations.js";
import { isRatio } from "../rules/rescale.js";

// The sum of each number times its multiplier is the constant, in every size.
export interface Sum {
    terms: { list: SizeList; coefficient: number }[];
    constant: number;
    // The constant is printed too, or there is none, so it stays as it is.
    exact: boolean;
}

// fits: makes at least one sum and breaks none. breaks: a sum it's in doesn't
// add up. unknown: no sum says anything about it.
export type Verdict = "fits" | "breaks" | "unknown";

const MOST_PARTS = 8;
// Furthest apart two parts in a list, and a list and its total, can be.
const BETWEEN_PARTS = 120;
const TO_TOTAL = 800;
// Stitches a constant can be off by from rounding.
const ROUNDING = 2;
// How far from its size at the new gauge a number can be, as a share and in stitches.
const SIZE_SLACK = 0.1;

const varies = (list: SizeList) => new Set(list.values).size >= 3;

// Lists of parts that make a total printed nearby: "30 (34) front, 12 (14)
// each sleeve, 2 raglan sts" and "56 (64) sts". Parts count once or twice.
export function findPartSums(context: MatchContext): Sum[] {
    const sizes = context.resolved?.totalSizes ?? 0;
    if (sizes < FEWEST_SIZES) return [];
    const text = context.patternText;
    const lists = collectSizeLists(context).filter(l => l.values.length === sizes && l.values.every(v => v !== null && Number.isInteger(v)) && varies(l));
    const endOf = (list: SizeList) => Math.max(...list.offsets.map(o => o!));
    const sums: Sum[] = [];
    for (let first = 0; first < lists.length; first++) {
        for (let last = first + 1; last < lists.length && last - first < MOST_PARTS; last++) {
            if (lists[last]!.start - endOf(lists[last - 1]!) > BETWEEN_PARTS) break;
            const parts = lists.slice(first, last + 1);
            // Two parts are covered by findRelations, unless there's no constant.
            const start = parts[0]!.start, end = endOf(parts.at(-1)!);
            const plain = [...text.slice(start, end + 60).matchAll(/(?<![\d.])\d+(?![\d.])/g)]
                .filter(m => !context.slots.has(start + m.index)).map(m => Number(m[0])).filter(v => v > 0 && v <= 20);
            // What the numbers that are the same in every size can add.
            const constants = new Set([0]);
            for (const v of plain.slice(0, 6)) for (const c of [...constants]) { constants.add(c + v); constants.add(c + 2 * v); }
            const totals = lists.filter(l => !parts.includes(l) && Math.min(Math.abs(l.start - end), Math.abs(start - l.start)) <= TO_TOTAL);
            for (const total of totals) {
                for (let doubled = 0; doubled < 2 ** parts.length; doubled++) {
                    const weight = (i: number) => doubled & (1 << i) ? 2 : 1;
                    const left = (k: number) => total.values[k]! - parts.reduce((sum, part, i) => sum + weight(i) * part.values[k]!, 0);
                    const constant = left(0);
                    if (!constants.has(constant)) continue;
                    if (total.values.every((_, k) => left(k) === constant)) {
                        sums.push({ constant, exact: true, terms: [{ list: total, coefficient: 1 }, ...parts.map((list, i) => ({ list, coefficient: -weight(i) }))] });
                    }
                }
            }
        }
    }
    return sums;
}

export function findSums(context: MatchContext): Sum[] {
    const related = findRelations(context).map(({ terms, constant }) => ({ constant, exact: constant === 0, terms: terms.map(({ list, coefficient }) => ({ list, coefficient })) }));
    return [...related, ...findPartSums(context)];
}

// What the sums say about one number. `ratios` are the knitter's gauge over the
// pattern's, for stitches and rows; `newValue` is what's stamped at a place.
export function checkSums(sums: Sum[], position: number, ratios: { sts: number; rows: number }, offset: number, newValue: (offset: number) => number | undefined): Verdict {
    const k = position - 1;
    let made = 0;
    for (const { terms, constant, exact } of sums) {
        if (!terms.some(({ list }) => list.offsets[k] === offset)) continue;
        const total = terms.reduce((sum, { list, coefficient }) => sum + coefficient * (newValue(list.offsets[k]!) ?? list.values[k]!), 0);
        const scaled = constant * ratios.sts;
        const moves = Math.abs(scaled - constant) > ROUNDING;
        // A constant that isn't printed might stay or be rescaled. A sum
        // that needs a guess about which doesn't count for the stamp.
        if (total === constant) { if (exact || !moves) made++; }
        else if (exact || Math.abs(total - scaled) > ROUNDING) return "breaks";
    }
    if (!made) return "unknown";
    // Numbers can agree with each other and all be the wrong size.
    const own = sums.flatMap(s => s.terms).find(({ list }) => list.offsets[k] === offset)!.list.values[k]!;
    const value = newValue(offset) ?? own;
    const slack = (size: number) => Math.max(ROUNDING, size * SIZE_SLACK);
    // A pattern with no row gauge has no ratio for rows.
    const usable = [ratios.sts, ratios.rows].filter(isRatio);
    if (!usable.length) return "unknown";
    const low = own * Math.min(...usable), high = own * Math.max(...usable);
    return value >= low - slack(low) && value <= high + slack(high) ? "fits" : "unknown";
}
