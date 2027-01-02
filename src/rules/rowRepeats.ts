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

// Increases or decreases on every other round of a stretch worked "until 40 (42,
// 44) rounds have been completed", said just before or after: two rounds to a
// repeat. One round more or fewer would add or lose a shaping round.
const UNTIL = /\b(?:until|till?|for)\s+(?:a\s+total\s+of\s+)?$/i;
const WORKED = /^[\s)\]]*(?:rows?|rounds?|rnds?)\s+(?:have\s+been|are|were)\s+(?:worked|completed)\b/i;
const EVERY_OTHER = String.raw`\b(?:every|each|all)\s+(?:odd|other|second|2nd|alternate)(?:[- ]numbered)?\s+(?:rows?|rounds?|rnds?)\b`;
const SHAPES = String.raw`\b(?:increas|decreas|m1|raglan\s+shaping)`;
const SHAPED_EVERY_OTHER = new RegExp(`${EVERY_OTHER}[^.]*${SHAPES}|${SHAPES}[^.]*${EVERY_OTHER}`, "i");
const SAID_NEAR = 250;

function isShapedEveryOther(rowCount: number, range: { start: number; end: number }, context: MatchContext): boolean {
    const { patternText, slots } = context;
    for (const match of patternText.slice(range.start, range.end).matchAll(/(?<!\d)\d+(?!\d)/g)) {
        const at = range.start + match.index, slot = slots.get(at);
        if (Number(match[0]) !== rowCount || !slot || !isAcceptableMatch(context, at, match[0], "rows")) continue;
        const sizes = [...patternText.slice(slot.listStart, slot.listEnd).matchAll(/\d+/g)].map(m => Number(m[0]));
        // A repeat can end on either round, but on the same one in every size.
        if (sizes.length < 3 || sizes.some(size => (size - rowCount) % 2)) continue;
        if (!UNTIL.test(patternText.slice(Math.max(range.start, slot.listStart - 30), slot.listStart)) || !WORKED.test(patternText.slice(slot.listEnd, slot.listEnd + 40))) continue;
        if (SHAPED_EVERY_OTHER.test(patternText.slice(Math.max(range.start, slot.listStart - SAID_NEAR), Math.min(range.end, slot.listEnd + SAID_NEAR)))) return true;
    }
    return false;
}

// The rows in a repeat, given a section's row count and the LLM's answer.
export function checkRowMultiple(rowCount: number, multiple: number, range: { start: number; end: number } | undefined, context: MatchContext): number {
    const checked = checkPrintedMultiple(rowCount, multiple, range, context);
    return checked % 2 && range && range.start >= 0 && rowCount > 1 && isShapedEveryOther(rowCount, range, context) ? 2 * checked : checked;
}

function checkPrintedMultiple(rowCount: number, multiple: number, range: { start: number; end: number } | undefined, context: MatchContext): number {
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
    // Worked back and forth, so an even total stays even and an odd one odd.
    flat: boolean;
    // The "s" to take off "times" when it becomes one more time.
    extraS?: number | undefined;
    // Where the rows it repeats are written out, if they are.
    repeatsFrom?: number | undefined;
    // False unless those rows are plain knits and purls, outside a gauge swatch.
    plain: boolean;
    // Later places that come back to the total.
    mentions: number[];
}

const TOTALLED_REPEAT_REGEX = new RegExp(String.raw`(?<![\d.])\b(\d+|${NUMBER_WORD})\s+(?:more|additional|further)\s+(?:ti|\uFFFD)me(s)?\s*[([]\s*(\d+)\s+(rows|rounds|rnds)\s+(?:in\s+)?total\s*[)\]]`, "dgi");
// "Repeat Rounds 1 and 2", straight before the count.
const REPEATED_REGEX = /\brepeat\s+(round|rnd|row)s?\s+(\d+)(?:\s*(?:and|to|&|-|–)\s*(?:(?:round|rnd|row)\s+)?(\d+))?\s*$/i;

// The only words allowed in rows that are rescaled by row gauge: plain knits and
// purls. There are too many ways to write a decrease or increase to list them
// ("k2tog", "knit 2 together", "slip, slip, knit"), and lace can't be told from
// shaping, so anything else leaves the repeat as it's printed.
const PLAIN_WORD_REGEX = /^(?:\d+|[kp]\d*|knit|purl|rounds?|rnds?|rows?|repeat|rep|from|to|the|and|across|around|all|last|remaining|end|sts?|stitch|stitches|times|rs|ws)$/i;
// "Knit to last 5 (6, 7) sts." with nothing to do with those 5: short rows, even
// where the pattern doesn't say to turn. Not "purl last 5 sts", which works them.
const STITCHES = String.raw`\d+(?:\s*\([\d\s,]*\)(?:\s*\d+)?)*\s*(?:sts?|stitch(?:es)?)?`;
const STOPS_SHORT_REGEX = new RegExp(String.raw`\bto\s+(?:the\s+)?(?:(?:last|remaining)\s+${STITCHES}|${STITCHES}\s+from\s+(?:the\s+)?end)\s*(?:[.;:)\]]|$|,?\s*(?:rounds?|rnds?|rows?)\b)`, "i");

function isPlainKnitting(instructions: string): boolean {
    const words = instructions.replace(/\uFFFD/g, "ti").split(/[\s*:;,.()[\]–—-]+/).filter(Boolean);
    return words.every(word => PLAIN_WORD_REGEX.test(word)) && !STOPS_SHORT_REGEX.test(instructions.replace(/\uFFFD/g, "ti"));
}

// "Gauge: 24 sts ..." states the pattern's gauge: it doesn't open a swatch.
const GAUGE_STATEMENT_REGEX = /\b(?:gauge|tension)\s*:\s*(?=\d)/gi;
const SWATCH_REGEX = /\b(?:swatch|gauge|tension)\b/i;

// Only where the printed numbers agree, and the count isn't one of a size list.
export function findTotalledRepeats({ patternText, slots }: Pick<MatchContext, "patternText" | "slots">): TotalledRepeat[] {
    return [...patternText.matchAll(TOTALLED_REPEAT_REGEX)].flatMap(match => {
        const [, count, , printedTotal, totalUnit] = match;
        const offset = match.indices![1]![0];
        const value = readNumber(count!);
        const total = Number(printedTotal);
        const rows = total / (value + 1);
        if (!(value >= 1) || !Number.isInteger(rows) || rows < 1 || slots.has(offset)) return [];

        const before = patternText.slice(0, offset);
        const close = before.slice(-80);
        const named = REPEATED_REGEX.exec(close);
        const [, unit = "", first, last] = named ?? [];
        // The rows being repeated, from the last time the first one is written
        // out ("Round 1: ...") and not only mentioned ("work as for Round 1").
        const label = named ? [...before.matchAll(new RegExp(String.raw`(?<!\b(?:as|for|of|like|in|work|repeat)\s+)\b(?:round|rnd|row)s?\s+${first}\b[^:.;]{0,30}:`, "gi"))].at(-1) : undefined;
        const repeated = label ? before.slice(label.index, before.length - close.length + named!.index) : "";
        const isWrittenOut = label !== undefined && (!last || new RegExp(String.raw`\b${last}\b[^:.;]{0,30}:`).test(repeated))
            && rows === (last ? Number(last) - Number(first) + 1 : 1);
        const isSwatch = SWATCH_REGEX.test(before.slice(-200).replace(GAUGE_STATEMENT_REGEX, ""));
        return [{
            times: { offset, value }, total: { offset: match.indices![3]![0], value: total }, rows,
            flat: /row/i.test(unit) || /row/i.test(totalUnit!),
            extraS: match.indices![2]?.[0],
            repeatsFrom: label?.index,
            plain: isWrittenOut && isPlainKnitting(repeated) && !isSwatch,
            mentions: [],
        }];
    });
}

// Where the pattern comes back to a repeat's total after it: "When 60 rounds have
// been worked", "Continue until 60 rounds are complete", "through Round 60". Not
// "work 60 rounds", which is another 60.
const REFERS_BACK_REGEX = /\b(?:when|once|after|these|those|all)\s+(?:(?:all|the|these|those|you|you\W?ve|have|worked|working|completed|completing|a|total|of)\s+)*$/i;
const CONTINUES_UNTIL_REGEX = /\b(?:continue|or)\s+(?:(?:in|this|way|manner|as|established|pattern|working|repeating|these|the|rounds|rnds|rows)\s+)*until\s+(?:(?:you|you\W?ve|have|worked|completed|all|a|total|of)\s+)*$/i;

export function findTotalMentions(total: TotalledRepeat["total"], end: number, context: MatchContext): number[] {
    const numberText = String(total.value);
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

// The total printed as a row count before its repeat: "Work 60 rounds as
// follows". Where the repeat can't change, these mustn't either. The repeat
// before this one keeps its own total, the counts before that and its mentions.
export function findEarlierCounts({ times, total }: TotalledRepeat, start: number, context: MatchContext, previous?: TotalledRepeat & { mentions: number[] }): number[] {
    const numberText = String(total.value);
    const counts: number[] = [];
    const from = Math.max(start, previous ? previous.total.offset + String(previous.total.value).length : 0);
    for (let at = context.patternText.indexOf(numberText, from); at !== -1 && at < times.offset; at = context.patternText.indexOf(numberText, at + 1)) {
        if (previous?.mentions.includes(at)) continue;
        if (isAcceptableMatch(context, at, numberText, "rows") && ROWS.test(context.patternText.slice(at + numberText.length, at + 40))) counts.push(at);
    }
    return counts;
}

// Where the total was stamped with a new number, the count that gives it. A total
// that isn't whole repeats, or that would leave flat knitting on the other side,
// is moved to the nearest one that fits, with at least one repeat after the first.
export function settleTotalledRepeats(repeats: TotalledRepeat[], stamped: Map<number, number>, fixes: Map<number, number>): Map<number, number> {
    const settled = new Map(fixes);
    for (const { times, total, rows, flat, mentions } of repeats) {
        const now = stamped.get(total.offset);
        if (now === undefined || now === total.value) continue;
        const step = flat && rows % 2 === 1 ? 2 * rows : rows;
        const rest = total.value % step;
        const fewest = rest === 0 ? 2 * rows : 3 * rows;
        const whole = Math.max(fewest, rest + step * Math.round((now - rest) / step));
        for (const offset of [total.offset, ...mentions]) {
            if (whole !== now || stamped.get(offset) !== whole) settled.set(offset, whole);
        }
        settled.set(times.offset, whole / rows - 1);
    }
    return settled;
}
