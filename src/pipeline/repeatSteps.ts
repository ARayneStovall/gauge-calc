import type { SectionRanges } from "../types.js";
import type { Gauge } from "../patterns/placements.js";
import { STITCH_UNIT_REGEX, type MatchContext } from "../rules/matchRules.js";
import { fullSizeLists, type SizeList } from "./loneTotals.js";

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
// the three nothing else worked out is worked out from the other two, and the
// page is stamped again with it (see stampPattern()).

// A step with no repeats ("There are now a total of 408 sts", 12 more than
// the 396 before it) has `repeats` null and perRepeat 0.
export interface RepeatStep {
    start: SizeList;
    repeats: SizeList | null;
    total: SizeList;
    perRepeat: number;
    k: number;
}

// "7 (8) times", "6 (7) more times", "another 16 (18) times".
const TIMES_AFTER = /^[\s)\]]*(?:(?:more|additional|further|extra)\s+)?(?:ti|\uFFFD)mes?\b/i;
// A start: "Cast on 44 (48) sts", "CO 80 (84)", "pick up 60 (64)".
const START_BEFORE = /\b(?:co|cast\s+on|pick\s+up(?:\s+and\s+knit)?|pu)\s*$/i;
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
const TOTAL_BEFORE = /(?:\b(?:now|total\s+of|have)|=)\s*(?:a\s+total\s+of\s+)?$/i;
// What makes a total a fixed number more than the one before it.
const FIXED_CHANGE = new RegExp(`${SHAPING_BEFORE.source}|\\b(?:cast\\s+on|co|bind\\s+off|bo)\\s+\\d`, "i");
// How far apart a total and the one before it are.
const FIXED_WITHIN = 1200;
// The most stitches a fixed step adds or takes away.
const MOST_FIXED = 16;
// Sizes a relation has to hold in, so it isn't chance.
const FEWEST_SIZES = 4;
// The most stitches one repeat can add or take away.
const MOST_PER_REPEAT = 40;

const isStitchCount = (text: string, list: SizeList) =>
    STITCH_UNIT_REGEX.test(text.slice(list.end, list.end + 20)) || START_BEFORE.test(text.slice(Math.max(0, list.start - 25), list.start));
const sameValues = (a: SizeList, b: SizeList) => a.values.every((v, i) => v === b.values[i]);

// The k and perRepeat that make total = start + k + perRepeat * repeats in
// every size that has all three, or null. The k is at most two repeats' worth:
// a round worked before the repeats, or one after, not a different count.
function fit(start: SizeList, repeats: SizeList, total: SizeList): { perRepeat: number; k: number } | null {
    const sizes = total.values.flatMap((t, i) => {
        const s = start.values[i], r = repeats.values[i];
        return t === null || s === null || s === undefined || r === null || r === undefined ? [] : [{ t, s, r }];
    });
    if (sizes.length < FEWEST_SIZES || new Set(sizes.map(({ r }) => r)).size < 2) return null;
    // The multiplier two sizes with different repeats give: there's only one.
    const a = sizes[0]!, b = sizes.find(({ r }) => r !== a.r)!;
    const perRepeat = (b.t - b.s - (a.t - a.s)) / (b.r - a.r);
    if (!Number.isInteger(perRepeat) || perRepeat === 0 || Math.abs(perRepeat) > MOST_PER_REPEAT) return null;
    const ks = new Set(sizes.map(({ t, s, r }) => t - s - perRepeat * r));
    if (ks.size !== 1) return null;
    const k = [...ks][0]!;
    return Math.abs(k) <= 2 * Math.abs(perRepeat) ? { perRepeat, k } : null;
}

// Every step the size lists show, in text order. A total is the first count
// after the repeats that one of the counts before them makes with them,
// before any other repeats; of those counts (in the repeats' own section, or
// not far before it), the one closest to it. And totals a fixed number more
// than the total before them, with only shaping or a cast-on between.
export function findRepeatSteps(context: MatchContext, ranges: SectionRanges, skipSections: Set<number> = new Set()): RepeatStep[] {
    const text = context.patternText;
    const lists = fullSizeLists(context);
    const sectionOf = (offset: number) => [...ranges].find(([, r]) => r.start >= 0 && offset >= r.start && offset < r.end)?.[0];
    const isRepeats = (list: SizeList) => TIMES_AFTER.test(text.slice(list.end, list.end + 30));
    const steps: RepeatStep[] = [];
    const isTotal = (list: SizeList) => STITCH_UNIT_REGEX.test(text.slice(list.end, list.end + 20)) && TOTAL_BEFORE.test(text.slice(Math.max(0, list.start - 40), list.start));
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
        if (ks.size === 1 && k !== 0 && Math.abs(k) <= MOST_FIXED && differences.length >= FEWEST_SIZES) steps.push({ start: before, repeats: null, total, perRepeat: 0, k });
    });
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
            steps.push({ start: found.start, repeats, total, ...found.relation! });
            return;
        }
    });
    return steps.sort((a, b) => a.total.start - b.total.start);
}

const own = (text: string, list: SizeList) => Number(/^\d+/.exec(text.slice(list.own))![0]);

// The new numbers that make each step add up, given what was stamped: the
// offset of every number stamped, and its new count. `fixes`: what earlier
// passes worked out, which count as stamped. Steps are worked out in order,
// so one that starts from another's total starts from its new one.
// - Repeats and total stamped: the start is the total less the repeats.
// - Start or total stamped: the repeats are what takes the start to the total;
//   where no whole number does, the nearest that does, and the total with them.
//   A total nothing stamped goes as near its gauge's count as the repeats take it.
// - Repeats alone: the total is where they take the start.
// `locked`: parts of a part list, which are split to add up to its total (see
// partCounts.ts): they count as set, and only the repeats can change to fit
// them, where a whole number does. `canReach`: whether a count can be the
// given one, as a part list's parts have to add up to it.
export function fixRepeatSteps(context: MatchContext, steps: RepeatStep[], stamped: Map<number, number>, fixes: Map<number, number>, pattern: Gauge, knitter: Gauge, locked: Set<number> = new Set(), canReach: (offset: number, total: number) => boolean = () => true): Map<number, number> {
    const text = context.patternText;
    const result = new Map(fixes);
    const isSet = (list: SizeList) => result.has(list.own) || stamped.has(list.own) || locked.has(list.own);
    const canSet = (list: SizeList) => !locked.has(list.own);
    const value = (list: SizeList) => result.get(list.own) ?? stamped.get(list.own) ?? own(text, list);
    // A start worked back from its total, only where it's no other step's
    // total (which that step has settled: changing it would undo that), and
    // where a part list it heads can be split to it.
    const totals = new Set(steps.map(step => step.total.own));
    const canWorkBack = (list: SizeList, to: number) => to > 0 && canSet(list) && !totals.has(list.own) && canReach(list.own, to);
    for (const { start, repeats, total, perRepeat: b, k } of steps) {
        const a = value(start), t = value(total);
        if (!repeats) {
            // The total follows the count before it; with that one as
            // printed, the other way round.
            if (t === a + k) continue;
            if (isSet(start) && canSet(total) && canReach(total.own, a + k)) result.set(total.own, a + k);
            else if (!isSet(start) && isSet(total) && canWorkBack(start, t - k)) result.set(start.own, t - k);
            continue;
        }
        const r = value(repeats);
        if (t === a + k + b * r) continue;
        // At least one repeat, or none where a size has none.
        const fewest = Math.min(1, ...repeats.values.filter((v): v is number => v !== null));
        if (isSet(repeats) && isSet(total) && !isSet(start)) {
            const newStart = t - k - b * r;
            if (canWorkBack(start, newStart)) result.set(start.own, newStart);
            continue;
        }
        if (isSet(start) || isSet(total)) {
            // The total it's aiming for.
            const aim = isSet(total) ? t : own(text, total) * knitter.sts / pattern.sts;
            // The repeats that take it nearest, of those that make a total
            // its parts can add up to. Not one further than a repeat from
            // where it was stamped.
            const nearest = Math.round((aim - a - k) / b);
            const found = [0, -1, 1, -2, 2].map(d => nearest + d)
                .map(newRepeats => ({ newRepeats, newTotal: a + k + b * newRepeats }))
                .sort((x, y) => Math.abs(x.newTotal - aim) - Math.abs(y.newTotal - aim))
                .find(({ newRepeats, newTotal }) => newRepeats >= fewest && newTotal > 0
                    && (newTotal === t || canSet(total)) && !(isSet(total) && Math.abs(newTotal - t) > Math.abs(b))
                    && (newTotal === t || canReach(total.own, newTotal)));
            if (!found) continue;
            if (found.newRepeats !== r) result.set(repeats.own, found.newRepeats);
            if (found.newTotal !== t) result.set(total.own, found.newTotal);
            continue;
        }
        // Only the repeats were stamped.
        const newTotal = a + k + b * r;
        if (newTotal > 0 && canSet(total) && canReach(total.own, newTotal)) result.set(total.own, newTotal);
    }
    return result;
}
