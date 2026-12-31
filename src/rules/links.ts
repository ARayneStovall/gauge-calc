import { STITCH_UNIT_REGEX, type MatchContext } from "./matchRules.js";
import { integerRange } from "./solver.js";

// Links: how a pattern's numbers depend on each other, in one format whatever
// words they were found by, and the arithmetic that keeps them true. The
// stages find links (loneTotals.ts, repeatSteps.ts, partCounts.ts,
// underarm.ts, countRuns.ts); nothing here reads an instruction beyond the
// unit after a number.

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
    // Only worked from the start: what's left after a change doesn't say what
    // it was made from (see repeatSteps.ts).
    forward?: boolean;
}

// One number of a split: parts that add up to a total.
export interface SplitPart {
    offset: number;
    value: number;
    // What its stitches belong to. Only names: numbers that share them, and
    // names with as many stitches in all, stay equal.
    parts: string[];
    // How many times it counts toward the total.
    weight: number;
    // Stitches that don't follow the gauge.
    fixed: boolean;
}

// Parts that add up to a total, worked `copies` times over ("[...] twice").
export interface SplitLink {
    kind: "split";
    total: Count;
    copies: number;
    parts: SplitPart[];
    // Parts printed again nearby: the same stitches, so the same number.
    mentions: { offset: number; value: number; of: number }[];
}

// Sizes a link has to hold in, so it isn't chance.
export const FEWEST_SIZES = 4;
// The most stitches one repeat can add or take away.
const MOST_PER_TIME = 40;
// Furthest from the closest whole number a number may move to make the others add up.
export const MOST_OFF = 2;
const MOST_TRIES = 20000;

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

type BySize = Pick<SizeList, "values">;

export interface Fit { perTime: number; perExtra: number; fixed: number }

// The multipliers that make end - start - perTime * times - perExtra * extra
// the same in every size that has all four, or null. At least FEWEST_SIZES
// sizes. Times that are the same in every size fit with any multiplier, so
// they aren't times here (the start-only link covers them).
export function fitSteps(end: BySize, start: BySize | null, times: BySize | null, extra: BySize | null = null): Fit | null {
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

const stitches = (parts: SplitPart[]) => parts.reduce((s, n) => s + n.weight * n.value, 0);
export const fixedStitches = (parts: SplitPart[]) => stitches(parts.filter(n => n.fixed));

// Each part's share of a new total, once the stitches that stay are out of it.
function splitShares(parts: SplitPart[], total: number): (n: SplitPart) => number {
    const fixed = fixedStitches(parts);
    const ratio = (total - fixed) / (stitches(parts) - fixed);
    return n => n.value * ratio;
}

// The parts' new values, by offset, the closest to `ideal` (each part's share
// of the new total, unless given) that add up to `total`. Equal
// parts stay equal: the two fronts, the halves of the back, and a front and a
// back of the same size ("K20 (Back), K4 (Sleeve), K40 (Front), K4, K20").
// keepEqual false: only when a part is held to a count given elsewhere, and
// the equal parts can't stay exactly equal around it.
export function solveSplit<P extends SplitPart>(numbers: P[], total: number, ideal: (n: P) => number = splitShares(numbers, total), keepEqual = true): Map<number, number> | null {
    const groups = new Map<string, { numbers: P[]; weight: number; ideal: number; old: number }>();
    for (const n of numbers) {
        const key = `${n.parts.join("+")}:${n.value}:${n.fixed}`;
        const group = groups.get(key) ?? { numbers: [], weight: 0, ideal: n.fixed ? n.value : ideal(n), old: n.value };
        group.numbers.push(n);
        group.weight += n.weight;
        groups.set(key, group);
    }
    const all = [...groups.values()];
    const moving = all.filter(g => !g.numbers[0]!.fixed);
    // Each part's stitches in all, from its numbers' values; a number for two
    // parts ("98 sts each Back and Front") counts half to each.
    const partTotals = (valueOf: (g: typeof all[number]) => number) => {
        const totals = new Map<string, number>();
        for (const g of all) {
            for (const part of g.numbers[0]!.parts) totals.set(part, (totals.get(part) ?? 0) + valueOf(g) * g.weight / g.numbers[0]!.parts.length);
        }
        return totals;
    };
    const oldTotals = partTotals(g => g.old);
    // Only parts that both move: 12 raglan stitches don't hold the shoulders at 12.
    const movingParts = new Set(moving.flatMap(g => g.numbers[0]!.parts));
    const equalParts = [...oldTotals].filter(([part]) => movingParts.has(part))
        .flatMap(([a, total], i, list) => list.slice(i + 1).filter(([, other]) => other === total).map(([b]) => [a, b] as const));
    const left = total - all.filter(g => g.numbers[0]!.fixed).reduce((sum, g) => sum + g.weight * g.old, 0);
    if (moving.length === 0 || moving.length > 8) return null;
    // The least and most the parts from each one on can still add.
    const lowest = (g: typeof moving[number]) => g.weight * Math.max(1, Math.round(g.ideal) - MOST_OFF);
    const highest = (g: typeof moving[number]) => g.weight * Math.max(1, Math.round(g.ideal) + MOST_OFF);
    const least = moving.map((_, i) => moving.slice(i).reduce((sum, g) => sum + lowest(g), 0)).concat(0);
    const most = moving.map((_, i) => moving.slice(i).reduce((sum, g) => sum + highest(g), 0)).concat(0);
    let best: { values: number[]; cost: number } | null = null;
    const values: number[] = [];
    // A list that can't be split stops here, not after every combination.
    let tries = 0;
    const search = (i: number, sum: number, cost: number) => {
        if (best && cost >= best.cost) return;
        if (sum + least[i]! > left || sum + most[i]! < left || ++tries > MOST_TRIES) return;
        if (i === moving.length) {
            if (sum !== left) return;
            const totals = partTotals(g => g.numbers[0]!.fixed ? g.old : values[moving.indexOf(g)]!);
            if (!keepEqual || equalParts.every(([a, b]) => totals.get(a) === totals.get(b))) best = { values: [...values], cost };
            return;
        }
        const g = moving[i]!;
        for (let d = -MOST_OFF; d <= MOST_OFF; d++) {
            const value = Math.round(g.ideal) + d;
            if (value < 1) continue;
            values[i] = value;
            search(i + 1, sum + g.weight * value, cost + g.weight * Math.abs(value - g.ideal));
        }
    };
    search(0, 0, 0);
    if (!best) return null;
    const result = new Map<number, number>();
    all.forEach(g => g.numbers.forEach(n => result.set(n.offset, n.fixed ? n.value : (best as { values: number[] }).values[moving.indexOf(g)]!)));
    return result;
}

// A split with the parts `heldAt` gives a count for held there, and the others
// making up the rest of the total. Parts that were equal stay equal if they
// can, or come within a stitch or two.
export function splitHolding<P extends SplitPart>(numbers: P[], total: number, heldAt: (n: P) => number | undefined): Map<number, number> | null {
    const held = new Map(numbers.flatMap(n => { const to = heldAt(n); return to === undefined ? [] : [[n.offset, to] as const]; }));
    if (!held.size) return solveSplit(numbers, total);
    // Their share is of the total as printed, not of what holding leaves.
    const shares = splitShares(numbers, total);
    const ideals = new Map(numbers.map(n => [n.offset, shares(n)]));
    const pinned: SplitPart[] = numbers.map(n => held.has(n.offset) ? { ...n, value: held.get(n.offset)!, fixed: true } : n);
    const ideal = (n: SplitPart) => ideals.get(n.offset)!;
    return solveSplit(pinned, total, ideal) ?? solveSplit(pinned, total, ideal, false);
}

// The total nearest the one aimed for that the parts can make (parts that come
// in pairs only make an even one), keeping to the stitch pattern's multiple.
export function nearestSplitTotal(parts: SplitPart[], aim: number, multiple = 1): number | null {
    const leftover = stitches(parts) % multiple;
    for (let d = 0; d <= 2 * multiple + 2; d++) {
        for (const total of d === 0 ? [aim] : [aim - d, aim + d]) {
            if (total > 0 && (total - leftover) % multiple === 0 && solveSplit(parts, total)) return total;
        }
    }
    return null;
}

// `total` shared the way `values` are, the larger shares first: 7 + 7 as 15
// is 8 + 7.
export function shareLike(values: number[], total: number): number[] | null {
    const sum = values.reduce((a, b) => a + b, 0);
    if (!(sum > 0) || total < values.length) return null;
    const exact = values.map(v => v * total / sum);
    const shares = exact.map(Math.floor);
    let left = total - shares.reduce((a, b) => a + b, 0);
    const order = exact.map((e, i) => i).sort((a, b) => (exact[b]! - shares[b]!) - (exact[a]! - shares[a]!) || a - b);
    for (const i of order) if (left-- > 0) shares[i]!++;
    return shares.some(s => s < 1) ? null : shares;
}

// A number in a group of links that are solved together.
export interface Unknown {
    printed: number;
    // Its count at the new gauge, and how much being off it matters.
    ideal: number;
    weight: number;
    // Settled already: it can't be anything else.
    known?: number | undefined;
    // Where to look for it, a few of its stitch pattern's repeats either way.
    // One with neither this nor `known` follows from the others.
    near?: number;
    // Its stitch pattern's repeat, which it keeps to.
    multiple?: number;
}

// end = fixed + each number in `from` times its multiplier. Both kinds of link
// are one of these: a split's parts make its total, and a start and some times
// make an end. Listed so that each only needs numbers settled before it.
export interface Tie {
    end: string;
    from: Record<string, number>;
    fixed: number;
}

export interface Solution { values: Record<string, number>; cost: number }

// Every set of counts near their sizes at the new gauge that keeps all the
// ties, the nearest first. For links that share numbers, where settling one at
// a time would leave the next no whole number.
export function solveTies(unknowns: Record<string, Unknown>, ties: Tie[]): Solution[] {
    const solutions: Solution[] = [];
    const looked = Object.entries(unknowns).filter(([name]) => !ties.some(tie => tie.end === name));
    const values: Record<string, number> = {};
    const fits = ({ known, printed, multiple = 1 }: Unknown, value: number) => known !== undefined ? value === known : (value - printed) % multiple === 0;
    const finish = () => {
        const all = { ...values };
        for (const { end, from, fixed } of ties) {
            const value = Object.entries(from).reduce((total, [name, times]) => total + times * all[name]!, fixed);
            if (value < 0 || !fits(unknowns[end]!, value)) return;
            all[end] = value;
        }
        const cost = Object.entries(unknowns).reduce((total, [name, { ideal, weight }]) => total + weight * (all[name]! - ideal) ** 2, 0);
        solutions.push({ values: all, cost });
    };
    const search = (i: number) => {
        if (i === looked.length) return finish();
        const [name, unknown] = looked[i]!;
        const { known, near = unknown.ideal, multiple = 1 } = unknown;
        const options = known !== undefined ? [known] : integerRange(near, MOST_OFF * multiple).filter(value => fits(unknown, value));
        for (const value of options) {
            values[name] = value;
            search(i + 1);
        }
    };
    search(0);
    return solutions.sort((a, b) => a.cost - b.cost);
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
        if (to === reached || (link.forward && !isSet(start))) continue;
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

// The repeat a split's total has to keep for its parts to make it: parts that
// come in pairs, or are worked twice, only make every other count.
export function splitMultiple({ parts, copies }: SplitLink): number {
    const weights = new Map<string, number>();
    for (const n of parts) if (!n.fixed) weights.set(n.parts.join("+"), (weights.get(n.parts.join("+")) ?? 0) + n.weight);
    return copies * [...weights.values()].reduce(gcd, 0) || 1;
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

// The parts' new numbers wherever they no longer make their total as it was
// stamped. All of a split's parts change or none do: not where one is `locked`,
// or no whole numbers make the total.
export function settleSplits(links: SplitLink[], { stamped, fixes, locked = new Set() }: Pick<Settled, "stamped" | "fixes" | "locked">): Map<number, number> {
    const result = new Map(fixes);
    const valueOf = ({ offset, value }: { offset: number; value: number }) => result.get(offset) ?? stamped.get(offset) ?? value;
    for (const { total, copies, parts, mentions } of links) {
        const to = valueOf(total) / copies;
        if (parts.reduce((sum, n) => sum + n.weight * valueOf(n), 0) !== to && Number.isInteger(to) && !parts.some(n => locked.has(n.offset))) {
            // Unnamed parts are only equal where they're printed as the same count.
            const values = solveSplit(parts, to, undefined, false);
            if (values) for (const n of parts) if (values.get(n.offset) !== valueOf(n)) result.set(n.offset, values.get(n.offset)!);
        }
        for (const mention of mentions) {
            const now = valueOf(parts.find(n => n.offset === mention.of)!);
            if (now !== valueOf(mention) && !locked.has(mention.offset)) result.set(mention.offset, now);
        }
    }
    return result;
}
