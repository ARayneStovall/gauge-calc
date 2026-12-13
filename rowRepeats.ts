// Checks how many rows a section's stitch pattern takes against what the
// pattern prints. The LLM doesn't always get it right: for K1, P1 rib, which is
// the same every round, it says 2 about as often as 1, and then 6 rows of it
// become 8 instead of 7.

import { isAcceptableMatch, type MatchContext } from "./matchRules.js";
import { NUMBER_WORD, readNumber } from "./numberWords.js";
import { rescaleCount } from "./rescale.js";
import type { Gauge, PlacedCount } from "./placements.js";

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

// Rib with each knit and purl column as wide as the other: "in rib stitch
// (k1, p1)". Worked in rounds, every round of it is the same.
const PLAIN_RIB_REGEX = /\brib\b[^.()[\]]{0,30}[([]\s*k\s?(\d)\s*,\s*p\s?\1\s*[)\]]/i;

// The rows in a repeat, given a section's row count and the LLM's answer.
export function checkRowMultiple(rowCount: number, multiple: number, range: { start: number; end: number } | undefined, context: MatchContext): number {
    if (!range || range.start < 0 || !(rowCount > 1 && multiple > 1)) return multiple;
    const { patternText, slots } = context;
    const numberText = String(rowCount);
    for (let at = patternText.indexOf(numberText, range.start); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
        if (!isAcceptableMatch(context, at, numberText, "rows")) continue;
        const slot = slots.get(at);
        const start = slot?.listStart ?? at;
        const end = slot?.listEnd ?? at + numberText.length;
        if (/^[\s)\]]*rounds?\b/i.test(patternText.slice(end)) && PLAIN_RIB_REGEX.test(patternText.slice(Math.max(range.start, start - 80), Math.min(range.end, end + 40)))) return 1;
        // Every size ends at the same point of the repeat, so their counts are
        // whole repeats apart: "5 (5) 6 (6) 7 (7) rows" can't be 2-row repeats.
        const sizes = slot ? [...patternText.slice(start, end).matchAll(/\d+/g)].map(m => Number(m[0])) : [];
        return sizes.reduce((repeat, size) => gcd(repeat, Math.abs(size - rowCount)), multiple);
    }
    return multiple;
}

const SPELLED_REPEAT_REGEX = new RegExp(String.raw`\brepeat\s+(?:rounds?|rows?)\s+(\d+)(?:\s*(?:and|to|&|-|–)\s*(\d+))?\s+(${NUMBER_WORD})\s+more\s+(?:ti|�)mes\s*\(\s*(\d+)\s+(?:rounds|rows)\s+total\s*\)`, "dgi");

// "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total)": the word and
// the total, which have to agree. Only where the pattern's own numbers do.
export function rescaleSpelledRepeats(patternText: string, pattern: Gauge, knitter: Gauge): PlacedCount[] {
    if (!(pattern.rows > 0 && knitter.rows > 0)) return [];
    return [...patternText.matchAll(SPELLED_REPEAT_REGEX)].flatMap(match => {
        const rounds = match[2] ? Number(match[2]) - Number(match[1]) + 1 : 1;
        const more = readNumber(match[3]!);
        const total = Number(match[4]);
        if (!(rounds > 0) || total !== rounds * (more + 1)) return [];
        // At least one repeat after the first, or the line makes no sense.
        const newTotal = Math.max(2 * rounds, rescaleCount(pattern.rows, knitter.rows, total, rounds, "repeat", "rows"));
        return [
            { offset: match.indices![3]![0], from: more, to: newTotal / rounds - 1 },
            { offset: match.indices![4]![0], from: total, to: newTotal },
        ];
    });
}
