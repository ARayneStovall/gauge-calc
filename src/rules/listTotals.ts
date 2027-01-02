import { fullSizeLists, isStitchCount, type SizeList } from "./links.js";
import type { MatchContext } from "./matchRules.js";
import type { PartsGiven } from "./saidIncreases.js";

// A part list's printed total ("Now 108 (116, 124) sts: front 54 (58, 62) sts,
// back 54 (58, 62) sts"), once the rows before the list have set its parts: what
// they make together, also where the same count is given again before the next list.

// Where a count can be given again.
const NAMED_AGAIN = 3000;

interface ListWithTotal extends PartsGiven {
    total?: { offset: number } | undefined;
}

// The new value for each total, by where the knitter's is printed. `stamped`:
// the numbers as they are now. `others`: what other rules set after that.
// `ours`: the parts the rows set. `settled` gets every total worked out, also
// those that stay the same.
export function listTotalFixes(context: MatchContext, runs: ListWithTotal[], stamped: Map<number, number>, others: Map<number, number>, ours: { has(offset: number): boolean }, settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    if (!context.resolved) return fixes;
    const text = context.patternText, mine = context.resolved.position - 1;
    const latest = (offset: number, printed: number) => others.get(offset) ?? stamped.get(offset) ?? printed;
    const all = fullSizeLists(context);
    const now = (list: SizeList) => latest(list.own, list.values[mine]!);
    const seen = new Set<number>();
    const inOrder = [...runs].sort((a, b) => a.start - b.start);
    for (const [i, run] of inOrder.entries()) {
        const at = run.total?.offset;
        // Two lists can share a total: it's the first one's.
        if (at === undefined || seen.has(at)) continue;
        seen.add(at);
        if (!run.numbers.some(n => ours.has(n.offset))) continue;
        const was = run.numbers.reduce((sum, n) => sum + n.weight * n.value, 0);
        const made = run.numbers.reduce((sum, n) => sum + n.weight * (n.fixed ? n.value : latest(n.offset, n.value)), 0);
        const before = latest(at, was);
        const total = all.find(list => list.own === at);
        const until = Math.min(run.end + NAMED_AGAIN, inOrder[i + 1]?.start ?? Infinity);
        for (const again of total ? all : []) {
            if (again.start > total!.end && again.start < until && isStitchCount(text, again) && now(again) === before && again.values.every((v, s) => v === total!.values[s])) fixes.set(again.own, made);
        }
        fixes.set(at, made);
    }
    for (const offset of fixes.keys()) settled?.add(offset);
    // Only what changes.
    for (const [offset, to] of fixes) {
        const printed = Number(/^\d+/.exec(text.slice(offset))?.[0]);
        if (printed === to && (stamped.get(offset) ?? to) === to) fixes.delete(offset);
    }
    return fixes;
}
