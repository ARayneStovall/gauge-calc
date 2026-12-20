// Checks how many rows a section's stitch pattern takes against what the
// pattern prints. The LLM doesn't always get it right: for K1, P1 rib, which is
// the same every round, it says 2 about as often as 1, and then 6 rows of it
// become 8 instead of 7.

import { isAcceptableMatch, type MatchContext } from "./matchRules.js";
import { NUMBER_WORD, readNumber } from "./numberWords.js";
import { rescaleCount } from "./rescale.js";
import type { Gauge, PlacedCount } from "../types.js";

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

const SPELLED_REPEAT_REGEX = new RegExp(String.raw`\brepeat\s+(round|rnd|row)s?\s+(\d+)(?:\s*(?:and|to|&|-|–)\s*(?:(?:round|rnd|row)\s+)?(\d+))?\s+(${NUMBER_WORD})\s+more\s+(?:ti|\uFFFD)me(s)\s*\(\s*(\d+)\s+(?:rounds|rnds|rows)\s+total\s*\)`, "dgi");

// The only words allowed in rounds that are rescaled by row gauge: plain knits and
// purls. There are too many ways to write a decrease or increase to list them
// ("k2tog", "knit 2 together", "slip, slip, knit"), and lace can't be told from
// shaping, so anything else leaves the repeat as it's printed.
const PLAIN_WORD_REGEX = /^(?:\d+|[kp]\d*|knit|purl|rounds?|rnds?|rows?|repeat|rep|from|to|the|and|across|around|all|last|remaining|end|sts?|stitch|stitches|times|rs|ws)$/i;

// "Knit to last 5 (6, 7) sts." with nothing to do with those 5: short rows, even
// where the pattern doesn't say to turn. Not "purl last 5 sts", which works them.
const STITCHES = String.raw`\d+(?:\s*\([\d\s,]*\)(?:\s*\d+)?)*\s*(?:sts?|stitch(?:es)?)?`;
const STOPS_SHORT_REGEX = new RegExp(String.raw`\bto\s+(?:the\s+)?(?:(?:last|remaining)\s+${STITCHES}|${STITCHES}\s+from\s+(?:the\s+)?end)\s*(?:[.;:)\]]|$|,?\s*(?:rounds?|rnds?|rows?)\b)`, "i");

function isPlainKnitting(instructions: string): boolean {
    const words = instructions.replace(/�/g, "ti").split(/[\s*:;,.()[\]–—-]+/).filter(Boolean);
    return words.every(word => PLAIN_WORD_REGEX.test(word)) && !STOPS_SHORT_REGEX.test(instructions.replace(/\uFFFD/g, "ti"));
}

export interface SpelledRepeat {
    // Where the line starts.
    offset: number;
    // Where the rounds it repeats are written out, or -1 if they aren't.
    repeatsFrom: number;
    // The word and the total, and what they become.
    word: PlacedCount;
    total: PlacedCount;
    // The "s" to take off "times" when it becomes one more time.
    extraS?: number;
    // False if the line is better left as it's printed, total and all.
    canChange: boolean;
}

// "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total)": the word and
// the total have to agree, so they change together or not at all. They're left
// alone if the pattern's own numbers don't agree, in a gauge swatch, and where
// the rounds repeated aren't written out or aren't plain knits and purls.
export function findSpelledRepeats(patternText: string, pattern: Gauge, knitter: Gauge): SpelledRepeat[] {
    return [...patternText.matchAll(SPELLED_REPEAT_REGEX)].map(match => {
        const [line, unit, first, last, printed, , printedTotal] = match;
        const rounds = last ? Number(last) - Number(first) + 1 : 1;
        const more = readNumber(printed!);
        const total = Number(printedTotal);
        const addsUp = rounds > 0 && total === rounds * (more + 1);
        // Rows have a right and a wrong side, so an even total stays even and an
        // odd one odd.
        const isFlat = /row/i.test(unit!) || /\brows\s+total/i.test(line);
        const multiple = isFlat && rounds % 2 === 1 ? 2 * rounds : rounds;
        // At least one repeat after the first, or the line makes no sense.
        const fewest = total % multiple === 0 ? 2 * rounds : 3 * rounds;
        const newTotal = addsUp && pattern.rows > 0 && knitter.rows > 0 ? Math.max(fewest, rescaleCount(pattern.rows, knitter.rows, total, multiple, "repeat", "rows")) : 0;

        const newMore = newTotal / rounds - 1;

        // The rounds being repeated, from the last time the first one is written
        // out ("Round 1: ...") and not only mentioned ("work as for Round 1").
        // Without that, there's no telling what they are.
        const before = patternText.slice(0, match.index);
        const label = [...before.matchAll(new RegExp(String.raw`(?<!\b(?:as|for|of|like|in|work|repeat)\s+)\b(?:round|rnd|row)s?\s+${first}\b[^:.;]{0,30}:`, "gi"))].at(-1);
        const repeated = label ? before.slice(label.index) : "";
        const hasLast = !last || new RegExp(String.raw`\b${last}\b[^:.;]{0,30}:`).test(repeated);
        const isSwatch = /\b(?:swatch|gauge|tension)\b/i.test(before.slice(-200));
        return {
            offset: match.index,
            repeatsFrom: label?.index ?? -1,
            word: { offset: match.indices![4]![0], from: more, to: newMore },
            total: { offset: match.indices![6]![0], from: total, to: newTotal },
            ...(newMore === 1 ? { extraS: match.indices![5]![0] } : {}),
            canChange: newTotal > 0 && label !== undefined && hasLast && isPlainKnitting(repeated) && !isSwatch,
        };
    });
}

// Where the pattern comes back to a repeat's total after it: "When 60 rounds have
// been worked", "Continue until 60 rounds are complete", "through Round 60". Not
// "work 60 rounds", which is another 60.
const REFERS_BACK_REGEX = /\b(?:when|once|after|these|those|all)\s+(?:(?:all|the|these|those|you|you\W?ve|have|worked|working|completed|completing|a|total|of)\s+)*$/i;
const CONTINUES_UNTIL_REGEX = /\b(?:continue|or)\s+(?:(?:in|this|way|manner|as|established|pattern|working|repeating|these|the|rounds|rnds|rows)\s+)*until\s+(?:(?:you|you\W?ve|have|worked|completed|all|a|total|of)\s+)*$/i;

export function findTotalMentions(total: PlacedCount, end: number, context: MatchContext): number[] {
    const numberText = String(total.from);
    const mentions: number[] = [];
    for (let at = context.patternText.indexOf(numberText, total.offset + numberText.length); at !== -1 && at < end; at = context.patternText.indexOf(numberText, at + 1)) {
        if (!isAcceptableMatch(context, at, numberText, "rows")) continue;
        const before = context.patternText.slice(Math.max(0, at - 80), at);
        const isRows = ROWS.test(context.patternText.slice(at + numberText.length, at + 40));
        // Other round numbers are labels, which aren't acceptable.
        const isRoundNumber = /\b(?:round|rnd|row)\s+$/i.test(before);
        if (isRoundNumber || (isRows && (REFERS_BACK_REGEX.test(before) || CONTINUES_UNTIL_REGEX.test(before)))) mentions.push(at);
        // Another count of the same size, so anything later could mean that one.
        else if (isRows) break;
    }
    return mentions;
}
