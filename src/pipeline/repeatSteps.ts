import type { SectionRanges } from "../types.js";
import { FEWEST_SIZES, countOf, fitSteps, fullSizeLists, isStitchCount, isTimes, sameValues, type Fit, type SizeList, type StepsLink } from "../rules/links.js";
import { STITCH_UNIT_REGEX, type MatchContext } from "../rules/matchRules.js";

// A count, some repeats that change it, and the total they make: "Cast on 72
// (80) sts ... Work Rows 1-4 a total of 18 (20) times ... There are now 396
// (440) sts". Each of the three can be stamped by something different (a
// part list, the shaping, a section's count), or not at all, and rounded on
// its own they stop adding up: 296 became 320, "7 times" stayed, and 352
// became 386, which no whole number of 8-stitch repeats reaches.
//
// As with lone totals (see loneTotals.ts), the pattern's own size lists say
// how the three are related: total = start + k + perRepeat * repeats, with the
// same k and perRepeat in every size. Once everything is stamped, whichever of
// the three nothing else worked out is worked out from the other two (see
// settleLinks()), and the page is stamped again with it (see stampPattern()).
// This file only finds them.

// Repeats of rows that increase or decrease, not of plain rows or a chart.
const SHAPING_BEFORE = /\b(?:m1\w*|make\s+(?:one|inc(?:r\w*)?)|inc(?:s|r\w*|['’]?d)?|dec(?:s|r\w*|['’]?d)?|kfb|pfb|\w*tog\w*|ssk|ssp|skp|increased|decreased)\b/i;
// Short rows: how many are worked isn't rescaled here. Looked for in the rows
// repeated, from the first row's heading where there is one.
const FIRST_ROW = /\b(?:row|rnd|round)\s*1\s*(?:\([^)]{0,10}\)\s*)?:/gi;
const SHORT_ROWS = /\b(?:short[\s-]rows?|ds|mds|w&t|wrap(?:\s+and\s+turn)?|gsr|turn)\b/i;
// How far back the rows a repeat count repeats are looked for.
const REPEATED_ROWS = 250;
// How far after the repeats the total they make is printed.
const TOTAL_WITHIN = 250;
// How far before the repeats the count they start from is printed.
const START_WITHIN = 1600;
// A count worded as the total so far: "There are now (a total of) 408 sts",
// "= 352 sts", "you should have 58 sts".
// A size list can open with a bracket: "= (32) 35 (41) sts".
const TOTAL_BEFORE = /(?:\b(?:now|total\s+of|have)|=)\s*(?:a\s+total\s+of\s+)?[([]?\s*$/i;
// Or as the stitches set aside: "Place the 41 sts on hold".
const HELD_AFTER = /^[\s)\]]*(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\s+on(?:to)?\s+(?:a\s+)?(?:holder|hold)\b/i;
// What makes a total a fixed number more than the one before it.
const FIXED_CHANGE = new RegExp(`${SHAPING_BEFORE.source}|\\b(?:cast\\s+on|co|bind\\s+off|bo)\\s+\\d`, "i");
// How far apart a total and the one before it are.
const FIXED_WITHIN = 1200;
// The most stitches a fixed step adds or takes away.
const MOST_FIXED = 16;
// What's left after a change the pattern states: "3 sts bound off, 30 (37)
// sts rem".
const LEFT_AFTER = /^[\s)\]]*(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\s+rem(?:ain(?:s|ing)?)?\b/i;
const CHANGE_BEFORE = /(?<![\d.])(\d+)\s+(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\s+(?:bound\s+off|dec(?:['’]?d|reased))\s*[,;]\s*[([]?\s*$/i;
// The count it was made from can name its part: "33 (40) Left Front sts".
const NAMED_AFTER = /^[\s)\]]*(?:(?!(?:rows?|rnds?|rounds?|times)\b)[a-z][a-z'’-]*\s+){0,3}(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\b/i;
// Repeats in between: their number can be rescaled, and the change stated
// would no longer be the change made.
const REPEATED = /\b(?:(?:ti|\uFFFD)mes?|once|twice|thrice)\b/i;
// The rows its repeats make, said after them: "a total of 7 (8, 9) times. This
// is 14 (16, 18) rounds", "25 times, so you have worked 50 rows".
export interface SaidRows {
    offset: number;
    value: number;
    // value = fixed + perTime * the repeat count.
    perTime: number;
    fixed: number;
    times: { offset: number; value: number };
}

const ROWS_AFTER = /^[\s)\]]*(?:rows|rounds|rnds)\b/i;
const MADE_BEFORE = /(?:\bthis\s+is|\bthat(?:\s+is|['’]s)|\byou(?:\s+will|['’]ll)?\s+have(?:\s+now)?\s+(?:worked|completed|knit(?:ted)?)|=)\s*(?:a\s+total\s+of\s+)?[([]?\s*$/i;
// More rows or repeats asked for between the two, which the total counts too:
// "Work 2 more rounds", "then once more". Not a place, as in "after Round 2".
const WORKED_BETWEEN = /(?:\d[\])]?|\b(?:one|two|three|four|five|six))\s*(?:more\s+|additional\s+)?(?:rows?|rounds?|rnds?|times)\b|\b(?:once|twice)\b/i;
// How far after its repeat count the rows are said.
const ROWS_WITHIN = 80;

export function findSaidRows(context: MatchContext): SaidRows[] {
    const text = context.patternText;
    const lists = fullSizeLists(context);
    return lists.flatMap((total, i): SaidRows[] => {
        const repeats = lists[i - 1];
        if (!repeats || total.start - repeats.end > ROWS_WITHIN || !isTimes(text, repeats)) return [];
        const between = text.slice(repeats.end, total.start);
        if (!ROWS_AFTER.test(text.slice(total.end, total.end + 20)) || !MADE_BEFORE.test(between) || WORKED_BETWEEN.test(between)) return [];
        const fit = fitSteps(total, null, repeats);
        // The same rows every repeat, and at most one repeat's worth more.
        if (!fit || fit.perTime <= 0 || (fit.fixed !== 0 && fit.fixed !== fit.perTime)) return [];
        const { offset, value } = countOf(context, total);
        const { offset: at, value: printed } = countOf(context, repeats);
        return [{ offset, value, perTime: fit.perTime, fixed: fit.fixed, times: { offset: at, value: printed } }];
    });
}

// The two change together or not at all: each row total follows its repeat
// count as it now is. Where that leaves the total as printed, it's held, so
// nothing else stamps it and it's listed with the count.
export function settleSaidRows(rows: SaidRows[], stamped: Map<number, number>, fixes: Map<number, number>, held: Set<number>): { fixes: Map<number, number>; held: Set<number> } {
    const settled = new Map(fixes);
    const holding = new Set(held);
    for (const { offset, value, perTime, fixed, times } of rows) {
        const to = fixed + perTime * (fixes.get(times.offset) ?? stamped.get(times.offset) ?? times.value);
        const now = fixes.get(offset) ?? stamped.get(offset);
        if (to === value) {
            if (now !== undefined && now !== value) {
                holding.add(offset);
                settled.delete(offset);
            }
        }
        else {
            holding.delete(offset);
            if (now !== to) settled.set(offset, to);
        }
    }
    return { fixes: settled, held: holding };
}

// The step the three make in every size, or null. The fixed part is at most two
// repeats' worth: a round worked before the repeats, or one after, not a
// different count.
function fit(start: SizeList, repeats: SizeList, total: SizeList): Fit | null {
    const found = fitSteps(total, start, repeats);
    return found && Math.abs(found.fixed) <= 2 * Math.abs(found.perTime) ? found : null;
}

// A total the pattern states for its repeats: "rep these 7 (8, 9) more times
// - 14 (16, 18) sts dec'd", or "for a total of 34 (36) rows with raglan
// increases". It changes with the repeats, not with the gauge.
export interface SaidTotal {
    offset: number;
    value: number;
    // total = fixed + perTime * the repeat counts, added up.
    perTime: number;
    fixed: number;
    times: number[];
    // A running total adds to the one before it, at this offset.
    after?: number;
}

const SAID_AFTER = /^[\s)\]]*(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\s+(?:(?:have\s+been|were)\s+)?(?:dec(?:['’]?d|reased)|inc(?:['’]?d|reased))\b/i;
const ROW_TOTAL_AFTER = /^[\s)\]]*(?:rows?|rounds?|rnds?)(?:\/(?:rows?|rounds?|rnds?))?\s+(?:with|of)\s+((?:[a-z-]+\s+){0,2}(?:increases|decreases))\b/i;
// How far before a stated total its repeat counts are looked for, and how many
// it can add up ("16 more times, then 4 more times").
const SAID_WITHIN = 400;
const MOST_ADDED = 3;

// Stated totals that the repeat counts before them make in every size: the
// same number of stitches each repeat, and at most one repeat's worth more (a
// round worked before them). Fewest repeat counts first.
export function findSaidTotals(context: MatchContext, ranges: SectionRanges, skipSections: Set<number> = new Set()): SaidTotal[] {
    const text = context.patternText;
    const lists = fullSizeLists(context);
    const sectionOf = (offset: number) => [...ranges].find(([, r]) => r.start >= 0 && offset >= r.start && offset < r.end)?.[0];
    return lists.flatMap((total, i): SaidTotal[] => {
        const kind = [SAID_AFTER, ROW_TOTAL_AFTER].find(after => after.test(text.slice(total.end, total.end + 50)));
        if (!kind) return [];
        const section = sectionOf(total.own);
        if (section !== undefined && skipSections.has(section)) return [];
        // Not repeats an earlier total of the same kind has already counted.
        const earlier = lists.slice(0, i).filter(l => kind.test(text.slice(l.end, l.end + 50))).at(-1);
        const repeats = lists.slice(0, i).filter(l => l.start >= (earlier?.end ?? 0) && total.start - l.end <= SAID_WITHIN && sectionOf(l.own) === section && isTimes(text, l)).slice(-MOST_ADDED);
        // Rows can be counted from the start of the section's shaping: "now 40
        // rows", after 36 and then 3 more repeats. Tried before the repeats alone.
        // Only rows of the same thing: not decrease rows on top of increase rows.
        const counting = (l: SizeList) => ROW_TOTAL_AFTER.exec(text.slice(l.end, l.end + 50))?.[1]!.toLowerCase().replace(/\s+/g, " ");
        const running = kind === ROW_TOTAL_AFTER && earlier && sectionOf(earlier.own) === section && counting(earlier) === counting(total) ? earlier : undefined;
        for (const from of running ? [running, undefined] : [undefined]) {
            const difference = total.values.map((value, size) => {
                const base = from ? from.values[size] : 0;
                return value === null || base === null || base === undefined ? null : value - base;
            });
            for (let n = 1; n <= repeats.length; n++) {
                const added = repeats.slice(-n);
                const sum = total.values.map((_, size) => added.reduce<number | null>((s, l) => s === null || l.values[size] === null ? null : s + l.values[size]!, 0));
                const fit = fitSteps({ values: difference }, null, { values: sum });
                if (!fit || fit.perTime <= 0 || (fit.fixed !== 0 && fit.fixed !== fit.perTime)) continue;
                return [{ offset: total.own, value: countOf(context, total).value, perTime: fit.perTime, fixed: fit.fixed, times: added.map(l => l.own), ...from && { after: from.own } }];
            }
        }
        return [];
    });
}

// `fixes` with each stated total worked out from its repeat counts as they now
// are. Left alone unless every one of them was stamped.
export function settleSaidTotals(totals: SaidTotal[], stamped: Map<number, number>, fixes: Map<number, number>): Map<number, number> {
    const settled = new Map(fixes);
    // In text order, so a running total's one before is settled first. Where
    // that one is a total of repeats and wasn't worked out, neither is this,
    // whatever number it was stamped with.
    const stated = new Set(totals.map(total => total.offset));
    for (const { offset, perTime, fixed, times, after } of totals) {
        const counts = times.map(at => fixes.get(at) ?? stamped.get(at));
        const base = after === undefined ? 0 : settled.get(after) ?? (stated.has(after) ? undefined : stamped.get(after));
        if (base === undefined || counts.some(count => count === undefined)) continue;
        const to = base + fixed + perTime * counts.reduce<number>((sum, count) => sum + count!, 0);
        if (to > 0) settled.set(offset, to);
    }
    return settled;
}

// Every step the size lists show, in text order. A total is the first count
// after the repeats that one of the counts before them makes with them,
// before any other repeats; of those counts (in the repeats' own section, or
// not far before it), the one closest to it. And totals a fixed number more
// than the total before them, with only shaping or a cast-on between
// ("There are now a total of 408 sts", 12 more than the 396 before it). And
// what's left after a stated change, from the nearest count that many more.
//
// A passage printed again, as for a second front, with the same repeats and
// total in every size, is a step from the same count as the first one, however
// far back that is.
export function findRepeatSteps(context: MatchContext, ranges: SectionRanges, skipSections: Set<number> = new Set()): StepsLink[] {
    const text = context.patternText;
    const lists = fullSizeLists(context);
    const sectionOf = (offset: number) => [...ranges].find(([, r]) => r.start >= 0 && offset >= r.start && offset < r.end)?.[0];
    const isRepeats = (list: SizeList) => isTimes(text, list);
    const steps: StepsLink[] = [];
    const add = (start: SizeList, repeats: SizeList | null, total: SizeList, { perTime, fixed }: Pick<Fit, "perTime" | "fixed">, forward = false) =>
        steps.push({ kind: "steps", start: countOf(context, start), times: repeats && countOf(context, repeats), perTime, end: countOf(context, total), fixed, ...forward && { forward } });
    const isTotal = (list: SizeList) => STITCH_UNIT_REGEX.test(text.slice(list.end, list.end + 20))
        && (TOTAL_BEFORE.test(text.slice(Math.max(0, list.start - 40), list.start)) || HELD_AFTER.test(text.slice(list.end, list.end + 40)));
    lists.forEach((total, i) => {
        if (!isTotal(total)) return;
        const section = sectionOf(total.own);
        if (section !== undefined && skipSections.has(section)) return;
        const before = lists.slice(0, i).reverse().find(l => isTotal(l) || isRepeats(l));
        if (!before || isRepeats(before) || total.start - before.end > FIXED_WITHIN || sectionOf(before.own) !== section) return;
        if (!FIXED_CHANGE.test(text.slice(before.end, total.start))) return;
        // In the sizes that have both: as many as a relation needs.
        const differences = total.values.flatMap((t, s) => t === null || before.values[s] === null || before.values[s] === undefined ? [] : [t - before.values[s]!]);
        const ks = new Set(differences);
        const k = [...ks][0]!;
        if (ks.size === 1 && k !== 0 && Math.abs(k) <= MOST_FIXED && differences.length >= FEWEST_SIZES) add(before, null, total, { perTime: 0, fixed: k });
    });
    const linked: Array<{ start: SizeList; repeats: SizeList; total: SizeList }> = [];
    const link = (start: SizeList, repeats: SizeList, total: SizeList, relation: Fit) => {
        add(start, repeats, total, relation);
        linked.push({ start, repeats, total });
    };
    lists.forEach((repeats, i) => {
        if (!isRepeats(repeats) || new Set(repeats.values).size < 2) return;
        const repeated = text.slice(Math.max(0, repeats.start - REPEATED_ROWS), repeats.start);
        const firstRow = [...repeated.matchAll(FIRST_ROW)].at(-1)?.index ?? 0;
        if (!SHAPING_BEFORE.test(repeated) || SHORT_ROWS.test(repeated.slice(firstRow))) return;
        const section = sectionOf(repeats.own);
        if (section !== undefined && skipSections.has(section)) return;
        const nextRepeats = lists.slice(i + 1).find(isRepeats)?.start ?? Infinity;
        const totals = lists.slice(i + 1).filter(l => l.start - repeats.end <= TOTAL_WITHIN && l.start < nextRepeats && sectionOf(l.own) === section && isStitchCount(text, l));
        const starts = lists.slice(0, i).reverse().filter(l => (repeats.start - l.end <= START_WITHIN || (section !== undefined && sectionOf(l.own) === section)) && isStitchCount(text, l));
        for (const total of totals) {
            const found = starts.map(start => ({ start, relation: sameValues(start, total) ? null : fit(start, repeats, total) })).find(({ relation }) => relation);
            if (!found) continue;
            link(found.start, repeats, total, found.relation!);
            return;
        }
        for (const total of totals) {
            const first = linked.find(step => sameValues(step.repeats, repeats) && sameValues(step.total, total));
            const relation = first && fit(first.start, repeats, total);
            if (!relation) continue;
            link(first.start, repeats, total, relation);
            return;
        }
    });
    lists.forEach((left, i) => {
        if (!LEFT_AFTER.test(text.slice(left.end, left.end + 30))) return;
        const said = CHANGE_BEFORE.exec(text.slice(Math.max(0, left.start - 50), left.start));
        const section = sectionOf(left.own);
        if (!said || (section !== undefined && skipSections.has(section)) || steps.some(step => step.end.offset === left.own)) return;
        const change = Number(said[1]);
        // Often under an earlier heading, so not only in the same section.
        const from = lists.slice(0, i).reverse().find(l => {
            if (left.start - l.end > START_WITHIN || !(isStitchCount(text, l) || NAMED_AFTER.test(text.slice(l.end, l.end + 40)))) return false;
            const differences = left.values.flatMap((v, s) => v === null || l.values[s] === null || l.values[s] === undefined ? [] : [l.values[s]! - v]);
            return differences.length >= FEWEST_SIZES && differences.every(d => d === change);
        });
        if (from && !REPEATED.test(text.slice(from.end, left.start))) add(from, null, left, { perTime: 0, fixed: -change }, true);
    });
    return steps.sort((a, b) => a.end.offset - b.end.offset);
}
