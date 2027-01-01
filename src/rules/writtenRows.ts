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

// Fewer sizes than this and a row could add up by chance.
const FEWEST_SIZES = 3;
const TOTAL_BEFORE = 2500;
// Where a part's count can be given again: "left shoulder - 10 (12, 14) sts".
const NAMED_AGAIN = 3000;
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
}

const varies = (values: Array<number | null>) => new Set(values).size > 1;

// Null for anything that can't be counted stretch by stretch.
function stretchesOf(nodes: Node[], lists: SizeList[], sizes: number): Pick<Row, "stretches" | "places"> | null {
    const empty = (): Stretch => ({ uses: Array(sizes).fill(0), change: Array(sizes).fill(0), sides: [], rest: false });
    const stretches = [empty()];
    const actions = new Set<string>();
    const left = [...lists];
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
        // Nothing can be counted past "knit to marker" but the next marker.
        if (now.rest && node.type !== "marker" && node.type !== "fixed") return false;
        const work = (uses: number[], leaves: number[]) => uses.forEach((u, i) => {
            now.uses[i]! += u * times[i]!;
            now.change[i]! += (leaves[i]! - u) * times[i]!;
        });
        switch (node.type) {
            case "marker":
                if (inGroup || node.action === "remove") return false;
                actions.add(node.action);
                stretches.push(empty());
                return true;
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
    return { stretches, places: actions.has("place") };
}

// The new value for each number in these rows, by where the knitter's is
// printed. The arguments are setupRowFixes()'s.
export function writtenRowFixes(context: MatchContext, stamped: Map<number, number>, ours: Set<number>, others: Map<number, number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES) return fixes;
    const mine = resolved.position - 1;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null));
    const current = (offset: number) => others.get(offset) ?? (ours.has(offset) ? undefined : stamped.get(offset));
    const printed = (offset: number) => Number(/^\d+/.exec(text.slice(offset))?.[0]);

    const rows = findRows(text).map((found): Row | null => {
        const start = text.indexOf(found.text, found.offset + found.heading.length), end = start + found.text.length;
        const parsed = parseRow(found.text);
        if (!parsed.ok || parsed.assumed) return null;
        const read = stretchesOf(parsed.nodes, all.filter(list => list.start >= start && list.start < end), resolved.totalSizes);
        if (!read) return null;
        // A number another rule has changed: the row isn't what was counted.
        const isTaken = [...stamped.keys(), ...others.keys()].some(at => at >= start && at < end && (current(at) ?? printed(at)) !== printed(at));
        return isTaken || read.stretches.some(s => s.sides.some(side => isClaimed(context, side.own))) ? null : { start, end, ...read };
    });

    for (let first = 0; first < rows.length; first++) {
        const row = rows[first];
        if (!row?.places || row.stretches.some(s => s.rest)) continue;
        const sides = row.stretches.flatMap(s => s.sides);
        const total = row.stretches[0]!.uses.map((_, i) => row.stretches.reduce((sum, s) => sum + s.uses[i]!, 0));
        const from = all.findLast(list => list.end <= row.start && row.start - list.end <= TOTAL_BEFORE && list.values.every((v, i) => v === total[i]) && isStitchCount(text, list));
        const newTotal = from && current(from.own);
        if (!sides.length || newTotal === undefined || newTotal === total[mine]) continue;

        const parts: SplitPart[] = sides.map(side => ({ offset: side.own, value: side.values[mine]!, parts: [side.values.join()], weight: 1, fixed: false }));
        const kept = total[mine]! - parts.reduce((sum, part) => sum + part.value, 0);
        if (kept > 0) parts.push({ offset: -1, value: kept, parts: ["kept"], weight: 1, fixed: true });
        // A part whose count is given again further on already has its new one,
        // which can be the printed one if the counts beside it have changed.
        const settled = (list: SizeList) => current(list.own) ?? (all.some(other => other !== list && Math.max(other.start - list.end, list.start - other.end) <= BESIDE
            && other.start > row.end && isStitchCount(text, other) && (current(other.own) ?? printed(other.own)) !== printed(other.own)) ? printed(list.own) : undefined);
        const again = (part: SplitPart) => {
            const side = sides.find(s => s.own === part.offset);
            const news = new Set(all.filter(list => side && list.start > row.end && list.start - row.end <= NAMED_AGAIN && isStitchCount(text, list)
                && list.values.every((v, i) => v === side.values[i])).flatMap(list => settled(list) ?? []));
            return news.size === 1 ? [...news][0] : undefined;
        };
        const split = splitHolding(parts, newTotal, again) ?? solveSplit(parts, newTotal);
        if (!split) continue;
        for (const side of sides) fixes.set(side.own, split.get(side.own)!);

        // What each stretch has after a row: in every size as printed, and now.
        let was = row.stretches.map(s => s.uses.map((u, i) => u + s.change[i]!));
        let now = row.stretches.map((s, k) => was[k]![mine]! + s.sides.reduce((sum, side) => sum + split.get(side.own)! - side.values[mine]!, 0));
        for (const next of rows.slice(first + 1)) {
            // "Row 2: Purl to end" leaves every stretch as it was.
            const only = next?.stretches.length === 1 ? next.stretches[0]! : null;
            if (only?.rest && was.length > 1 && !only.sides.length && only.change.every(c => c === 0)) continue;
            if (!next || next.places || next.stretches.length !== was.length) break;
            const fits = next.stretches.every((s, k) => {
                if (s.rest) return s.sides.length === 0 && s.uses.every((u, i) => u <= was[k]![i]!);
                return s.uses.every((u, i) => u === was[k]![i]) && (now[k] === was[k]![mine] || s.sides.length === 1);
            });
            if (!fits) break;
            const worked = next.stretches.map((s, k) => s.sides.length === 1 ? s.sides[0]!.values[mine]! + now[k]! - was[k]![mine]! : null);
            if (worked.some(to => to !== null && to < 1)) break;
            next.stretches.forEach((s, k) => { if (worked[k] !== null) fixes.set(s.sides[0]!.own, worked[k]!); });
            was = next.stretches.map((s, k) => was[k]!.map((w, i) => w + s.change[i]!));
            now = next.stretches.map((s, k) => now[k]! + s.change[mine]!);
        }
    }
    // Only what changes.
    for (const [offset, to] of fixes) if (printed(offset) === to) fixes.delete(offset);
    return fixes;
}
