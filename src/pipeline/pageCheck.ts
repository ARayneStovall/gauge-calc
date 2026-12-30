import type { StepsLink, SplitLink } from "../rules/links.js";
import type { Run } from "../rules/partCounts.js";

// Whether the stamped page still adds up where the stages found that it has
// to. Only links they found: a page with none broken can still be wrong.

// One link as arithmetic: total = fixed + each part times its weight. Numbers
// are named by where they're printed for the knitter's size.
export interface PageLink {
    total: { offset: number; value: number };
    parts: Array<{ offset: number; value: number; weight: number }>;
    fixed: number;
}

export function pageLinks(steps: StepsLink[], splits: SplitLink[], partRuns: Run[], numberAt: (offset: number) => number): PageLink[] {
    const links: PageLink[] = [
        ...steps.map(({ start, times, end, perTime, fixed }) => ({
            total: end,
            parts: [{ ...start, weight: 1 }, ...times ? [{ ...times, weight: perTime }] : []],
            fixed,
        })),
        ...splits.map(({ total, copies, parts }) => ({ total, parts: parts.map(p => ({ offset: p.offset, value: p.value, weight: copies * p.weight })), fixed: 0 })),
        ...partRuns.flatMap(run => run.total ? [{
            total: { offset: run.total.offset, value: numberAt(run.total.offset) },
            parts: run.numbers.map(n => ({ offset: n.offset, value: n.value, weight: n.weight })),
            fixed: 0,
        }] : []),
    ];
    // Only ones true of the pattern as printed.
    return links.filter(link => holds(link, ({ value }) => value));
}

const holds = ({ total, parts, fixed }: PageLink, valueOf: (n: { offset: number; value: number }) => number) =>
    parts.reduce((sum, part) => sum + part.weight * valueOf(part), fixed) === valueOf(total);

// A total the stamped page no longer keeps: what's printed there now, and
// what the numbers it's made of add up to.
export interface Unbalanced {
    offset: number;
    was: number;
    now: number;
    parts: number;
}

// One per total, in the pattern's order.
export function unbalancedTotals(links: PageLink[], stamped: Map<number, number>): Unbalanced[] {
    const valueOf = ({ offset, value }: { offset: number; value: number }) => stamped.get(offset) ?? value;
    const found = new Map<number, Unbalanced>();
    for (const link of links) {
        if (holds(link, valueOf)) continue;
        const parts = link.parts.reduce((sum, part) => sum + part.weight * valueOf(part), link.fixed);
        found.set(link.total.offset, { offset: link.total.offset, was: link.total.value, now: valueOf(link.total), parts });
    }
    return [...found.values()].sort((a, b) => a.offset - b.offset);
}
