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

// Fewer sizes than this and a row could add up by chance.
const FEWEST_SIZES = 3;
const TOTAL_BEFORE = 2500;
// Where a part's count can be given again: "left shoulder - 10 (12, 14) sts".
const NAMED_AGAIN = 3000;
// How far after the rows they're carried on, and then the counts that makes.
const CARRIED_ON = 200;
const COUNTS_AFTER = 600;
const ROWS_WORKED = /^[\s)\]]*(?:rows|rounds|rnds)\s+(?:have\s+been|are|were)\s+(?:worked|completed)/i;
// How close two counts in the same list are.
const BESIDE = 60;

// What's between two markers. By size: the stitches it works and how many more
// or fewer it leaves.
interface Stretch {
    uses: number[];
    change: number[];
    // Runs of stitches with a size list.
    sides: SizeList[];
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
                    if (!inGroup && varies(values)) now.sides.push(list);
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
        if (!times || node.body.some(n => n.type === "group") || !add(node.body, times, true)) return false;
        return node.times!.length === 1 || listOf(node.times!) !== null;
    });
    if (!flat(nodes) || left.length || actions.size > 1) return null;
    // A short row's ends are part of something wider.
    if (turned && (stretches.length < 3 || [stretches[0]!, stretches.at(-1)!].some(end => end.rest || end.sides.length || varies(end.uses)))) return null;
    return { stretches, places: actions.has("place"), turned };
}

// The new value for each number in these rows, by where the knitter's is
// printed. The arguments are setupRowFixes()'s, and the knitter's gauge over the
// pattern's. `settled` gets every number worked out, also those that stay the same.
export function writtenRowFixes(context: MatchContext, stamped: Map<number, number>, ours: Set<number>, others: Map<number, number>, ratio: { sts: number; rows: number }, settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES) return fixes;
    const mine = resolved.position - 1;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null));
    const current = (offset: number) => others.get(offset) ?? (ours.has(offset) ? undefined : stamped.get(offset));
    const latest = (list: SizeList) => others.get(list.own) ?? stamped.get(list.own) ?? printed(list.own);
    const printed = (offset: number) => Number(/^\d+/.exec(text.slice(offset))?.[0]);

    const rows = findRows(text).map((found): Row | null => {
        const start = text.indexOf(found.text, found.offset + found.heading.length), end = start + found.text.length;
        const parsed = parseRow(found.text);
        if (!parsed.ok || parsed.assumed) return null;
        const read = stretchesOf(parsed.nodes, all.filter(list => list.start >= start && list.start < end), resolved.totalSizes);
        if (!read) return null;
        // A number another rule has changed: the row isn't what was counted.
        const isTaken = [...stamped.keys(), ...others.keys()].some(at => at >= start && at < end && (current(at) ?? printed(at)) !== printed(at));
        return isTaken || read.stretches.some(s => s.sides.some(side => isClaimed(context, side.own))) ? null : { start, end, number: rowNumber(found.heading), ...read };
    });

    // The rows worked after the written ones, and the counts they end with.
    const carriedOn = (row: Row, last: Row, changes: number[][][], startWas: number[][], startNow: number[]): Map<number, number> => {
        const none = new Map<number, number>();
        const from = row.number;
        const cycle = changes.every(r => r.every(c => !varies(c))) ? cycleOf(changes.map(r => r.map(c => c[0]!))) : null;
        if (from === null || last.number !== from + changes.length - 1 || !cycle) return none;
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
        let best = last.number;
        for (let n = best; n <= 2 * Math.max(aim, until.values[mine]!); n++) {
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

    for (let first = 0; first < rows.length; first++) {
        const row = rows[first];
        if (!row?.places || row.stretches.some(s => s.rest)) continue;
        const sides = row.stretches.flatMap(s => s.sides);
        const total = row.stretches[0]!.uses.map((_, i) => row.stretches.reduce((sum, s) => sum + s.uses[i]!, 0));
        // The size list that the part a short row stops in matches.
        const matches = (list: SizeList) => {
            const ends = row.stretches[0]!.uses.map((u, i) => u + row.stretches.at(-1)!.uses[i]!);
            return sides.find(side => side.values.every((v, i) => list.values[i]! > total[i]! && v === list.values[i]! - total[i]! + ends[i]!));
        };
        const from = all.findLast(list => list.end <= row.start && row.start - list.end <= TOTAL_BEFORE && isStitchCount(text, list)
            && (row.turned ? matches(list) !== undefined : list.values.every((v, i) => v === total[i])));
        if (!sides.length || !from) continue;
        const isSame = latest(from) === from.values[mine] && !ours.has(from.own);
        if (isSame && !row.turned) continue;
        const matched = row.turned ? matches(from) : undefined;

        const parts: SplitPart[] = sides.map(side => ({ offset: side.own, value: side.values[mine]!, parts: [side.values.join()], weight: side === matched ? 2 : 1, fixed: false }));
        const kept = from.values[mine]! - parts.reduce((sum, part) => sum + part.weight * part.value, 0);
        if (kept > 0) parts.push({ offset: -1, value: kept, parts: ["kept"], weight: 1, fixed: true });
        // A part whose count is given again further on already has its new one,
        // which can be the printed one if the counts beside it have changed.
        const settled = (list: SizeList) => current(list.own) ?? (all.some(other => other !== list && Math.max(other.start - list.end, list.start - other.end) <= BESIDE
            && other.start > row.end && isStitchCount(text, other) && latest(other) !== printed(other.own)) ? printed(list.own) : undefined);
        const again = (part: SplitPart) => {
            const side = sides.find(s => s.own === part.offset);
            const news = new Set(all.filter(list => side && list.start > row.end && list.start - row.end <= NAMED_AGAIN && isStitchCount(text, list)
                && list.values.every((v, i) => v === side.values[i])).flatMap(list => settled(list) ?? []));
            return news.size === 1 ? [...news][0] : side && row.turned ? grownFrom(side) : undefined;
        };
        // Or its count once the yoke is worked, less what the rounds add to it:
        // "until 40 (42, 44) rounds have been completed ... front - 67 (70, 73) sts".
        const grownFrom = (side: SizeList) => {
            const news = new Set<number>();
            for (const rounds of all) {
                if (rounds.start < row.end || rounds.start - row.end > NAMED_AGAIN || !varies(rounds.values) || !ROWS_WORKED.test(text.slice(rounds.end, rounds.end + 40))) continue;
                for (const list of all) {
                    if (list.start < rounds.end || list.start - rounds.end > COUNTS_AFTER || !isStitchCount(text, list)) continue;
                    const each = (list.values[0]! - side.values[0]!) / rounds.values[0]!;
                    if (!(each > 0) || !list.values.every((v, i) => v === side.values[i]! + each * rounds.values[i]!)) continue;
                    news.add(latest(list) - each * latest(rounds));
                }
            }
            const [only] = news;
            return news.size === 1 && Number.isInteger(only) && only! > 0 ? only : undefined;
        };
        // Every part has its count already, and they make the total.
        const allGiven = (newTotal: number) => {
            const given = parts.map(part => [part.offset, part.fixed ? part.value : again(part)] as const);
            return given.every((g): g is [number, number] => g[1] !== undefined) && given.reduce((sum, [, to], i) => sum + parts[i]!.weight * to!, 0) === newTotal ? new Map(given) : null;
        };
        // The cast-on can stay while the yoke's counts move a stitch between the parts.
        if (isSame && ![...allGiven(latest(from)) ?? []].some(([offset, to]) => offset >= 0 && to !== printed(offset))) continue;
        const shareOut = (newTotal: number): { set: Map<number, number>; carried: boolean } | null => {
            const set = new Map<number, number>();
            const split = allGiven(newTotal) ?? splitHolding(parts, newTotal, again) ?? solveSplit(parts, newTotal);
            if (!split) return null;
            for (const side of sides) set.set(side.own, split.get(side.own)!);

            // What each stretch has after a row: in every size as printed, and now.
            let was = row.stretches.map(s => s.uses.map((u, i) => u + s.change[i]!));
            let now = row.stretches.map((s, k) => was[k]![mine]! + s.sides.reduce((sum, side) => sum + split.get(side.own)! - side.values[mine]!, 0));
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
                const worked = next.stretches.map((s, k) => s.sides.length === 1 ? s.sides[0]!.values[mine]! + now[k]! - was[k]![mine]! : null);
                if (worked.some(to => to !== null && to < 1)) break;
                next.stretches.forEach((s, k) => { if (worked[k] !== null) set.set(s.sides[0]!.own, worked[k]!); });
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
        let shared = shareOut(newTotal);
        if (shared?.carried && newTotal % 2 && total.every(t => t % 2 === 0) && !others.has(from.own) && !isClaimed(context, from.own)) {
            const even = newTotal + (total[mine]! * ratio.sts < newTotal ? -1 : 1);
            const better = shareOut(even);
            if (better?.carried) shared = { ...better, set: better.set.set(from.own, even) };
        } else if (shared?.carried && ours.has(from.own) && !others.has(from.own)) {
            // Made even in an earlier pass.
            shared.set.set(from.own, newTotal);
        }
        for (const [offset, to] of shared?.set ?? []) fixes.set(offset, to);
    }
    for (const offset of fixes.keys()) settled?.add(offset);
    // Only what changes.
    for (const [offset, to] of fixes) if (printed(offset) === to && (stamped.get(offset) ?? to) === to) fixes.delete(offset);
    return fixes;
}
