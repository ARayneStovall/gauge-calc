import { fullSizeLists, isStitchCount, type SizeList } from "../rules/links.js";
import type { MatchContext } from "../rules/matchRules.js";

// An increase or decrease worked evenly all the way round, with the total it
// makes: "*K3, M1; rep from * to end – 36 sts increased, 144 sts". The knit
// stitches between stay as printed at any gauge; how many times they're worked,
// and so the total, follow from the stitches the round starts with. Scaled one
// by one they stop agreeing with it.
//
// Totals are printed as a size list, or in a paragraph for each size. Either
// way the arithmetic has to hold in every size before anything is changed.

interface Printed {
    offset: number;
    value: number;
}

interface Round {
    // In the pattern's text.
    start: number;
    end: number;
    // Stitches one repeat uses up, and adds (1) or takes away (-1).
    uses: number;
    change: 1 | -1;
    // The knitter's numbers: the repeats as a count of stitches changed, the
    // total, and the stitches knitted after the last repeat ("to last 8 sts, k8").
    changed: Printed | null;
    total: Printed;
    rest: Printed[];
    // What the round starts with and makes, by size.
    starts: number[] | null;
    totals: number[];
    restBySize: number[];
    usesBySize: number[];
}

const ROUND = /\*\s*\[?\s*k(?:nit)?\s*(\d+)\s*,\s*(m1[lr]?|ll[1i]|yo|kfb|k2tog|ssk)\s*\]?\s*;?\s*(?:rep|repeat)\s+from\s+\*\s*(?:(?:to|until)\s+(?:the\s+)?(?:end(?:\s+of\s+(?:the\s+)?(?:round|rnd))?)|(?:to|until)\s+(?:the\s+)?last\s+(\d+)\s+(?:sts?|stitches)\s*,\s*k(?:nit)?\s*(\d+))/dgi;
// "– 36 sts increased, 144 sts".
const STATED = /^\s*\.?\s*[-–—(=]*\s*(\d+)\s+(?:sts?|stitches)\s+(increased|decreased)\s*,\s*(\d+)\s+(?:sts?|stitches)\b/di;
// How far before a round the count it starts from is printed, and how far after
// the last one the parts it's split into are.
const START_WITHIN = 2500;
const PARTS_WITHIN = 900;

function readRound(match: RegExpMatchArray & { indices?: RegExpIndicesArray }) {
    const knits = Number(match[1]);
    const stitch = match[2]!.toLowerCase();
    const isDecrease = stitch === "k2tog" || stitch === "ssk";
    const rest = match[3] === undefined ? [] : [3, 4].map(i => ({ offset: match.indices![i]![0], value: Number(match[i]) }));
    return {
        start: match.index!,
        end: match.index! + match[0].length,
        uses: knits + (isDecrease ? 2 : stitch === "kfb" ? 1 : 0),
        change: (isDecrease ? -1 : 1) as 1 | -1,
        rest,
    };
}

// The size a "Size X:" paragraph is for, when the round is in one.
function paragraphSize(context: MatchContext, at: number): number {
    const label = /\bSizes?\s+([\w/]+)\s*:\s*$/i.exec(context.patternText.slice(Math.max(0, at - 30), at))?.[1];
    return label === undefined ? -1 : context.resolved!.labels.findIndex(l => l.toLowerCase() === label.toLowerCase());
}

export function findEvenRounds(context: MatchContext): Round[] {
    const { patternText: text, resolved } = context;
    if (!resolved) return [];
    const sizes = resolved.totalSizes;
    const own = resolved.position - 1;
    const lists = fullSizeLists(context);
    const rounds: Round[] = [];
    const matches = [...text.matchAll(ROUND)];

    for (let i = 0; i < matches.length; i++) {
        const first = readRound(matches[i]!);
        if (paragraphSize(context, first.start) === 0) {
            const paragraphs = matches.slice(i, i + sizes).flatMap((match, size) => {
                const round = readRound(match);
                const stated = STATED.exec(text.slice(round.end, round.end + 80));
                if (paragraphSize(context, round.start) !== size || !stated || (stated[2]!.toLowerCase() === "decreased") !== (round.change < 0)) return [];
                const printed = (group: number) => ({ offset: round.end + stated.indices![group]![0], value: Number(stated[group]) });
                return [{ round, changed: printed(1), total: printed(3) }];
            });
            const starts = paragraphs.map(p => p.total.value - p.round.change * p.changed.value);
            const holds = paragraphs.length === sizes && paragraphs.every(({ round, changed }, size) =>
                starts[size] === changed.value * round.uses + (round.rest[0]?.value ?? 0) && round.rest[0]?.value === round.rest[1]?.value);
            if (!holds) continue;
            const mine = paragraphs[own]!;
            rounds.push({
                ...mine.round, start: first.start, end: paragraphs.at(-1)!.total.offset, changed: mine.changed, total: mine.total,
                starts, totals: paragraphs.map(p => p.total.value),
                usesBySize: paragraphs.map(p => p.round.uses), restBySize: paragraphs.map(p => p.round.rest[0]?.value ?? 0),
            });
            i += sizes - 1;
            continue;
        }
        const total = lists.find(l => l.start >= first.end && l.start - first.end <= 6 && isStitchCount(text, l));
        if (!total || total.values.some(v => v === null) || first.rest[0]?.value !== first.rest[1]?.value) continue;
        rounds.push({
            ...first, end: total.end, changed: null, total: { offset: total.own, value: total.values[own]! },
            starts: null, totals: total.values as number[],
            usesBySize: Array(sizes).fill(first.uses), restBySize: Array(sizes).fill(first.rest[0]?.value ?? 0),
        });
    }
    return rounds;
}

// Whether this round can start from these counts, one per size.
function startsFrom(round: Round, from: Array<number | null>): boolean {
    return from.every((start, size) => {
        if (start === null) return false;
        if (round.starts) return start === round.starts[size];
        const changed = (round.totals[size]! - start) * round.change;
        return changed > 0 && start === changed * round.usesBySize[size]! + round.restBySize[size]!;
    });
}

// The two counts after the last round that the body and sleeves are split into:
// its total is twice each, in every size.
function findParts(context: MatchContext, lists: SizeList[], round: Round): [SizeList, SizeList] | null {
    const after = lists.filter(l => l.start >= round.end && l.start - round.end <= PARTS_WITHIN);
    for (const sleeve of after) {
        // A size that couldn't be read would count as no stitches.
        if (sleeve.values.includes(null) || !/^[\s)\]]*sleeve\s+(?:sts?|stitches)\b/i.test(context.patternText.slice(sleeve.end, sleeve.end + 25))) continue;
        const body = after.find(l => l !== sleeve && !l.values.includes(null) && isStitchCount(context.patternText, l) && round.totals.every((total, size) => total === 2 * (sleeve.values[size]! + l.values[size]!)));
        if (body) return [sleeve, body];
    }
    return null;
}

export interface SettledRounds {
    // New numbers by where they're printed.
    fixes: Map<number, number>;
    notes: Array<{ offset: number; needed: true; noRetry: true; text: string }>;
    // Each total worked out: what's printed there for the knitter, and now.
    totals: Array<{ offset: number; was: number; now: number }>;
}

// Works each round out from what it starts with, as stamped.
export function settleEvenRounds(context: MatchContext, rounds: Round[], stamped: Map<number, number>): SettledRounds {
    const settled: SettledRounds = { fixes: new Map(), notes: [], totals: [] };
    if (!rounds.length) return settled;
    const own = context.resolved!.position - 1;
    const lists = fullSizeLists(context);
    // Totals worked out so far, for the rounds that start from them.
    const made: Array<{ round: Round; now: number }> = [];
    rounds.forEach((round, i) => {
        const previous = made.findLast(m => round.start - m.round.end <= START_WITHIN && startsFrom(round, m.round.totals));
        const list = previous ? undefined : lists.findLast(l => l.end <= round.start && round.start - l.end <= START_WITHIN
            && isStitchCount(context.patternText, l) && startsFrom(round, l.values));
        const start = previous?.now ?? (list && stamped.get(list.own));
        if (start === undefined) return;
        const printedStart = previous ? previous.round.totals[own]! : list!.values[own]!;
        if (start === printedStart) {
            made.push({ round, now: round.total.value });
            return;
        }
        let changed = Math.floor(start / round.uses);
        // The last round of a yoke is matched to the parts it's split into.
        const isUsedAgain = rounds.slice(i + 1).some(next => next.start - round.end <= START_WITHIN && startsFrom(next, round.totals));
        const parts = isUsedAgain ? null : findParts(context, lists, round);
        if (parts) {
            const [sleeve, body] = parts.map(l => stamped.get(l.own));
            if (sleeve !== undefined && body !== undefined) {
                const needed = (2 * (sleeve + body) - start) * round.change;
                const left = start - needed * round.uses;
                if (needed > 0 && left >= 0 && left < 2 * round.uses) changed = needed;
            }
        }
        if (changed <= 0) return;
        const rest = start - changed * round.uses;
        const total = start + round.change * changed;
        made.push({ round, now: total });
        settled.fixes.set(round.total.offset, total);
        settled.totals.push({ offset: round.total.offset, was: round.total.value, now: total });
        if (round.changed) settled.fixes.set(round.changed.offset, changed);
        for (const printed of round.rest) settled.fixes.set(printed.offset, rest);
        // With nothing left over, "to last 0 sts, k0" is the end of the round.
        const note = round.rest.length ? rest === 0 && "rep to end" : rest > 0 && `${changed} reps, then k${rest}`;
        if (note) settled.notes.push({ offset: round.total.offset, needed: true, noRetry: true, text: note });
    });
    return settled;
}
