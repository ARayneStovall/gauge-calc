import { STITCH_UNIT_REGEX, type MatchContext } from "./matchRules.js";

// Links: how a pattern's numbers depend on each other, in one format whatever
// words they were found by, and the arithmetic that keeps them true. The
// stages find links (loneTotals.ts, repeatSteps.ts); nothing here reads an
// instruction beyond the unit after a number.

// A size list with a number for every size.
export interface SizeList {
    start: number;
    end: number;
    // By size, null for a placeholder.
    values: Array<number | null>;
    // Where the knitter's number is.
    own: number;
}

// One number in a link: where the knitter's is printed, and what it says.
export interface Count {
    offset: number;
    value: number;
    all: Array<number | null>;
}

// end = start + fixed + perTime * times. `fixed` is stitches that don't follow
// the gauge. No times: the end is a fixed number from the start.
export interface StepsLink {
    kind: "steps";
    start: Count;
    times: Count | null;
    perTime: number;
    end: Count;
    fixed: number;
}

// Sizes a link has to hold in, so it isn't chance.
export const FEWEST_SIZES = 4;
// The most stitches one repeat can add or take away.
const MOST_PER_TIME = 40;

// "7 (8, 9) times", "10 (10) 11 more times", "a total of 16 times".
const TIMES_AFTER = /^[\s)\]]*(?:(?:more|additional|further|extra)\s+)?(?:ti|\uFFFD)mes?\b/i;
// A start: "Cast on 44 (48) sts", "CO 80 (84)", "pick up 60 (64)".
const START_BEFORE = /\b(?:co|cast\s+on|pick\s+up(?:\s+and\s+knit)?|pu)\s*$/i;

export const isTimes = (text: string, list: SizeList) => TIMES_AFTER.test(text.slice(list.end, list.end + 30));
export const isStitchCount = (text: string, list: SizeList) =>
    STITCH_UNIT_REGEX.test(text.slice(list.end, list.end + 20)) || START_BEFORE.test(text.slice(Math.max(0, list.start - 25), list.start));
export const sameValues = (a: SizeList, b: SizeList) => a.values.every((v, i) => v === b.values[i]);

// Every size list of counts with a place for every size, in text order. Not
// lengths ("10.5 (12)"), or a list with a placeholder in the knitter's place.
export function fullSizeLists(context: MatchContext): SizeList[] {
    const { resolved, patternText } = context;
    if (!resolved) return [];
    const lists = new Map<number, SizeList>();
    const lengths = new Set<number>();
    for (const [offset, slot] of context.slots) {
        if (slot.length !== resolved.totalSizes) continue;
        let list = lists.get(slot.listStart);
        if (!list) lists.set(slot.listStart, list = { start: slot.listStart, end: slot.listEnd, values: Array(slot.length).fill(null), own: -1 });
        const printed = /^\d+(?:\.\d+)?/.exec(patternText.slice(offset))![0];
        if (printed.includes(".")) lengths.add(slot.listStart);
        list.values[slot.slot - 1] = Number(printed);
        if (slot.slot === resolved.position) list.own = offset;
    }
    return [...lists.values()].filter(list => list.own >= 0 && !lengths.has(list.start)).sort((a, b) => a.start - b.start);
}

export const countOf = (context: MatchContext, list: SizeList): Count =>
    ({ offset: list.own, value: list.values[context.resolved!.position - 1]!, all: list.values });

export interface Fit { perTime: number; perExtra: number; fixed: number }

// The multipliers that make end - start - perTime * times - perExtra * extra
// the same in every size that has all four, or null. At least FEWEST_SIZES
// sizes. Times that are the same in every size fit with any multiplier, so
// they aren't times here (the start-only link covers them).
export function fitSteps(end: SizeList, start: SizeList | null, times: SizeList | null, extra: SizeList | null = null): Fit | null {
    const sizes = end.values.flatMap((e, i) => {
        const s = start ? start.values[i] : 0;
        const t = times ? times.values[i] : 0;
        const x = extra ? extra.values[i] : 0;
        return e === null || s === null || s === undefined || t === null || t === undefined || x === null || x === undefined ? [] : [{ e, s, t, x }];
    });
    if (sizes.length < FEWEST_SIZES) return null;
    if (times && new Set(sizes.map(({ t }) => t)).size === 1) return null;
    if (extra && new Set(sizes.map(({ x }) => x)).size === 1) return null;
    const perTimes = times ? [...Array(2 * MOST_PER_TIME + 1).keys()].map(i => i - MOST_PER_TIME).filter(b => b !== 0) : [0];
    for (const perTime of perTimes) {
        const left = sizes.map(({ e, s, t, x }) => ({ k: e - s - perTime * t, x }));
        // The extra's multiplier is the one two sizes with different extras
        // give: there's only one.
        let perExtra = 0;
        if (extra) {
            const a = left[0]!, b = left.find(({ x }) => x !== a.x)!;
            perExtra = (b.k - a.k) / (b.x - a.x);
            if (!Number.isInteger(perExtra) || perExtra === 0 || Math.abs(perExtra) > MOST_PER_TIME) continue;
        }
        const fixed = new Set(left.map(({ k, x }) => k - perExtra * x));
        if (fixed.size === 1) return { perTime, perExtra, fixed: [...fixed][0]! };
    }
    return null;
}

// The times that take a start nearest to the end aimed for, and the end they
// make: at least once, or none where a size has none. One that keeps to a
// stitch pattern's repeat (`multiple`) comes first, where it's within a repeat
// of the aim. `allowed`: whether an end can be used.
export function solveSteps(link: Pick<StepsLink, "times" | "perTime" | "fixed"> & { end: { value: number } }, start: number, aim: number, multiple = 1, allowed: (end: number) => boolean = () => true): { times: number; end: number } | null {
    const base = start + link.fixed;
    if (!link.times) return base > 0 && allowed(base) ? { times: 0, end: base } : null;
    const fewest = Math.min(1, ...link.times.all.filter((v): v is number => v !== null));
    const nearest = Math.round((aim - base) / link.perTime);
    let best: { times: number; end: number; fits: boolean; off: number } | null = null;
    for (let times = nearest - multiple - 2; times <= nearest + multiple + 2; times++) {
        const end = base + link.perTime * times;
        if (times < fewest || end <= 0 || !allowed(end)) continue;
        const off = Math.abs(end - aim);
        const fits = (end - link.end.value) % multiple === 0 && off <= multiple;
        if (!best || (fits && !best.fits) || (fits === best.fits && off < best.off)) best = { times, end, fits, off };
    }
    return best && { times: best.times, end: best.end };
}

export interface Settled {
    // What was stamped, by offset.
    stamped: Map<number, number>;
    // What earlier passes worked out, which count as stamped.
    fixes: Map<number, number>;
    // Knitter's stitches to the pattern's.
    ratio: number;
    // Parts of a part list, which are split to add up to its total (see
    // partCounts.ts): they count as set, and only the times can change to fit
    // them, where a whole number does.
    locked?: Set<number>;
    // Whether a count can be the given one, as a part list's parts have to add
    // up to it.
    canReach?: (offset: number, count: number) => boolean;
}

// The new numbers that make each link hold, given what was stamped. Links are
// worked out in order, so one that starts from another's end starts from its
// new one.
// - Times and end stamped: the start is the end less the times.
// - Start or end stamped: the times are what takes the start to the end; where
//   no whole number does, the nearest that does, and the end with them. An end
//   nothing stamped goes as near its gauge's count as the times take it.
// - Times alone: the end is where they take the start.
export function settleLinks(links: StepsLink[], { stamped, fixes, ratio, locked = new Set(), canReach = () => true }: Settled): Map<number, number> {
    const result = new Map(fixes);
    const isSet = ({ offset }: Count) => result.has(offset) || stamped.has(offset) || locked.has(offset);
    const valueOf = ({ offset, value }: Count) => result.get(offset) ?? stamped.get(offset) ?? value;
    const canBe = ({ offset }: Count, to: number) => to > 0 && !locked.has(offset) && canReach(offset, to);
    // A start worked back from its end, only where it's no other link's end
    // (which that link has settled: changing it would undo that).
    const ends = new Set(links.map(link => link.end.offset));
    const canWorkBack = (count: Count, to: number) => !ends.has(count.offset) && canBe(count, to);
    for (const link of links) {
        const { start, times, end, perTime, fixed } = link;
        const from = valueOf(start), to = valueOf(end), repeats = times ? valueOf(times) : 0;
        const reached = from + fixed + perTime * repeats;
        if (to === reached) continue;
        if (!isSet(start) && isSet(end) && (!times || isSet(times))) {
            const newStart = to - fixed - perTime * repeats;
            if (canWorkBack(start, newStart)) result.set(start.offset, newStart);
        } else if (times && (isSet(start) || isSet(end))) {
            // Not one further than a repeat from where the end was stamped.
            const found = solveSteps(link, from, isSet(end) ? to : end.value * ratio, 1, count =>
                count === to || (canBe(end, count) && !(isSet(end) && Math.abs(count - to) > Math.abs(perTime))));
            if (!found) continue;
            if (found.times !== repeats) result.set(times.offset, found.times);
            if (found.end !== to) result.set(end.offset, found.end);
        } else if (canBe(end, reached)) result.set(end.offset, reached);
    }
    return result;
}
