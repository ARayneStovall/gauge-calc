import { fullSizeLists, isStitchCount, type SizeList, type SplitPart } from "./links.js";
import { isClaimed, type MatchContext } from "./matchRules.js";
import { isRatio } from "./rescale.js";

// Rounds that say how many stitches they add, between two lists of part counts:
//   "Now: front 30 (34, 38) sts, back 30 (34, 38) sts. Round 1: ... 4 sts
//   increased. Round 2: ... 4 sts increased. Repeat the last 2 rounds until 12
//   rounds have been worked. Now: front 54 (58, 62) sts, ..."
// Rounds times stitches has to be what the parts gain in every size. Then the
// rounds are as many as bring the parts nearest to their new size, and the
// counts after them are what that many make. The rounds themselves aren't read.

const FEWEST_SIZES = 3;
// The furthest apart two part lists can be.
const MOST_BETWEEN = 2500;
// Where a count can be given again.
const NAMED_AGAIN = 3000;
const ROW = String.raw`(?:rows|rounds|rnds)`;
const SAID = /\b(\d+)\s+(?:sts|stitches)\s+(increased|decreased)\b/gi;
const REPEATED = new RegExp(String.raw`\brepeat(?:ing)?\s+(?:the\s+)?(?:last|previous)\s+(\d+)\s+${ROW}\b`, "gi");
const WORKED = new RegExp(String.raw`\buntil\s+(\d+)(?:\s*[([][^a-z]*)?\s+${ROW}\s+(?:have\s+been|are|were)\s+(?:worked|completed)\b`, "gi");

// A part list: where it is, and the numbers in it (see partCounts.ts).
export interface PartsGiven {
    start: number;
    end: number;
    numbers: SplitPart[];
}

interface Given { list: SizeList; part: string }

// "59 (57) sts", "59 (57) sleeve stitches".
const PART_STITCHES = /^[\s)\]]*(front|back|sleeve|shoulder)\s+(?:sts|stitches)\b/i;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

// The new value for each number, by where the knitter's is printed. `stamped`:
// the numbers as they are now. `others`: what other rules set after that.
// `ratio`: the knitter's gauge over the pattern's. `settled` gets every number
// worked out, also those that stay the same.
export function saidIncreaseFixes(context: MatchContext, runs: PartsGiven[], stamped: Map<number, number>, others: Map<number, number>, ratio: { sts: number; rows: number }, settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES || !isRatio(ratio.sts) || !isRatio(ratio.rows)) return fixes;
    const mine = resolved.position - 1, sizes = [...Array(resolved.totalSizes).keys()];
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null));
    const latest = (list: SizeList) => fixes.get(list.own) ?? others.get(list.own) ?? stamped.get(list.own) ?? list.values[mine]!;
    // Null if any number isn't one part's stitches, given for every size.
    const givenIn = (run: PartsGiven): Given[] | null => {
        const given = run.numbers.map(n => {
            const list = all.find(l => l.own === n.offset);
            return list && n.parts.length === 1 && n.weight === 1 && !n.fixed ? { list, part: n.parts[0]! } : null;
        });
        return given.length > 1 && given.every(g => g !== null) ? given : null;
    };

    const inOrder = [...runs].sort((a, b) => a.start - b.start);
    for (const [i, next] of inOrder.entries()) {
        const run = inOrder[i - 1];
        if (!run || next.start <= run.end || next.start - run.end > MOST_BETWEEN) continue;
        const between = text.slice(run.end, next.start);
        const said = [...between.matchAll(SAID)], repeated = [...between.matchAll(REPEATED)], worked = [...between.matchAll(WORKED)];
        // The same change every time, and only one number of rounds to work.
        const changes = new Set(said.map(m => Number(m[1]) * (/^i/i.test(m[2]!) ? 1 : -1)));
        if (changes.size !== 1 || repeated.length !== 1 || worked.length !== 1) continue;
        const each = [...changes][0]!, step = Number(repeated[0]![1]);
        const start = run.end + worked[0]!.index + /^until\s+/i.exec(worked[0]![0])![0].length;
        const list = all.find(l => l.start === start);
        const rounds = list ? list.values as number[] : sizes.map(() => Number(worked[0]![1]));
        const own = list?.own ?? start;
        // A size list that isn't one for every size can't be used.
        if (!list && /[([]/.test(worked[0]![0]) || step < 1 || isClaimed(context, own)) continue;
        const was = givenIn(run), now = givenIn(next);
        if (!was || !now) continue;

        // What each count is made from: the one in its place among its part's,
        // or all of them together (two fronts that are now one).
        const made = now.map(({ list: to, part }) => {
            const before = was.filter(g => g.part === part), after = now.filter(g => g.part === part);
            const from = before.length === after.length ? [before[after.findIndex(g => g.list === to)]!] : after.length === 1 ? before : [];
            // By size, what it gains each time the repeated rounds are worked.
            const gains = sizes.map(s => (to.values[s]! - sum(from.map(g => g.list.values[s]!))) * step / rounds[s]!);
            return from.length && gains.every(g => g === gains[0]) && Number.isInteger(gains[0]) ? { to, part, from: from.map(g => g.list), gain: gains[0]! } : null;
        });
        const used = new Set(made.flatMap(m => m?.from ?? []));
        if (!made.every(m => m !== null) || used.size !== was.length) continue;
        if (!sizes.every(s => sum(now.map(g => g.list.values[s]!)) - sum(was.map(g => g.list.values[s]!)) === each * rounds[s]!)) continue;

        const makes = ({ from, gain }: typeof made[number], n: number) => sum(from.map(latest)) + gain * n / step;
        // Two sleeves are one count: they don't outweigh the back.
        const aims = made.filter((m, k) => made.findIndex(other => other.to.values.join() === m.to.values.join()) === k);
        const off = (n: number) => sum(aims.map(m => Math.abs(makes(m, n) - m.to.values[mine]! * ratio.sts)));
        const printed = rounds[mine]!, aim = printed * ratio.rows;
        let best: number | null = null;
        // Whole repeats more or fewer, and never fewer than are written out.
        for (let n = printed % step || step; n <= 3 * Math.max(aim, printed); n += step) {
            if (n < said.length || made.some(m => makes(m, n) < 1)) continue;
            if (best === null || off(n) < off(best) || off(n) === off(best) && Math.abs(n - aim) < Math.abs(best - aim)) best = n;
        }
        if (best === null) continue;
        const set = new Map([[own, best]]);
        for (const m of made) set.set(m.to.own, makes(m, best));
        // And where the same count is given again further on.
        for (const again of all) {
            const named = PART_STITCHES.exec(text.slice(again.end, again.end + 30))?.[1]?.toLowerCase();
            if (set.has(again.own) || !named && !isStitchCount(text, again)) continue;
            const same = made.filter(({ to }) => again.start >= to.start && again.start - to.end <= NAMED_AGAIN && again.values.every((v, k) => v === to.values[k]));
            // Two parts can be printed with the same counts and get different
            // ones: the part it names, or none if that doesn't settle it.
            const own = same.filter(m => m.part === named);
            const counts = new Set((own.length ? own : same).filter(m => latest(again) === latest(m.to)).map(m => makes(m, best)));
            if (counts.size === 1) set.set(again.own, [...counts][0]!);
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
