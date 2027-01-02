import { fullSizeLists, type SizeList } from "./links.js";
import type { MatchContext } from "./matchRules.js";
import { isRatio } from "./rescale.js";
import type { PartsGiven } from "./saidIncreases.js";

// Sections that grow by so much a row, each ending in a list of its parts:
//   "... until 10 (12, 14) rows have been worked. Now: front 20 (22, 24) sts,
//   sleeve ... Continue until 20 (18, 18) rows have been worked ... Now: ..."
// Their rows follow the stitches, so for a knitter with many more rows to the
// inch than the pattern has, they come out too short. The stitch counts can't
// give, but rows with no increases after the last list make up the length.
// Sections that come out too long have no such way out, and get no note.

const FEWEST_SIZES = 3;
const MOST_BETWEEN = 2500;
// How far before the first list the rows that made it are.
const ROWS_BEFORE = 600;
// Stitches a part gains for each row, where its rows are counted from the last list.
const PER_ROW = [0.5, 1, 2];
// Shorter than this isn't worth a note.
const LEAST_INCHES = 0.5;
const WORKED = /\buntil\s+(\d+)(?:\s*[([][^a-z]*)?\s+(row|round|rnd)s\s+(?:have\s+been|are|were)\s+(?:worked|completed)\b/gi;
// A length to work to makes up for short sections itself.
const MEASURED = /\b(?:measures?|measuring)\b/i;
const MEASURED_WITHIN = 300;

interface Worked { at: number; values: number[]; now: number; isRound: boolean }

// `latest`: each number as it now is, by where it's printed; one that isn't
// there is as printed. `workedOut`: ones known to be right as they are, changed
// or not. `ratio`: the knitter's gauge over the pattern's.
export function plainRowsNotes(context: MatchContext, runs: PartsGiven[], latest: Map<number, number>, workedOut: Set<number>, ratio: { rows: number }, knitterRowsPer4in: number): Array<{ offset: number; needed: true; noRetry: true; text: string }> {
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES || !isRatio(ratio.rows)) return [];
    const mine = resolved.position - 1;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null));
    const nowOf = (list: SizeList) => latest.get(list.own) ?? list.values[mine]!;
    const workedIn = (from: number, to: number): Worked[] | null => {
        const found = [...text.slice(from, to).matchAll(WORKED)].map((match): Worked | null => {
            const start = from + match.index + /^until\s+/i.exec(match[0])![0].length;
            const isRound = !/^row/i.test(match[2]!);
            const list = all.find(l => l.start === start);
            if (list) return { at: list.own, values: list.values as number[], now: nowOf(list), isRound };
            // A size list that isn't one for every size can't be used.
            if (/[([]/.test(match[0])) return null;
            const value = Number(match[1]);
            return { at: start, values: Array(resolved.totalSizes).fill(value), now: latest.get(start) ?? value, isRound };
        });
        return found.every(w => w !== null) ? found : null;
    };
    const listsOf = (run: PartsGiven) => run.numbers.flatMap(n => all.find(l => l.own === n.offset) ?? []);
    // The rows between two lists, if they're counted from the first of them: some
    // part gains as many for each in every size, and does in the new numbers.
    const between = (run: PartsGiven, next: PartsGiven): Worked | null => {
        if (next.start <= run.end || next.start - run.end > MOST_BETWEEN) return null;
        const worked = workedIn(run.end, next.start);
        if (worked?.length !== 1) return null;
        const rows = worked[0]!;
        // With nothing changed, the knitter is told to work it out.
        if (![rows.at, ...next.numbers.map(n => n.offset)].some(at => latest.has(at))) return null;
        const grows = listsOf(next).some(to => listsOf(run).some(from => PER_ROW.some(each =>
            to.values.every((v, s) => v! - from.values[s]! === each * rows.values[s]!) && nowOf(to) - nowOf(from) === each * rows.now)));
        return grows ? rows : null;
    };

    const notes: ReturnType<typeof plainRowsNotes> = [];
    const inOrder = [...runs].sort((a, b) => a.start - b.start);
    for (let i = 0; i < inOrder.length; i++) {
        const first = inOrder[i]!, sections: Worked[] = [];
        let last = first;
        for (let rows; inOrder[i + 1] && (rows = between(last, inOrder[i + 1]!)); i++) {
            sections.push(rows);
            last = inOrder[i + 1]!;
        }
        if (!sections.length) continue;
        const before = workedIn(Math.max(0, first.start - ROWS_BEFORE), first.start)?.at(-1);
        if (before && !latest.has(before.at) && !workedOut.has(before.at)) continue;
        if (before) sections.unshift(before);
        if (MEASURED.test(text.slice(last.end, last.end + MEASURED_WITHIN))) continue;

        const short = sections.reduce((total, rows) => total + rows.values[mine]! * ratio.rows - rows.now, 0);
        // Less a hair, for thirds and sevenths that don't add up exactly.
        if (short / (knitterRowsPer4in / 4) < LEAST_INCHES - 1e-6) continue;
        // An even number ends on the same side.
        const more = Math.max(2, 2 * Math.round(short / 2));
        notes.push({ offset: last.numbers.at(-1)!.offset, needed: true, noRetry: true, text: `then work ${more} more ${sections.at(-1)!.isRound ? "rounds" : "rows"}, no increases` });
    }
    return notes;
}
