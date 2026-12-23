import type { MatchContext } from "../rules/matchRules.js";
import { Placements, readPhrase, result, type Gauge, type Printed, type YokeResult } from "./placements.js";
import { considerCandidate, evenRange } from "../rules/solver.js";
import { stitchesToInches, rowsToInches } from "../rules/units.js";

// Cardigans that start with a garter collar, like Harvest: the yoke is picked up
// along the collar's edge, increased at four raglan markers and the neck edges,
// and split into body and sleeves. Every count follows from a few choices, so
// those are searched for the set that comes closest to the pattern in inches.

// The choices everything else follows from.
export interface CollarYoke {
    collar: number;
    ridges: number;
    // Stitches each sleeve and the back start on. The fronts start on 3.
    sleeveStart: number;
    backStart: number;
    // Times rows 1-4 are worked, and rows 5-8, which increase on every row.
    slow: number;
    fast: number;
    underarm: number;
    // Neck increases still to work after the sleeves are separated.
    neck: number;
    decreases: number;
    // Rounds from one sleeve decrease to the next.
    every: number;
    // Inches of sleeve the pattern leaves for the decreases.
    decreaseLength: number;
}

const FRONT_START = 3;
const ROWS_PER_REPEAT = 4;
// The two edges beside the fronts are the collar without its first two stitches.
const COLLAR_EDGE = 2;

// Every count in the pattern that follows from those choices.
export function collarYokeCounts(y: CollarYoke) {
    const edge = y.collar - COLLAR_EDGE;
    const pickUp = 2 * y.sleeveStart + y.backStart;
    const at = (slow: number, fast: number) => {
        const front = FRONT_START + 3 * slow + 5 * fast;
        const sleeve = y.sleeveStart + 4 * slow + 8 * fast;
        const back = y.backStart + 4 * slow + 8 * fast;
        return { front, sleeve, back, total: 2 * (edge + front + sleeve) + back };
    };
    const slowEnd = at(y.slow, 0);
    const end = at(y.slow, y.fast);
    const body = end.total - 2 * end.sleeve + 2 * y.underarm;
    const top = end.sleeve + y.underarm;
    return {
        edge, pickUp, between: pickUp + 2 * FRONT_START, start: at(0, 0).total, slowEnd, end, body, full: body + 2 * y.neck, top,
        cuff: top - 2 * y.decreases, collarRows: 2 * y.ridges + 1, yokeRows: ROWS_PER_REPEAT * (y.slow + y.fast),
        neckRows: ROWS_PER_REPEAT * (y.slow + y.fast + y.neck),
    };
}

// A gauge above this is a slip of the keyboard, and too many rows to search.
const MOST_PER_4_INCHES = 200;
// Underarms, fronts and the neck edge can be this far off in inches before it counts against a
// yoke. Closer than this is down to rounding to whole stitches.
const ROUNDING_OFF = 0.4;
// How far past their part of the sleeve the decreases may run, in inches.
const MOST_OVERRUN = 0.25;
// Furthest the yoke may end up from the pattern's depth, in inches.
const MOST_OFF = 2.2;
// Leaving out rows 5-8 changes how the pattern is knit, so it's only done when
// the yoke's depth or its start would otherwise be more than this far off, and
// comes at least this much closer without them.
const MOST_OFF_WITH_FAST_ROWS = 0.4;
const LEAST_GAIN = 0.1;

// The yoke nearest the pattern's size at the knitter's gauge. Stitch counts stay
// even, so the sleeves can be decreased two at a time and the underarm halves.
// The depth and the sleeves count double, since those are the least forgiving.
// With `keepFast`, rows 5-8 are never left out.
export function rescaleCollarYoke(old: CollarYoke, pattern: Gauge, knitter: Gauge, keepFast = false): CollarYoke | null {
    if (!(pattern.sts > 0 && pattern.rows > 0 && knitter.sts > 0 && knitter.rows > 0)) return null;
    if (knitter.sts > MOST_PER_4_INCHES || knitter.rows > MOST_PER_4_INCHES) return null;
    const stitches = knitter.sts / pattern.sts;
    const rows = knitter.rows / pattern.rows;
    const was = collarYokeCounts(old);
    const stsOff = (count: number, printed: number) => stitchesToInches(count, knitter) - stitchesToInches(printed * stitches, knitter);
    const rowsOff = (count: number, printed: number) => rowsToInches(count, knitter) - rowsToInches(printed * rows, knitter);
    const collar = Math.max(4, 2 * Math.round(old.collar * stitches / 2));
    const ridges = Math.max(1, Math.round((was.collarRows * rows - 1) / 2));

    const sleeveStarts = evenRange(old.sleeveStart * stitches, 4, 4);
    const backStarts = evenRange(old.backStart * stitches, 6, 6);
    const underarms = evenRange(old.underarm * stitches, 5, 2);
    const idealNeck = Math.round(old.neck * rows);
    const mostRepeats = Math.ceil((was.yokeRows * rows + MOST_OFF * knitter.rows / 4) / ROWS_PER_REPEAT);

    const tooFar = (off: number) => Math.max(0, Math.abs(off) - ROUNDING_OFF);
    const search = (fewestFast: number, mostFast: number): CollarYoke | null => {
        let best: CollarYoke | null = null;
        let bestError = Infinity;
        let ranked: { value: CollarYoke; error: number } | null = null;
        for (let slow = 1; slow <= mostRepeats; slow++) {
            for (let fast = fewestFast; fast <= Math.min(mostFast, mostRepeats - slow); fast++) {
                const depth = rowsOff(ROWS_PER_REPEAT * (slow + fast), was.yokeRows);
                if (Math.abs(depth) > MOST_OFF) continue;
                for (const sleeveStart of sleeveStarts) {
                    const { end } = collarYokeCounts({ ...old, collar, sleeveStart, slow, fast });
                    const soFar = (2 * depth) ** 2 + stsOff(sleeveStart, old.sleeveStart) ** 2 + stsOff(end.sleeve, was.end.sleeve) ** 2
                        + (2 * tooFar(stsOff(end.front, was.end.front))) ** 2;
                    // The rest can only add to it.
                    if (soFar >= bestError) continue;
                    for (const backStart of backStarts) for (const underarm of underarms) {
                        for (let neck = Math.max(1, idealNeck - 4); neck <= idealNeck + 4; neck++) {
                            const option = { ...old, collar, ridges, sleeveStart, backStart, slow, fast, underarm, neck };
                            const now = collarYokeCounts(option);
                            const underarmOff = stsOff(underarm, old.underarm);
                            const error = soFar + (2 * stsOff(now.top, was.top)) ** 2 + stsOff(now.full, was.full) ** 2
                                + stsOff(now.end.back, was.end.back) ** 2 + rowsOff(now.neckRows, was.neckRows) ** 2
                                // Two sleeves and the back, rounded the same way, add up.
                                + (2 * tooFar(stsOff(now.pickUp, was.pickUp))) ** 2
                                + stsOff(backStart, old.backStart) ** 2 + (0.7 * underarmOff) ** 2 + (2 * tooFar(underarmOff)) ** 2;
                            ranked = considerCandidate(ranked, option, error);
                            if (ranked?.value === option) bestError = ranked.error;
                        }
                    }
                }
            }
        }
        return ranked?.value ?? best;
    };

    // Child sizes have no rows 5-8 to work.
    let best = old.fast > 0 ? search(1, Infinity) : search(0, 0);
    const howFarOff = (y: CollarYoke) => [rowsOff(collarYokeCounts(y).yokeRows, was.yokeRows), stsOff(y.sleeveStart, old.sleeveStart), stsOff(y.backStart, old.backStart)].map(Math.abs);
    if (old.fast > 0 && !keepFast) {
        const without = search(0, Infinity);
        const off = without && howFarOff(without);
        if (!best || (off && howFarOff(best).some((kept, i) => kept > MOST_OFF_WITH_FAST_ROWS && off[i]! <= kept - LEAST_GAIN))) best = without;
    }
    if (!best) return null;

    const { top } = collarYokeCounts(best);
    const decreases = Math.max(1, Math.round((top - was.cuff * stitches) / 2));
    let every = Math.max(2, Math.round(old.decreases * old.every * rows / decreases));
    // Finishing a little early leaves plain rounds to work, but finishing late
    // makes the sleeve too long.
    const length = Math.max(old.decreaseLength, old.decreases * old.every / pattern.rows * 4);
    if (decreases * every / knitter.rows * 4 > length + MOST_OVERRUN) every = Math.max(2, Math.floor(length * knitter.rows / 4 / decreases));
    return top - 2 * decreases > 0 ? { ...best, decreases, every } : null;
}

// "3 sts in every 4 rows": the simplest rate that picks up about the right number.
export function pickUpRate(stitches: number, rows: number): [number, number] {
    const closeEnough = 3;
    let best: [number, number] = [1, 1];
    let bestError = Infinity;
    for (let every = 1; every <= Math.max(1, rows); every++) {
        const count = Math.max(1, Math.round(every * stitches / rows));
        const error = Math.abs(count / every * rows - stitches);
        if (error < bestError) [best, bestError] = [[count, every], error];
        if (error <= closeEnough) break;
    }
    return best;
}

type Counts = ReturnType<typeof collarYokeCounts>;
// A printed number, and how to work it out.
type Line = [Printed | undefined, (y: CollarYoke, c: Counts) => number];

interface ReadYoke {
    yoke: CollarYoke;
    lines: Line[];
    rate: Printed[];
    fast: Printed | undefined;
    cuff: Printed;
}

// How many sizes there are in the list right after a phrase.
function listLength(context: MatchContext, phrase: RegExp): number {
    const match = phrase.exec(context.patternText);
    return match ? context.slots.get(match.index + match[0].length)?.length ?? 0 : 0;
}

// The inches of sleeve from the first decrease to the plain part before the cuff:
// "until sleeve measures 6 ... until sleeve measures 15". 0 if it doesn't say.
function readDecreaseLength({ patternText, slots, resolved }: MatchContext): number {
    const [begin, end] = [...patternText.matchAll(/until\s+sleeve\s+measures\s+(?=\d)/gi)].map(match => {
        const listStart = match.index + match[0].length;
        const own = [...slots].find(([, slot]) => slot.listStart === listStart && slot.length === resolved!.totalSizes && slot.slot === resolved!.position);
        return own ? parseFloat(patternText.slice(own[0])) : NaN;
    });
    return end! > begin! ? end! - begin! : 0;
}

// Where a knitter comes to rows 5-8: "Adult sizes: Row 5", or just "Row 5". Their
// number of times is printed after them, too late to say they should be skipped.
function fastRowsStart(patternText: string, times: number): number {
    return [...patternText.slice(0, times).matchAll(/(?:adult\s+sizes:\s*)?\brow\s+5\b/gi)].at(-1)?.index ?? times;
}

// One size's numbers, or null if they aren't all there or don't add up.
function readSize(context: MatchContext, position: number): ReadYoke | null {
    const { totalSizes } = context.resolved!;
    const sized = (at: number, sizes: number): MatchContext => ({ ...context, resolved: { ...context.resolved!, position: at, totalSizes: sizes } });
    const all = sized(position, totalSizes);
    // Rows 5-8 are only for the adult sizes, which come last, and the neck's
    // rows 1-4 only for the sizes that come first.
    const fastSizes = listLength(context, /rows\s+5-8\s+a\s+total\s+of\s+(?=\d)/i);
    const neckSizes = [...context.patternText.matchAll(/rows\s+1-4\s+a\s+total\s+of\s+(?=\d)/gi)]
        .map(m => context.slots.get(m.index + m[0].length)?.length ?? 0)[1] ?? 0;
    const adult = position - (totalSizes - fastSizes);
    const hasFast = fastSizes > 0 && adult > 0;

    const [castOn] = readPhrase(all, "cast on #sts provisionally");
    const [ridges] = readPhrase(all, "rows 1-2 a total of #times; this creates the same number of garter ridges");
    const [collarRows] = readPhrase(all, "this is a total of #rows worked");
    const [pickUp] = readPhrase(all, "pick up and knit a total of #sts along the edge of the collar");
    const [rate] = readPhrase(all, "rate of approximately #sts in every #rows");
    const [start] = readPhrase(all, String.raw`\[#total sts,#sts at each garter edge,#sts in between\]`);
    // The names here are one part off: these are a sleeve, the back and a sleeve.
    const [setup] = readPhrase(all, String.raw`\(front\) p#, PM, \(sleeve\) p#, PM, \(back\) p#, PM`);
    const [startAgain] = readPhrase(all, String.raw`\(garter edge\) \[#total sts\]`);
    const parts = String.raw`\[#total sts,#sts at each garter edge,#sts at each front,#sts at each sleeve, and #at back\]`;
    const [slow] = readPhrase(all, String.raw`rows 1-4 a total of #times\. ${parts}`);
    const [held] = readPhrase(all, String.raw`\(left front\), place the next #sts on hold`);
    const [underarm] = readPhrase(all, "cast on #using backwards loop method");
    const [back] = readPhrase(all, String.raw`\(left underarm\), knit #sts`);
    const [body] = readPhrase(all, "there are #body sts");
    const [neck] = readPhrase(sized(position, neckSizes), String.raw`rows 1-4 a total of #times\. \[#sts\]`);
    const [firstHalf] = readPhrase(all, "pick up and knit #sts, knit around");
    const [secondHalf] = readPhrase(all, "pick up and knit a further #sts at underarm");
    const [top] = readPhrase(all, String.raw`in the round\. \[#sts\]`);
    const [sleeve] = readPhrase(all, String.raw`\[2 sts dec\] knit #rounds\. work these #rounds a total of #times\. \[#sts\]`);
    if (!castOn || !ridges || !collarRows || !pickUp || !rate || !start || !setup || !startAgain || !slow || !held || !underarm || !back || !body || !neck || !firstHalf || !secondHalf || !top || !sleeve) return null;

    const adults = sized(adult, fastSizes);
    const [fast] = hasFast ? readPhrase(adults, "rows 5-8 a total of #times") : [];
    const end = hasFast ? readPhrase(adults, parts)[0] : undefined;
    if (hasFast && (!fast || !end)) return null;

    const yoke: CollarYoke = {
        collar: castOn[0]!.value, ridges: ridges[0]!.value, sleeveStart: setup[0]!.value, backStart: setup[1]!.value,
        slow: slow[0]!.value, fast: fast?.[0]!.value ?? 0, underarm: underarm[0]!.value, neck: neck[0]!.value,
        decreases: sleeve[2]!.value, every: sleeve[1]!.value,
        decreaseLength: readDecreaseLength(all),
    };
    const lines: Line[] = [
        [castOn[0], y => y.collar], [ridges[0], y => y.ridges], [collarRows[0], (_, c) => c.collarRows], [pickUp[0], (_, c) => c.pickUp],
        [start[0], (_, c) => c.start], [start[1], (_, c) => c.edge], [start[2], (_, c) => c.between],
        [setup[0], y => y.sleeveStart], [setup[1], y => y.backStart], [setup[2], y => y.sleeveStart], [startAgain[0], (_, c) => c.start],
        [slow[0], y => y.slow], [slow[1], (_, c) => c.slowEnd.total], [slow[2], (_, c) => c.edge],
        [slow[3], (_, c) => c.slowEnd.front], [slow[4], (_, c) => c.slowEnd.sleeve], [slow[5], (_, c) => c.slowEnd.back],
        ...(end ? [
            [end[0], (_, c) => c.end.total], [end[1], (_, c) => c.edge], [end[2], (_, c) => c.end.front], [end[3], (_, c) => c.end.sleeve], [end[4], (_, c) => c.end.back],
        ] as Line[] : []),
        [held[0], (_, c) => c.end.sleeve], [underarm[0], y => y.underarm], [back[0], (_, c) => c.end.back], [body[0], (_, c) => c.body],
        [neck[0], y => y.neck], [neck[1], (_, c) => c.full], [firstHalf[0], y => y.underarm / 2], [secondHalf[0], y => y.underarm / 2],
        [top[0], (_, c) => c.top], [sleeve[0], y => y.every - 1], [sleeve[1], y => y.every], [sleeve[2], y => y.decreases], [sleeve[3], (_, c) => c.cuff],
    ];
    const counts = collarYokeCounts(yoke);
    if (lines.some(([printed, count]) => printed?.value !== count(yoke, counts))) return null;
    return { yoke, lines, rate, fast: fast?.[0], cuff: sleeve[3]! };
}

// Why this stays its own reader: its counts follow from a few choices that are searched together, not from a plain increase round that adds 8 a time.
// With this reader off, the dataset runs for its pattern lose stamps (400 fewer across 12 runs,
// compared at four gauges).
export function readCollarYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes } = context.resolved!;
    // The largest sizes shape the cuff separately, and some the neck too, so
    // they're left to the general rules.
    const covered = totalSizes - listLength(context, /cuff decrease:\s*\[k(?=\d)/i);
    const found = position <= covered ? readSize(context, position) : null;
    if (!found) return null;
    // Every size has to add up, or this isn't what was read.
    for (let other = 1; other <= covered; other++) if (!readSize(context, other)) return null;
    const { yoke: old, lines, rate, fast, cuff } = found;
    const fresh = rescaleCollarYoke(old, pattern, knitter, context.keepAllRows);
    if (!fresh) return null;

    const was = collarYokeCounts(old);
    const now = collarYokeCounts(fresh);
    const placements = new Placements();
    for (const [printed, count] of lines) placements.add(printed, count(old, was), count(fresh, now));
    // The printed rate stays if the pattern's own numbers do.
    const isSame = now.pickUp === was.pickUp && now.collarRows === was.collarRows;
    const newRate = isSame ? rate.map(r => r.value) : pickUpRate(now.pickUp, now.collarRows);
    rate.forEach((printed, i) => placements.add(printed, printed.value, newRate[i]!));
    if (fast) placements.addTimes(fast, old.fast, fresh.fast);

    const placed = result(placements, [
        [old.collar, fresh.collar], [was.end.total, now.end.total], [was.body, now.body], [was.full, now.full], [was.top, now.top], [was.cuff, now.cuff],
    ], fast && fresh.fast === 0 ? [{ offset: fastRowsStart(context.patternText, fast.offset), text: "skip rows 5-8", needed: true }] : []);
    // Everything from the cast-on to the end of the sleeves is worked out here.
    const last = /bind off all stitches loosely/i.exec(context.patternText.slice(cuff.offset));
    const end = last ? cuff.offset + last.index : context.slots.get(cuff.offset)!.listEnd;
    return placed && { ...placed, settled: [{ start: context.slots.get(lines[0]![0]!.offset)!.listStart, end }] };
}
