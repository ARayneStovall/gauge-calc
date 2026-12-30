// Checks how many rows a section's stitch pattern takes against what the
// pattern prints. The LLM doesn't always get it right: for K1, P1 rib, which is
// the same every round, it says 2 about as often as 1, and then 6 rows of it
// become 8 instead of 7.

import { isAcceptableMatch, type MatchContext } from "./matchRules.js";
import { NUMBER_WORD, readNumber } from "./numberWords.js";
import type { Gauge } from "../types.js";

export interface RepeatedRows {
    before: number;
    repeated: number;
    times: number;
}

export function rescaleTimes({ before, repeated, times }: RepeatedRows, pattern: Gauge, knitter: Gauge): number {
    const rows = (before + repeated * times) * knitter.rows / pattern.rows;
    return Math.max(1, Math.round((rows - before) / repeated));
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

// Rib named with its stitches, each knit column as wide as the purl ones: "in rib
// stitch (k1, p1)". Anything else before "rib" could make it one that isn't the
// same every round, like broken or twisted rib.
const PLAIN_RIB = String.raw`\b(?:in|of|work|working|the|established)\s+(?:(?:the|established|plain|regular|\d\s*x\s*\d)\s+)*rib(?:bing)?(?:\s+(?:stitch|st|pattern))*\s*[([]\s*k\s?(\d)\s*,\s*p\s?\1\s*[)\]]`;
// Only these words can come between the rib and how long it goes on, so that
// "in rib [k2, p2]. Change to the lace chart and work 24 rounds" isn't rib.
const RIB_THEN_COUNT = new RegExp(String.raw`${PLAIN_RIB}[\s.,;]*(?:(?:continue|work|working|in|this|the|rib|ribbing|stitch|pattern|as|established|straight|for|until|a|total|of|another)[\s.,;]+)*$`, "i");
const COUNT_THEN_RIB = new RegExp(String.raw`^[\s)\]]*(?:rounds?|rnds?)\s+${PLAIN_RIB}`, "i");
// What a size list has to be followed by to be a row count, or a count of repeats.
const ROWS = /^[\s)\]]*(?:(?:more|total)\s+)?(?:rows?|rounds?|rnds?)\b/i;
const TIMES = /^[\s)\]]*(?:more\s+)?times\b/i;
const ROUNDS = /^[\s)\]]*(?:rounds?|rnds?)\b/i;

// Something other than plain rib or plain knitting, with rows of its own to repeat.
const STITCH_PATTERN_REGEX = /\b(?:charts?|lace|cables?|motifs?|garter|seed|moss|eyelets?|mesh|brioche|broken|slipped)\b/i;

// The rows in a repeat, given a section's row count and the LLM's answer.
export function checkRowMultiple(rowCount: number, multiple: number, range: { start: number; end: number } | undefined, context: MatchContext): number {
    if (!range || range.start < 0 || !(rowCount > 1 && multiple > 1)) return multiple;
    const { patternText, slots } = context;
    const numberText = String(rowCount);
    let hasStitchPattern = false, previousEnd = range.start;
    let fromRib: number | undefined, fromRows: number | undefined, fromTimes: number | undefined;
    for (let at = patternText.indexOf(numberText, range.start); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
        if (!isAcceptableMatch(context, at, numberText, "rows")) continue;
        const slot = slots.get(at);
        const start = slot?.listStart ?? at;
        const end = slot?.listEnd ?? at + numberText.length;
        const before = patternText.slice(Math.max(range.start, start - 120), start);
        const after = patternText.slice(end, Math.min(range.end, end + 80));
        const sinceLast = patternText.slice(Math.max(previousEnd, start - 120), start);
        previousEnd = end;
        // Worked in rounds, every round of plain rib is the same. Flat, it has a
        // right and a wrong side. The same count can also be for a chart after
        // it, whose repeat matters more.
        if (ROUNDS.test(after) && (RIB_THEN_COUNT.test(before) || COUNT_THEN_RIB.test(after))) {
            fromRib = 1;
            continue;
        }
        // Every size ends at the same point of the repeat, so their counts are
        // whole repeats apart: "5 (5) 6 (6) 7 (7) rows" can't be 2-row repeats.
        // A list of anything else, like stitches, says nothing about the rows.
        const sizes = slot ? [...patternText.slice(start, end).matchAll(/\d+/g)].map(m => Number(m[0])) : [];
        const fits = sizes.reduce((repeat, size) => gcd(repeat, Math.abs(size - rowCount)), multiple);
        if (ROWS.test(after)) {
            fromRows ??= fits;
            const instruction = sinceLast + numberText + /^[^.;]*/.exec(after)![0];
            hasStitchPattern ||= STITCH_PATTERN_REGEX.test(instruction) || (/\bpattern\b/i.test(instruction) && !/\brib/i.test(instruction));
        }
        else if (TIMES.test(after) || /\btotal\s+of\s+$/i.test(before)) fromTimes ??= fits; // A page break can come before "times".
    }
    if (fromRib !== undefined && !hasStitchPattern) return fromRib;
    return fromRows ?? fromTimes ?? multiple;
}

// "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total)": the rounds
// are worked once and then `times` more, so the total is a whole number of
// repeats.
export interface TotalledRepeat {
    times: { offset: number; value: number };
    total: { offset: number; value: number };
    // Rows in one repeat.
    rows: number;
}

const TOTALLED_REPEAT_REGEX = new RegExp(String.raw`(?<![\d.])\b(\d+|${NUMBER_WORD})\s+(?:more|additional|further)\s+(?:ti|\uFFFD)mes?\s*[([]\s*(\d+)\s+(?:rows|rounds|rnds)\s+(?:in\s+)?total\s*[)\]]`, "dgi");

// Only where the printed numbers agree, and the count isn't one of a size list.
export function findTotalledRepeats({ patternText, slots }: Pick<MatchContext, "patternText" | "slots">): TotalledRepeat[] {
    return [...patternText.matchAll(TOTALLED_REPEAT_REGEX)].flatMap(match => {
        const [, count, printedTotal] = match;
        const offset = match.indices![1]![0];
        const value = readNumber(count!);
        const total = Number(printedTotal);
        const rows = total / (value + 1);
        if (!(value >= 1) || !Number.isInteger(rows) || rows < 1 || slots.has(offset)) return [];
        return [{ times: { offset, value }, total: { offset: match.indices![2]![0], value: total }, rows }];
    });
}

// Where the total was stamped with a new number, the count that gives it. A total
// that isn't whole repeats is moved to the nearest one, with at least one repeat
// after the first.
export function settleTotalledRepeats(repeats: TotalledRepeat[], stamped: Map<number, number>, fixes: Map<number, number>): Map<number, number> {
    const settled = new Map(fixes);
    for (const { times, total, rows } of repeats) {
        const now = stamped.get(total.offset);
        if (now === undefined || now === total.value) continue;
        const whole = rows * Math.max(2, Math.round(now / rows));
        if (whole !== now) settled.set(total.offset, whole);
        settled.set(times.offset, whole / rows - 1);
    }
    return settled;
}
