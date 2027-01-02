import { isRatio } from "./rescale.js";
import { findRows } from "../sim/findRows.js";
import { OPS } from "../sim/ops.js";
import { parseRow, type Count, type Node } from "../sim/parseRow.js";
import { valueFor } from "../sim/run.js";
import { fullSizeLists, isStitchCount, solveSplit, splitHolding, type SizeList, type SplitPart } from "./links.js";
import { isClaimed, type MatchContext } from "./matchRules.js";

// Rows written out one after another that shape between markers:
//   "Row 1: K1, M1R, PM, k10 (12, 14), PM, M1L, k30 (34, 38), M1R, PM, ..."
//   "Row 2: P2, M1LP, SM, p10 (12, 14), SM, M1RP, p32 (36, 40), M1LP, SM, ..."
// The first works every stitch of a count printed before it. Once that count
// has a new value, the row's size lists share it, and what each stretch is left
// with is what the next row has to work, as long as it was in every size as
// printed. Rows with no increases or slipped stitches are setupRows.ts's, which
// goes first. A row that can't be read, or doesn't fit, ends the run of rows.
// "Continue until 16 (18, 20) rows have been worked" carries on the way the rows
// shaped, where that makes the counts given after it in every size. Those
// counts set the width, so the rows are the number that gives: as many as come
// nearest to them. A cast-on that's even in every size is kept even then, or the
// stretches couldn't come to those counts.
// In the round, a short row can stop before the part it started in is done:
//   "Short row 1: M1R, PM, k3, PM, M1L, k10 (12, 14), M1R, PM, k3, PM, M1L,
//    k30 (34, 38), ..., PM, M1L, k1, turn"
// What it leaves, with its own stitches at either end, has to be as many as one
// of its size lists in every size: the front, as wide as the back. The next row
// works the same stretches the other way, and only the ends reach further.
// A stretch can also be repeats, with a size list for how many: "p2, [k2, p2] 3
// (3, 4) times". Then it's the repeats that take the change, and a count that
// doesn't come to whole ones in every part can't be shared out. wholeRepeats()
// says which counts do.

// Fewer sizes than this and a row could add up by chance.
const FEWEST_SIZES = 3;
const TOTAL_BEFORE = 2500;
// Where a part's count can be given again: "left shoulder - 10 (12, 14) sts".
const NAMED_AGAIN = 3000;
// How far after the rows they're carried on, and then the counts that makes.
const CARRIED_ON = 200;
const COUNTS_AFTER = 600;
const CAST_ON_BEFORE = /\b(?:co|cast\s+on)\s*$/i;
const ROWS_WORKED = /^[\s)\]]*(?:rows|rounds|rnds)\s+(?:have\s+been|are|were)\s+(?:worked|completed)/i;
// How close two counts in the same list are.
const BESIDE = 60;

// What's between two markers. By size: the stitches it works and how many more
// or fewer it leaves.
interface Side {
    list: SizeList;
    // Stitches each one is: 1 for a run, 4 for the times of "[k2, p2]".
    each: number;
}

interface Stretch {
    uses: number[];
    change: number[];
    // Runs of stitches with a size list, and repeats with one.
    sides: Side[];
    // Works whatever is there ("knit to end").
    rest: boolean;
}

interface Row {
    start: number;
    end: number;
    stretches: Stretch[];
    places: boolean;
    // A short row: it stops before the end.
    turned: boolean;
    // "Row 3", or null for a heading that covers more than one.
    number: number | null;
}

// The number in "Row 3 (increase row):".
const rowNumber = (heading: string) => {
    const numbers = heading.replace(/\([^)]*\)/g, "").match(/\d+/g) ?? [];
    return numbers.length === 1 ? Number(numbers[0]) : null;
};

// The shortest run of rows that the rest repeat, seen at least twice.
function cycleOf(changes: number[][]): number[][] | null {
    for (let length = 1; 2 * length <= changes.length; length++) {
        if (changes.every((row, i) => row.every((c, k) => c === changes[i % length]![k]))) return changes.slice(0, length);
    }
    return null;
}

const varies = (values: Array<number | null>) => new Set(values).size > 1;

// Null for anything that can't be counted stretch by stretch.
function stretchesOf(nodes: Node[], lists: SizeList[], sizes: number): Pick<Row, "stretches" | "places" | "turned"> | null {
    const empty = (): Stretch => ({ uses: Array(sizes).fill(0), change: Array(sizes).fill(0), sides: [], rest: false });
    const stretches = [empty()];
    const actions = new Set<string>();
    const left = [...lists];
    let turned = false, last: Node | null = null;
    const valuesOf = (count: Count): number[] | null => {
        const values = Array.from({ length: sizes }, (_, index) => valueFor(count, { index, sizes }));
        return values.some(v => v === null) || count.includes(null) ? null : values as number[];
    };
    // The size list a count was read from: they come in the same order.
    const listOf = (count: Count): SizeList | null => {
        const list = left.shift();
        return list && list.values.every((v, i) => v === count[i]) ? list : null;
    };
    const add = (nodes: Node[], times: number[], inGroup: boolean): boolean => nodes.every(node => {
        const now = stretches.at(-1)!;
        if (turned) return false;
        const before = last;
        last = node;
        // Nothing can be counted past "knit to marker" but the next marker.
        if (now.rest && node.type !== "marker" && node.type !== "fixed") return false;
        const work = (uses: number[], leaves: number[]) => uses.forEach((u, i) => {
            now.uses[i]! += u * times[i]!;
            now.change[i]! += (leaves[i]! - u) * times[i]!;
        });
        switch (node.type) {
            case "marker":
                if (inGroup || node.action === "remove") return false;
                // "PM to mark the beginning of the round, SM": the one just placed.
                if (node.action === "slip" && before?.type === "marker" && before.action === "place") return true;
                actions.add(node.action);
                stretches.push(empty());
                return true;
            case "turn":
                return !inGroup && (turned = true);
            case "fixed": {
                const { uses, leaves } = OPS[node.op]!;
                work(Array(sizes).fill(uses), Array(sizes).fill(leaves));
                return true;
            }
            case "doubleStitch":
                work(Array(sizes).fill(1), Array(sizes).fill(1));
                return true;
            case "stitch": {
                if (node.until) {
                    if (inGroup || node.count || node.until.to !== "end" && node.until.to !== "marker") return false;
                    return now.rest = true;
                }
                const values = node.count ? valuesOf(node.count) : Array<number>(sizes).fill(1);
                if (!values) return false;
                if (node.count && node.count.length > 1) {
                    const list = listOf(node.count);
                    if (!list) return false;
                    if (!inGroup && varies(values)) now.sides.push({ list, each: 1 });
                }
                work(values, values);
                return true;
            }
            default:
                return false;
        }
    });
    // A group's stitches need its times, which are printed after them.
    const flat = (list: Node[]): boolean => list.every(node => {
        if (node.type !== "group") return add([node], Array(sizes).fill(1), false);
        const times = node.times && !node.until ? valuesOf(node.times) : null;
        const now = stretches.at(-1)!, uses = [...now.uses], change = [...now.change];
        if (!times || node.body.some(n => n.type === "group") || !add(node.body, times, true)) return false;
        if (node.times!.length === 1) return true;
        const list = listOf(node.times!);
        const each = (now.uses[0]! - uses[0]!) / times[0]!;
        if (list && varies(times) && each > 0 && now.change.every((c, i) => c === change[i]) && now.uses.every((u, i) => u - uses[i]! === each * times[i]!)) now.sides.push({ list, each });
        return list !== null;
    });
    if (!flat(nodes) || left.length || actions.size > 1) return null;
    // A short row's ends are part of something wider.
    if (turned && (stretches.length < 3 || [stretches[0]!, stretches.at(-1)!].some(end => end.rest || end.sides.length || varies(end.uses)))) return null;
    // A round that starts at a marker: a stitch made just before it is the last
    // one worked ("M1R, PM to mark the beginning of the round, ... k1").
    const start = stretches[0]!;
    if (!turned && stretches.length > 2 && !start.rest && !start.sides.length && start.uses.every(u => u === 0)) {
        stretches.shift();
        const last = stretches.at(-1)!;
        if (!last.rest) last.uses = last.uses.map((u, i) => u - start.change[i]!);
        last.change = last.change.map((c, i) => c + start.change[i]!);
    }
    return { stretches, places: actions.has("place"), turned };
}

// Every row that can be read, in order, with null for the others.
function readRows(text: string, all: SizeList[], sizes: number): Array<Row | null> {
    return findRows(text).map(found => {
        const start = text.indexOf(found.text, found.offset + found.heading.length), end = start + found.text.length;
        const parsed = parseRow(found.text);
        if (!parsed.ok || parsed.assumed) return null;
        const read = stretchesOf(parsed.nodes, all.filter(list => list.start >= start && list.start < end), sizes);
        return read && { start, end, number: rowNumber(found.heading), ...read };
    });
}

const allSizes = (context: MatchContext) => fullSizeLists(context).filter(list => list.values.every(v => v !== null));

// The count a first row works, and the side as wide as the part a short row
// stops in.
function startOf(row: Row, all: SizeList[], text: string): { from: SizeList; matched: Side | undefined } | null {
    const sides = row.stretches.flatMap(s => s.sides);
    const total = row.stretches[0]!.uses.map((_, i) => row.stretches.reduce((sum, s) => sum + s.uses[i]!, 0));
    const matches = (list: SizeList) => {
        const ends = row.stretches[0]!.uses.map((u, i) => u + row.stretches.at(-1)!.uses[i]!);
        return sides.find(({ list: side, each }) => each === 1 && side.values.every((v, i) => list.values[i]! > total[i]! && v === list.values[i]! - total[i]! + ends[i]!));
    };
    const from = all.findLast(list => list.end <= row.start && row.start - list.end <= TOTAL_BEFORE && isStitchCount(text, list)
        && (row.turned ? matches(list) !== undefined : list.values.every((v, i) => v === total[i])));
    return from ? { from, matched: row.turned ? matches(from) : undefined } : null;
}

// The counts a stretch grows to by the end of a yoke, and the rounds it takes:
// "until 40 (42, 44) rounds have been completed ... front - 67 (70, 73) sts".
function growsTo(stretch: Stretch, row: Row, all: SizeList[], text: string): Array<{ rounds: SizeList; list: SizeList; perRound: number }> {
    return all.filter(rounds => rounds.start >= row.end && rounds.start - row.end <= NAMED_AGAIN && varies(rounds.values) && ROWS_WORKED.test(text.slice(rounds.end, rounds.end + 40)))
        .flatMap(rounds => all.filter(list => list.start >= rounds.end && list.start - rounds.end <= COUNTS_AFTER && isStitchCount(text, list)).flatMap(list => {
            const perRound = (list.values[0]! - stretch.uses[0]!) / rounds.values[0]!;
            return perRound > 0 && list.values.every((v, i) => v === stretch.uses[i]! + perRound * rounds.values[i]!) ? [{ rounds, list, perRound }] : [];
        }));
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
const lcm = (a: number, b: number) => a * b / gcd(a, b);

export interface WholeRepeats {
    // A cast-on whose first row is shared out in repeats: as many stitches as
    // it can change by with equal parts staying equal.
    castOn: SizeList;
    stitches: number;
    // The rounds to the end of the yoke: as many as it can change by with each
    // part ending at the same point of the repeat.
    rounds: SizeList | null;
    every: number;
}

// Two fronts of "[k2, p2] 5 (6) times" and two sleeves of "[k2, p2] 3 (4) times"
// go 8 stitches at a time, and growing by 1 a round they're at the same point of
// the rib every 4 rounds. Only what holds in every printed size.
export function wholeRepeats(context: MatchContext): WholeRepeats[] {
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES) return [];
    const all = allSizes(context);
    return readRows(text, all, resolved.totalSizes).flatMap(row => {
        if (!row?.places || row.turned || row.stretches.some(s => s.rest)) return [];
        const sides = row.stretches.flatMap(s => s.sides);
        const from = sides.length && sides.every(side => side.each > 1) ? startOf(row, all, text)?.from : undefined;
        if (!from) return [];
        const equal = new Map<string, number>();
        for (const { list, each } of sides) equal.set(`${list.values.join()}:${each}`, (equal.get(`${list.values.join()}:${each}`) ?? 0) + each);
        const stitches = [...equal.values()].reduce(gcd);
        const inStep = (list: SizeList, step: number) => list.values.every(v => (v! - list.values[0]!) % step === 0);
        if (!inStep(from, stitches)) return [];
        const grown = row.stretches.filter(s => s.sides.length).map(s => ({ each: s.sides.map(side => side.each).reduce(gcd), to: growsTo(s, row, all, text) }));
        const rounds = grown[0]!.to[0]?.rounds ?? null;
        // Only if every part is given at the end of the same rounds.
        const steps = grown.map(({ each, to }) => {
            const end = to.find(t => t.rounds === rounds);
            return end && Number.isInteger(end.perRound) && inStep(end.list, each) ? each / gcd(each, end.perRound) : null;
        });
        const every = rounds && steps.every(step => step !== null) ? steps.reduce<number>((a, b) => lcm(a, b!), 1) : 1;
        return [{ castOn: from, stitches, rounds, every: rounds && inStep(rounds, every) ? every : 1 }];
    });
}

// The new value for each number in these rows, by where the knitter's is
// printed. The arguments are setupRowFixes()'s, and the knitter's gauge over the
// pattern's. `settled` gets every number worked out, also those that stay the same.
export function writtenRowFixes(context: MatchContext, stamped: Map<number, number>, ours: Set<number>, others: Map<number, number>, ratio: { sts: number; rows: number }, settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES) return fixes;
    const mine = resolved.position - 1;
    const all = allSizes(context);
    const current = (offset: number) => others.get(offset) ?? (ours.has(offset) ? undefined : stamped.get(offset));
    const latest = (list: SizeList) => others.get(list.own) ?? stamped.get(list.own) ?? printed(list.own);
    const printed = (offset: number) => Number(/^\d+/.exec(text.slice(offset))?.[0]);

    // A number another rule has changed: the row isn't what was counted.
    const rows = readRows(text, all, resolved.totalSizes).map(row => {
        const isTaken = row && [...stamped.keys(), ...others.keys()].some(at => at >= row.start && at < row.end && (current(at) ?? printed(at)) !== printed(at));
        return !row || isTaken || row.stretches.some(s => s.sides.some(side => isClaimed(context, side.list.own))) ? null : row;
    });

    // The rows worked after the written ones, and the counts they end with.
    const carriedOn = (row: Row, last: Row, changes: number[][][], startWas: number[][], startNow: number[]): Map<number, number> => {
        const none = new Map<number, number>();
        const from = row.number;
        const cycle = changes.every(r => r.every(c => !varies(c))) ? cycleOf(changes.map(r => r.map(c => c[0]!))) : null;
        if (from === null || last.number !== from + changes.length - 1 || !cycle || !isRatio(ratio.sts) || !isRatio(ratio.rows)) return none;
        // What a stretch has gained once row n is worked.
        const gained = (k: number, n: number) => Array.from({ length: n - from + 1 }, (_, i) => cycle[i % cycle.length]![k]!).reduce((a, b) => a + b, 0);
        const until = all.find(list => list.start > last.end && list.start - last.end <= CARRIED_ON && ROWS_WORKED.test(text.slice(list.end, list.end + 40)));
        if (!until || !varies(until.values) || isClaimed(context, until.own) || until.values.some(v => v! < last.number!)) return none;
        const after = all.filter(list => list.start > until.end && list.start - until.end <= COUNTS_AFTER && isStitchCount(text, list));
        const ends = startWas.flatMap((was, k) => {
            if (cycle.every(c => c[k] === 0)) return [];
            return after.filter(list => list.values.every((v, i) => v === was[i]! + gained(k, until.values[i]!))).map(list => ({ list, k }));
        });
        if (!ends.length) return none;
        const makes = (k: number, n: number) => startNow[k]! + gained(k, n);
        // Two fronts are one count: they don't outweigh the back.
        const aims = ends.filter(({ list }, i) => ends.findIndex(other => other.list.values.join() === list.values.join()) === i);
        const off = (n: number) => aims.reduce((sum, { list, k }) => sum + Math.abs(makes(k, n) - list.values[mine]! * ratio.sts), 0);
        const aim = until.values[mine]! * ratio.rows;
        // Even in every size, or odd in every size, ends on the same side, and
        // still does.
        const inTwos = until.values.every(v => (v! - until.values[mine]!) % 2 === 0);
        let best = last.number + (inTwos ? Math.abs(until.values[mine]! - last.number) % 2 : 0);
        for (let n = best; n <= 2 * Math.max(aim, until.values[mine]!); n += inTwos ? 2 : 1) {
            if (off(n) < off(best) || off(n) === off(best) && Math.abs(n - aim) < Math.abs(best - aim)) best = n;
        }
        const set = new Map([[until.own, best]]);
        for (const { list, k } of ends) {
            // And where the same count is given again further on.
            for (const again of all) if (again.start >= list.start && again.start - list.end <= NAMED_AGAIN && isStitchCount(text, again)
                && latest(again) === latest(list) && again.values.every((v, i) => v === list.values[i])) set.set(again.own, makes(k, best));
        }
        return set;
    };

    // A count, and where it was given before with no other count since: "Cast on
    // 80 (84) sts. Work the collar. You have 80 (84) sts."
    const givenBefore = (from: SizeList): SizeList[] => {
        const counts = all.filter(list => list.end <= from.start && isStitchCount(text, list) && varies(list.values));
        const other = counts.findLastIndex(list => latest(list) !== latest(from) || list.values.some((v, i) => v !== from.values[i]));
        const given = [...counts.slice(other + 1), from];
        // Not past a cast-on: another piece can start with as many.
        return given.slice(Math.max(0, given.findLastIndex(list => CAST_ON_BEFORE.test(text.slice(Math.max(0, list.start - 25), list.start)))));
    };

    for (let first = 0; first < rows.length; first++) {
        const row = rows[first];
        if (!row?.places || row.stretches.some(s => s.rest)) continue;
        const sides = row.stretches.flatMap(s => s.sides);
        const start = startOf(row, all, text);
        if (!sides.length || !start) continue;
        const { from, matched } = start, byRepeat = sides.some(side => side.each > 1);
        const isSame = latest(from) === from.values[mine] && !ours.has(from.own);
        if (isSame && !row.turned && !byRepeat) continue;

        const parts: SplitPart[] = sides.map(side => ({ offset: side.list.own, value: side.list.values[mine]!, parts: [`${side.list.values.join()}:${side.each}`], weight: side === matched ? 2 : side.each, fixed: false }));
        const kept = from.values[mine]! - parts.reduce((sum, part) => sum + part.weight * part.value, 0);
        if (kept > 0) parts.push({ offset: -1, value: kept, parts: ["kept"], weight: 1, fixed: true });
        // A part whose count is given again further on already has its new one,
        // which can be the printed one if the counts beside it have changed.
        const settled = (list: SizeList) => current(list.own) ?? (all.some(other => other !== list && Math.max(other.start - list.end, list.start - other.end) <= BESIDE
            && other.start > row.end && isStitchCount(text, other) && latest(other) !== printed(other.own)) ? printed(list.own) : undefined);
        const again = (part: SplitPart) => {
            const stretch = row.stretches.find(s => s.sides.some(side => side.list.own === part.offset));
            const side = stretch?.sides.find(side => side.list.own === part.offset);
            if (!stretch || !side) return undefined;
            const news = new Set(side.each > 1 ? [] : all.filter(list => list.start > row.end && list.start - row.end <= NAMED_AGAIN && isStitchCount(text, list)
                && list.values.every((v, i) => v === side.list.values[i])).flatMap(list => settled(list) ?? []));
            if (news.size) return news.size === 1 ? [...news][0] : undefined;
            // Or its count once the yoke is worked, less what the rounds add.
            if (!row.turned && !byRepeat || stretch.sides.length > 1) return undefined;
            const starts = new Set(growsTo(stretch, row, all, text).map(({ rounds, list, perRound }) => latest(list) - perRound * latest(rounds)));
            const to = side.list.values[mine]! + ([...starts][0]! - stretch.uses[mine]!) / side.each;
            return starts.size === 1 && Number.isInteger(to) && to > 0 ? to : undefined;
        };
        // Every part has its count already, and they make the total.
        const allGiven = (newTotal: number) => {
            const given = parts.map(part => [part.offset, part.fixed ? part.value : again(part)] as const);
            return given.every((g): g is [number, number] => g[1] !== undefined) && given.reduce((sum, [, to], i) => sum + parts[i]!.weight * to!, 0) === newTotal ? new Map(given) : null;
        };
        // The cast-on can stay while the yoke's counts move a stitch between the
        // parts. Where those counts moved and the parts didn't, that's settled too.
        const isSettled = isSame && [...allGiven(latest(from)) ?? []].some(([offset, to]) => offset >= 0 && to !== printed(offset))
            || isSame && allGiven(latest(from)) !== null && row.stretches.some(s => s.sides.length && growsTo(s, row, all, text).some(({ list }) => latest(list) !== printed(list.own)));
        if (isSame && !isSettled) continue;
        const shareOut = (newTotal: number): { set: Map<number, number>; carried: boolean } | null => {
            const set = new Map<number, number>();
            const split = allGiven(newTotal) ?? splitHolding(parts, newTotal, again) ?? solveSplit(parts, newTotal);
            if (!split) return null;
            for (const { list } of sides) set.set(list.own, split.get(list.own)!);

            // What each stretch has after a row: in every size as printed, and now.
            let was = row.stretches.map(s => s.uses.map((u, i) => u + s.change[i]!));
            let now = row.stretches.map((s, k) => was[k]![mine]! + s.sides.reduce((sum, side) => sum + side.each * (split.get(side.list.own)! - side.list.values[mine]!), 0));
            const startWas = row.stretches.map(s => s.uses), startNow = [...now].map((n, k) => n - row.stretches[k]!.change[mine]!);
            const changes = [row.stretches.map(s => s.change)];
            let last = row;
            for (const next of rows.slice(first + 1)) {
                // "Row 2: Purl to end" leaves every stretch as it was.
                const only = next?.stretches.length === 1 ? next.stretches[0]! : null;
                if (only?.rest && was.length > 1 && !only.sides.length && only.change.every(c => c === 0)) {
                    changes.push(was.map(w => w.map(() => 0)));
                    last = next!;
                    continue;
                }
                if (!next || next.places || next.turned !== row.turned || next.stretches.length !== was.length) break;
                if (row.turned) {
                    was.reverse();
                    now.reverse();
                    // The far end goes further than the row before started.
                    was[was.length - 1] = next.stretches.at(-1)!.uses;
                    now[now.length - 1] = was.at(-1)![mine]!;
                }
                const fits = next.stretches.every((s, k) => {
                    if (s.rest) return s.sides.length === 0 && s.uses.every((u, i) => u <= was[k]![i]!);
                    return s.uses.every((u, i) => u === was[k]![i]) && (now[k] === was[k]![mine] || s.sides.length === 1);
                });
                if (!fits) break;
                const worked = next.stretches.map((s, k) => s.sides.length === 1 ? s.sides[0]!.list.values[mine]! + (now[k]! - was[k]![mine]!) / s.sides[0]!.each : null);
                if (worked.some(to => to !== null && (to < 1 || !Number.isInteger(to)))) break;
                next.stretches.forEach((s, k) => { if (worked[k] !== null) set.set(s.sides[0]!.list.own, worked[k]!); });
                was = next.stretches.map((s, k) => was[k]!.map((w, i) => w + s.change[i]!));
                now = next.stretches.map((s, k) => now[k]! + s.change[mine]!);
                changes.push(next.stretches.map(s => s.change));
                last = next;
            }
            const carried = row.turned ? new Map<number, number>() : carriedOn(row, last, changes, startWas, startNow);
            for (const [offset, to] of carried) set.set(offset, to);
            return { set, carried: carried.size > 0 };
        };
        const newTotal = latest(from);
        const castOns = givenBefore(from), isOurs = castOns.every(list => !others.has(list.own) && !isClaimed(context, list.own));
        let shared = shareOut(newTotal);
        if (shared?.carried && newTotal % 2 && from.values.every(v => v! % 2 === 0) && isOurs) {
            const even = newTotal + (from.values[mine]! * ratio.sts < newTotal ? -1 : 1);
            const better = shareOut(even);
            if (better?.carried) {
                for (const list of castOns) better.set.set(list.own, even);
                shared = better;
            }
        } else if (shared?.carried && ours.has(from.own) && isOurs) {
            // Made even in an earlier pass.
            for (const list of castOns) shared.set.set(list.own, newTotal);
        }
        for (const [offset, to] of shared?.set ?? []) fixes.set(offset, to);
    }
    for (const offset of fixes.keys()) settled?.add(offset);
    // Only what changes.
    for (const [offset, to] of fixes) if (printed(offset) === to && (stamped.get(offset) ?? to) === to) fixes.delete(offset);
    return fixes;
}
