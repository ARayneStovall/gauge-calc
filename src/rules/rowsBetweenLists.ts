import { fullSizeLists, isStitchCount, type SizeList } from "./links.js";
import { isClaimed, type MatchContext } from "./matchRules.js";
import { isRatio } from "./rescale.js";
import type { PartsGiven } from "./saidIncreases.js";

// Rows worked between two lists of the same parts, where some parts grow with
// the rows:
//   "... until 10 (12, 14) rows have been worked. Now: left front 12 (13, 14)
//   sts, shoulder 9 (9, 11) sts, back ... Continue until 20 (18, 18) rows have
//   been worked, with a neck increase in every 4th row until 7 (7, 8) increases
//   have been worked. Now: left front 17 (18, 19) sts, sleeve 29 (27, 29) ..."
// Each part's gain has to be one of these in every size: none, as many for each
// row, or one in every so many rows, counted on from the rows before. Then the
// rows are as many as bring the parts that grow with them nearest to their new
// size, and the counts after them are what those rows make.

const FEWEST_SIZES = 3;
const MOST_BETWEEN = 2500;
// How far before a part list the rows that made it are.
const ROWS_BEFORE = 600;
// The most stitches a part gains in a row.
const MOST_PER_ROW = 2;
const ROWS_WORKED = /^[\s)\]]*(?:rows|rounds|rnds)\s+(?:have\s+been|are|were)\s+(?:worked|completed)/i;
const TIMES_WORKED = /^[\s)\]]*increases\s+(?:have\s+been|are|were)\s+(?:worked|completed)/i;
const EVERY = /\bevery\s+(\d+)(?:st|nd|rd|th)\s+(?:row|round|rnd)\b/gi;

// "every 4th row, counting from Row 5".
const EVERY_FROM = /\bevery\s+\d+(?:st|nd|rd|th)\s+(?:row|round|rnd)\s*,?\s*(?:counting|counted|starting|beginning)\s+(?:from|on|with|in)\s+(?:row|round|rnd)\s+(\d+)\b/gi;

type Sizes = Omit<SizeList, "values"> & { values: number[] };
// "every": one in each row of the cycle that's `phase` past a whole one.
type Gain = { kind: "none" } | { kind: "rows"; each: number } | { kind: "every"; phase: number };

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
// How many of rows from + 1 to `to` are `phase` past a multiple of `cycle`.
const falling = (from: number, to: number, cycle: number, phase: number) => Math.floor((to - phase) / cycle) - Math.floor((from - phase) / cycle);

// The new value for each number, by where the knitter's is printed. The
// arguments are saidIncreaseFixes()'s.
export function rowsBetweenFixes(context: MatchContext, runs: PartsGiven[], stamped: Map<number, number>, others: Map<number, number>, ratio: { sts: number; rows: number }, settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES || !isRatio(ratio.sts) || !isRatio(ratio.rows)) return fixes;
    const mine = resolved.position - 1;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null)) as Sizes[];
    const latest = (list: SizeList) => fixes.get(list.own) ?? others.get(list.own) ?? stamped.get(list.own) ?? list.values[mine]!;
    const followedBy = (words: RegExp) => (list: SizeList) => words.test(text.slice(list.end, list.end + 50)) && !isStitchCount(text, list);
    const listsOf = (run: PartsGiven): Sizes[] | null => {
        const lists = run.numbers.map(n => n.weight === 1 && !n.fixed ? all.find(l => l.own === n.offset) : undefined);
        return lists.length > 1 && lists.every(l => l !== undefined) ? lists : null;
    };

    const inOrder = [...runs].sort((a, b) => a.start - b.start);
    for (const [i, next] of inOrder.entries()) {
        const run = inOrder[i - 1];
        if (!run || next.start <= run.end || next.start - run.end > MOST_BETWEEN) continue;
        const was = listsOf(run), now = listsOf(next);
        if (!was || !now || was.length !== now.length) continue;
        const between = all.filter(list => list.start >= run.end && list.end <= next.start);
        const worked = between.filter(followedBy(ROWS_WORKED)), rows = worked[0];
        if (worked.length !== 1 || !rows || isClaimed(context, rows.own) || new Set(rows.values).size < 2) continue;
        const before = all.findLast(list => list.end <= run.start && run.start - list.end <= ROWS_BEFORE && followedBy(ROWS_WORKED)(list));
        const cycles = new Set([...text.slice(before?.end ?? run.end, next.start).matchAll(EVERY)].map(m => Number(m[1])));
        const cycle = cycles.size === 1 ? [...cycles][0]! : 0;

        // Even counts of rows can't tell Row 5 from Row 6, so it may have to say.
        const firsts = new Set([...text.slice(before?.end ?? run.end, next.start).matchAll(EVERY_FROM)].map(m => Number(m[1]) % cycle));

        const gains = now.map((list, k): Gain | null => {
            const gained = list.values.map((v, s) => v - was[k]!.values[s]!);
            if (gained.every(g => g === 0)) return { kind: "none" };
            for (let each = 1; each <= MOST_PER_ROW; each++) if (gained.every((g, s) => g === each * rows.values[s]!)) return { kind: "rows", each };
            if (!before || cycle < 2 || new Set(gained).size < 2) return null;
            const phases = [...Array(cycle).keys()].filter(phase => gained.every((g, s) => g === falling(before.values[s]!, before.values[s]! + rows.values[s]!, cycle, phase)));
            const fits = phases.length === 1 || firsts.size !== 1 ? phases : phases.filter(phase => firsts.has(phase));
            return fits.length === 1 ? { kind: "every", phase: fits[0]! } : null;
        });
        if (!gains.every(g => g !== null)) continue;
        const withRows = gains.flatMap((g, k) => g.kind === "rows" ? [{ list: now[k]!, from: was[k]!, each: g.each }] : []);
        if (!withRows.length) continue;

        // Two sleeves are one count. An even number of rows in every size ends
        // on the same side, and stays even.
        const aims = withRows.filter((a, k) => withRows.findIndex(b => b.list.values.join() === a.list.values.join()) === k);
        const off = (n: number) => sum(aims.map(a => Math.abs(latest(a.from) + a.each * n - a.list.values[mine]! * ratio.sts)));
        const aim = rows.values[mine]! * ratio.rows;
        const step = rows.values.every(v => v % 2 === 0) ? 2 : 1;
        let best = step;
        for (let n = step; n <= 3 * Math.max(aim, rows.values[mine]!); n += step) {
            if (off(n) < off(best) || off(n) === off(best) && Math.abs(n - aim) < Math.abs(best - aim)) best = n;
        }

        const set = new Map([[rows.own, best]]);
        for (const { list, from, each } of withRows) set.set(list.own, latest(from) + each * best);
        gains.forEach((g, k) => { if (g.kind === "none") set.set(now[k]!.own, latest(was[k]!)); });

        // The ones in every so many rows, up to as many as the rows have room
        // for. A limit on how many ("until 7 increases have been worked") can
        // stop them where the parts make up one they're equal to, like two
        // fronts and a back.
        const sides = gains.flatMap((g, k) => g.kind === "every" ? [{ list: now[k]!, from: was[k]!, phase: g.phase }] : []);
        if (sides.length && before) {
            const phase = sides[0]!.phase;
            if (sides.some(s => s.phase !== phase || s.from.values.join() !== sides[0]!.from.values.join() || latest(s.from) !== latest(sides[0]!.from))) continue;
            const start = latest(sides[0]!.from), had = latest(before);
            const room = falling(had, had + best, cycle, phase);
            const limits = between.filter(list => followedBy(TIMES_WORKED)(list) && !isClaimed(context, list.own));
            // What the limit counts besides these, the same in every size.
            const besides = limits.length === 1 ? new Set(limits[0]!.values.map((v, s) => v - falling(0, before.values[s]! + rows.values[s]!, cycle, phase))) : null;
            let more = room;
            if (besides?.size === 1) {
                const whole = now.find((list, k) => gains[k]!.kind === "none" && list.values.every((v, s) => v === sum(sides.map(side => side.list.values[s]!))));
                if (whole) more = Math.min(room, Math.max(0, Math.round(set.get(whole.own)! / sides.length) - start));
                set.set(limits[0]!.own, [...besides][0]! + falling(0, had, cycle, phase) + more);
            }
            for (const side of sides) set.set(side.list.own, start + more);
        }
        for (const [offset, to] of set) fixes.set(offset, to);
    }
    for (const offset of fixes.keys()) settled?.add(offset);
    // Only what changes.
    for (const [offset, to] of fixes) {
        const printed = Number(/^\d+/.exec(text.slice(offset))![0]);
        if (printed === to && (stamped.get(offset) ?? to) === to) fixes.delete(offset);
    }
    return fixes;
}
