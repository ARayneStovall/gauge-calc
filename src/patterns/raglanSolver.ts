import type { MatchContext } from "../rules/matchRules.js";
import { classifyConstruction } from "../readers/construction.js";

// Finds a top-down raglan's numbers by what they add up to, not by the words
// around them. Every number the pattern prints, as a size list or as one number
// for every size, is a candidate for every role. A set of them is a raglan's
// only if the stitch arithmetic holds for every size at once, which is a much
// stronger test than one size's numbers happening to fit, and needs no phrase
// to match.
//
// Step one only finds and reports. Nothing here stamps anything yet.

// Each increase round adds two stitches to each of the four sections.
const PER_ROUND = 8;

// Stitches between the sections that the pattern counts separately: none, or
// a raglan stitch or two at each of the four joins.
const SEAMS = [0, 4, 8, 2, 6];

// A repeat can count the pairs of rounds worked or the rounds themselves.
const ROUNDS_PER_UNIT = [1, 2];

// The most rounds or short-row pairs a pattern writes out before saying how
// often to repeat them: a round 1, or two pairs of short rows and a round 1.
const MOST_WRITTEN = 3;

// One size list as printed: its number for each size, null where the size has
// a dash, and where each number is in the text.
export interface SizeList {
    values: Array<number | null>;
    offsets: Array<number | null>;
    start: number;
}

// A run of numbers, one per size, and everywhere it is printed: as size lists,
// or, if it is the same for every size, as a plain number.
export interface Tuple {
    values: number[];
    lists: SizeList[];
    plain: number[];
}

const KEY = (values: number[]) => values.join(",");

export function collectSizeLists(context: MatchContext): SizeList[] {
    const byStart = new Map<number, Array<[number, number]>>();
    const lengths = new Map<number, number>();
    for (const [offset, slot] of context.slots) {
        const group = byStart.get(slot.listStart) ?? [];
        group.push([slot.slot, offset]);
        byStart.set(slot.listStart, group);
        lengths.set(slot.listStart, slot.length);
    }
    const lists: SizeList[] = [];
    for (const [start, group] of byStart) {
        const length = lengths.get(start)!;
        const values: Array<number | null> = Array(length).fill(null);
        const offsets: Array<number | null> = Array(length).fill(null);
        for (const [slot, offset] of group) {
            const digits = /^\d+(?:\.\d+)?/.exec(context.patternText.slice(offset, offset + 12));
            if (!digits) continue;
            values[slot - 1] = Number(digits[0]);
            offsets[slot - 1] = offset;
        }
        lists.push({ values, offsets, start });
    }
    return lists.sort((a, b) => a.start - b.start);
}

// Every whole number in the text that isn't part of a size list, by value.
function plainNumbers(context: MatchContext): Map<number, number[]> {
    const found = new Map<number, number[]>();
    for (const match of context.patternText.matchAll(/(?<![\d.])\d+(?![\d.]|\s*[x×/])/g)) {
        if (context.slots.has(match.index)) continue;
        const value = Number(match[0]);
        found.set(value, [...(found.get(value) ?? []), match.index]);
    }
    return found;
}

// What the pattern can say for each size: its size lists that give a whole
// number for every size, and its plain numbers as the same for every size. The
// same run printed in several places is one candidate.
export function candidates(context: MatchContext, sizes: number): Map<string, Tuple> {
    const tuples = new Map<string, Tuple>();
    const tupleFor = (values: number[]) => {
        const key = KEY(values);
        const tuple = tuples.get(key) ?? { values, lists: [], plain: [] };
        tuples.set(key, tuple);
        return tuple;
    };
    for (const list of collectSizeLists(context)) {
        if (list.values.length !== sizes || list.values.some(v => v === null || !Number.isInteger(v))) continue;
        tupleFor(list.values as number[]).lists.push(list);
    }
    for (const [value, offsets] of plainNumbers(context)) {
        if (value < 2 || value > 1000) continue;
        tupleFor(Array(sizes).fill(value)).plain.push(...offsets);
    }
    return tuples;
}

export interface RaglanSolution {
    // The round at the split, and the tuple it is printed as if it is.
    total: number[];
    totalPrinted?: Tuple;
    // Each sleeve and each front or back at the split, and the stitches between
    // sections that the pattern counts separately.
    sleeve: Tuple;
    frontBack: Tuple;
    seam: number;
    // The rounds worked in all, per size.
    units: number[];
    // The stitches when the increases start.
    start: Tuple;
    // Where the start's parts are printed, if they are.
    startParts: Tuple[];
    // The repeats that make up the rounds, and how many are written out beside each.
    repeats: Array<{ tuple: Tuple; written: number; perUnit: number }>;
    // Stitches cast on under each arm, and the round once the sleeves are held.
    // Without them, which of two printed parts is the sleeve can't be told.
    underarm?: Tuple;
    onNeedles?: Tuple;
    // The parse's stitch counts that agree with it, all at one size: which size,
    // and which roles those counts are.
    parse?: { size: number; roles: string[] };
}

// How many independent things agree with a solution, beyond the choices that
// made it: an underarm and body that fit, a printed total, and each start part
// that is printed and changes with the size. Accidents rarely get two.
export function evidence(s: RaglanSolution): number {
    return (s.underarm ? 1 : 0) + (s.totalPrinted ? 1 : 0) + s.startParts.filter(t => t.values.some(v => v !== t.values[0])).length;
}

// With few sizes the arithmetic is easier to satisfy by accident, so more has to agree.
export function enoughEvidence(s: RaglanSolution, sizes: number): boolean {
    return evidence(s) >= (sizes >= 5 ? 2 : 3);
}

// The parse (an LLM's reading of the pattern) gives a stitch count for each
// section. They aren't trusted on their own, but if several of them are what a
// solution's roles come to at one size, the solution is a real yoke. Counts
// under this are too common to mean anything.
const SMALLEST_COUNT = 10;
const PARSE_AGREEMENT = 2;

export function agreeWithParse(s: RaglanSolution, parseCounts: number[]): RaglanSolution["parse"] | undefined {
    const counts = new Set(parseCounts.filter(n => n >= SMALLEST_COUNT));
    if (!counts.size) return undefined;
    let best: RaglanSolution["parse"] | undefined;
    for (let k = 0; k < s.total.length; k++) {
        const roles: Array<[string, number | undefined]> = [
            ["start", s.start.values[k]], ["total", s.total[k]], ["onNeedles", s.onNeedles?.values[k]],
            ["sleeve", s.sleeve.values[k]], ["frontBack", s.frontBack.values[k]],
            ["arm", s.underarm ? s.sleeve.values[k]! + s.underarm.values[k]! : undefined],
        ];
        // Two roles with the same number are one count's agreement.
        const seen = new Set<number>();
        const matched = roles.filter(([, v]) => v !== undefined && counts.has(v) && !seen.has(v) && seen.add(v)).map(([role]) => role);
        if (matched.length >= PARSE_AGREEMENT && (!best || matched.length > best.roles.length)) best = { size: k, roles: matched };
    }
    return best;
}

export interface SolverReport {
    sizes: number;
    candidates: number;
    solutions: RaglanSolution[];
    // Sets that add up like a raglan before anything else is asked of them, and
    // how many the same lists make when scrambled, which is how many chance makes.
    found: number;
    chance: number;
    // What the pattern can say for each size, for finding what hangs off a solution.
    tuples: Map<string, Tuple>;
}


// A sleeve's part as the pattern prints it: the sleeve's stitches, or, where the
// sleeve is counted with the raglan stitch at each side (a held sleeve is), fewer
// by one or two.
const RAGLAN_HELD = [0, 1, 2];

// A part counted with raglan stitches beside it is more or fewer than the part.
const RAGLAN_SHIFTS = [0, 1, -1, 2, -2];

export function sleevePart(tuples: Map<string, Tuple>, values: number[]): { tuple: Tuple; trim: number } | undefined {
    for (const trim of RAGLAN_HELD) {
        const tuple = tuples.get(KEY(values.map(n => n - trim)));
        if (tuple) return { tuple, trim };
    }
    return undefined;
}

// Every set of tuples whose numbers add up like a raglan's, however little else
// confirms it.
export function enumerate(tuples: Map<string, Tuple>): RaglanSolution[] {
    const all = [...tuples.values()];
    const varies = (t: Tuple) => t.values.some(v => v !== t.values[0]);
    const find = (values: number[]) => tuples.get(KEY(values));
    const findSleevePart = (values: number[]) => sleevePart(tuples, values);
    // A count that changes with the size: sleeves, parts, totals and starts do.
    const growing = all.filter(varies);

    const solutions = new Map<string, RaglanSolution>();
    const keep = (s: RaglanSolution) => {
        // Two ways round of the same numbers are one answer, the one that is settled first.
        const key = [KEY(s.total), KEY(s.start.values), s.seam, KEY(s.sleeve.values), KEY(s.frontBack.values)].join(";");
        const kept = solutions.get(key);
        if (!kept || (s.underarm && !kept.underarm)) solutions.set(key, s);
    };

    for (const frontBack of growing) {
        for (const sleeve of growing) {
            if (sleeve === frontBack) continue;
            // A front or back is at least as wide as a sleeve: it is half the body.
            if (sleeve.values.some((n, k) => n > frontBack.values[k]!)) continue;
            for (const seam of SEAMS) {
                const total = frontBack.values.map((f, k) => 2 * f + 2 * sleeve.values[k]! + seam);
                // The increases start from a round with all of these in it.
                const starts = growing.filter(start => {
                    if (total.some((t, k) => (t - start.values[k]!) % PER_ROUND || t - start.values[k]! < PER_ROUND)) return false;
                    return total.every((t, k) => {
                        const units = (t - start.values[k]!) / PER_ROUND;
                        return sleeve.values[k]! - 2 * units >= 1 && frontBack.values[k]! - 2 * units >= 1;
                    });
                });
                if (!starts.length) continue;
                // The round once the sleeves are held is the round less them plus
                // the underarms cast on, so the underarm is what's left.
                const bodies: Array<{ underarm: Tuple; onNeedles: Tuple } | undefined> = [];
                for (const onNeedles of growing) {
                    const cast = onNeedles.values.map((o, k) => (o - frontBack.values[k]! * 2 - seam) / 2);
                    if (cast.some((n, k) => !Number.isInteger(n) || n < 1 || n >= sleeve.values[k]!)) continue;
                    const underarm = find(cast);
                    if (underarm) bodies.push({ underarm, onNeedles });
                }
                if (!bodies.length) bodies.push(undefined);
                const totalPrinted = find(total);
                for (const start of starts) {
                    const units = total.map((t, k) => (t - start.values[k]!) / PER_ROUND);
                    const repeats: RaglanSolution["repeats"] = [];
                    for (const repeat of growing) {
                        // How often the rounds are worked: in pairs of rounds, or as a count of rounds.
                        for (const perUnit of ROUNDS_PER_UNIT) {
                            const written = perUnit * units[0]! - repeat.values[0]!;
                            if (written < 0 || written > MOST_WRITTEN * perUnit || repeat.values.some((n, k) => n < 1 || perUnit * units[k]! - n !== written)) continue;
                            repeats.push({ tuple: repeat, written, perUnit });
                        }
                    }
                    if (!repeats.length) continue;
                    // One list isn't two things: a start part is not also a repeat count.
                    const startParts = [find(frontBack.values.map((n, k) => n - 2 * units[k]!)), findSleevePart(sleeve.values.map((n, k) => n - 2 * units[k]!))?.tuple]
                        .filter((t): t is Tuple => !!t && !repeats.some(r => r.tuple === t));
                    for (const body of bodies) keep({ total, ...(totalPrinted && { totalPrinted }), sleeve, frontBack, seam, units, start, startParts, repeats, ...body });
                }
            }
        }
    }
    return [...solutions.values()];
}

// The same lists with each one's sizes moved along by a different amount, so
// each is as it was but they no longer go together. A yoke whose numbers add
// up because they belong together stops adding up. A coincidence doesn't, or at
// least happens as often: that is what chance looks like for this pattern.
export function scrambled(tuples: Map<string, Tuple>, turn: number): Map<string, Tuple> {
    const moved = new Map<string, Tuple>();
    let i = 0;
    for (const tuple of tuples.values()) {
        const sizes = tuple.values.length;
        const by = 1 + ((i++ + turn) % (sizes - 1));
        const values = tuple.values.map((_, k) => tuple.values[(k + by) % sizes]!);
        const existing = moved.get(KEY(values));
        if (existing) { existing.lists.push(...tuple.lists); existing.plain.push(...tuple.plain); } else moved.set(KEY(values), { values, lists: [...tuple.lists], plain: [...tuple.plain] });
    }
    return moved;
}

// How many scrambled copies of a pattern's lists to try.
const SCRAMBLES = 5;

export function solveRaglan(context: MatchContext, parseCounts: number[] = []): SolverReport {
    const sizes = context.resolved?.totalSizes ?? 0;
    const report: SolverReport = { sizes, candidates: 0, solutions: [], found: 0, chance: 0, tuples: new Map() };
    if (sizes < 3) return report;
    const tuples = candidates(context, sizes);
    report.candidates = tuples.size;
    report.tuples = tuples;
    const solutions = enumerate(tuples);
    report.found = solutions.length;
    report.chance = [...Array(SCRAMBLES).keys()].reduce((sum, turn) => sum + enumerate(scrambled(tuples, turn)).length, 0) / SCRAMBLES;
    // With the parse's counts, agreement with them is what makes a yoke credible;
    // without them, the arithmetic's own confirmations have to.
    const withParse = solutions.map(s => { const parse = agreeWithParse(s, parseCounts); return parse ? { ...s, parse } : s; });
    report.solutions = withParse.filter(s => parseCounts.length ? s.parse : enoughEvidence(s, sizes)).sort((a, b) => (b.parse?.roles.length ?? 0) - (a.parse?.roles.length ?? 0) || evidence(b) - evidence(a));
    return report;
}

// What the stamping needs from a solution: the knitter's size's numbers, and
// each place in the text that prints one of them.
export type Role = "start" | "total" | "frontBack" | "sleeve" | "onNeedles" | "underarm" | "frontStart" | "sleeveStart" | "repeat"
    | "stageFront" | "stageSleeve" | "stageTotal" | "stageRepeat" | "pickUp" | "arm" | "splitFront" | "splitSleeve"
    | "taperTimes" | "taperEvery" | "taperEnd" | "nextTimes" | "nextEvery" | "nextEnd" | "held";

export interface SolvedRaglan {
    sleeveStart: number;
    frontStart: number;
    units: number;
    seam: number;
    underarm: number;
    // The body's stitches come in whole repeats of this many, if every size's does: 1 if not.
    bodyMultiple: number;
    // `units` is how many increase rounds a stage is in; `difference` is a pick-up's stitches over the underarm.
    places: Array<{ role: Role; value: number; offset: number; perUnit?: number; written?: number; units?: number; difference?: number; trim?: number; taper?: TaperAt; held?: number }>;
}

// A sleeve's first taper as it reads for the knitter's size: the stitches it
// starts at, how many decreases (0 where the size has a dash), how often, and
// the stitches it ends at. `next` is the taper after it, if there is one: how
// many decreases, and the stitches lost between the two.
export interface TaperAt { arm: number; times: number; every: number; end: number; next?: { times: number; lost: number; every: number } }

// The biggest number every size's count is a whole number of.
const sharedFactor = (values: number[]) => values.reduce((a, b) => { while (b) [a, b] = [b, a % b]; return a; });

// The fewest sizes before a solution is acted on. With fewer, accidents are as
// common as real yokes.
const FEWEST_SIZES = 5;


// The increase rounds don't have to be worked in one go: a pattern can stop part
// way to say what the round has come to. Each such stage is a front/back list
// and a sleeve list that are the start's parts plus the same two stitches a
// round, and often the round's total and the count of repeats so far as well.
interface Stage {
    units: number[];
    front: Tuple;
    sleeve: Tuple;
    // How many fewer the sleeve is printed as than counted with its raglan stitches.
    trim: number;
    total?: Tuple;
    repeats: Array<{ tuple: Tuple; perUnit: number; written: number }>;
    // The increase rounds still to come, where every size has the same number
    // of them: a stretch that is drawn or written out, and can't stretch.
    held?: number;
}

export function findStages(s: RaglanSolution, tuples: Map<string, Tuple>): Stage[] {
    const find = (values: number[]) => tuples.get(KEY(values));
    const frontStart = s.frontBack.values.map((n, k) => n - 2 * s.units[k]!);
    const sleeveStart = s.sleeve.values.map((n, k) => n - 2 * s.units[k]!);
    const stages: Stage[] = [];
    for (const front of tuples.values()) {
        if (!front.lists.length || front === s.frontBack || front === s.sleeve) continue;
        const units = front.values.map((n, k) => (n - frontStart[k]!) / 2);
        if (units.some((u, k) => !Number.isInteger(u) || u < 1 || u >= s.units[k]!)) continue;
        const found = sleevePart(tuples, sleeveStart.map((n, k) => n + 2 * units[k]!));
        if (!found || found.tuple === front || !found.tuple.lists.length) continue;
        const { tuple: sleeve, trim } = found;
        const total = find(s.start.values.map((n, k) => n + PER_ROUND * units[k]!));
        const repeats: Stage["repeats"] = [];
        for (const tuple of tuples.values()) {
            if (!tuple.lists.length || tuple === front || tuple === sleeve) continue;
            for (const perUnit of ROUNDS_PER_UNIT) {
                const written = perUnit * units[0]! - tuple.values[0]!;
                if (written < 0 || written > MOST_WRITTEN * perUnit || tuple.values.some((n, k) => n < 1 || perUnit * units[k]! - n !== written)) continue;
                repeats.push({ tuple, perUnit, written });
            }
        }
        const left = s.units.map((n, k) => n - units[k]!);
        const held = new Set(units).size > 1 && new Set(left).size === 1 ? left[0] : undefined;
        stages.push({ units, front, sleeve, trim, ...(held && { held }), ...(total && total.lists.length && { total }), repeats });
    }
    return stages;
}

// A sleeve picked up under the arm: the stitches held plus the stitches picked
// up at the underarm make the sleeve's first round. Both are printed as lists.
// The pick-up is the underarm's stitches and a few either side, so it moves by
// as much as the underarm does.
export function findPickUp(s: RaglanSolution, tuples: Map<string, Tuple>): { pickUp: Tuple; arm: Tuple } | undefined {
    if (!s.underarm) return undefined;
    for (const arm of tuples.values()) {
        if (!arm.lists.length || arm === s.sleeve) continue;
        const pickUp = tuples.get(KEY(arm.values.map((n, k) => n - s.sleeve.values[k]!)));
        if (!pickUp || !pickUp.lists.length || pickUp === s.underarm) continue;
        // Never fewer than the underarm, and the same number more at each end.
        if (pickUp.values.some((n, k) => n < s.underarm!.values[k]! || (n - s.underarm!.values[k]!) % 2)) continue;
        return { pickUp, arm };
    }
    return undefined;
}

// The sleeve tapers from its first round: a list of how many times to decrease,
// a list of how often (both with a dash for a size that doesn't), and the
// stitches left, each decrease taking two. Found by that arithmetic holding for
// every size, not by the words, so it follows the sleeve's total when it moves.
export interface Taper { times: SizeList; every: SizeList; end: Tuple }

export function findTaper(arm: Tuple, lists: SizeList[], tuples: Map<string, Tuple>): Taper | undefined {
    const sizes = arm.values.length;
    const shaped = lists.filter(l => l.values.length === sizes && l.values.some(v => v !== null) && l.values.every(v => v === null || Number.isInteger(v)));
    for (const times of shaped) {
        if (times.values.some(v => v !== null && (v < 1 || v > 12))) continue;
        const end = tuples.get(KEY(arm.values.map((n, k) => n - 2 * (times.values[k] ?? 0))));
        if (!end?.lists.length || end === arm) continue;
        // How often is printed with the taper: after the sleeve's first round, and the closest to how many times.
        const from = Math.min(...arm.lists.map(list => list.start));
        const [every] = shaped.filter(l => l !== times && l.start > from && l.values.every((v, k) => (v === null) === (times.values[k] === null) && (v === null || (v >= 2 && v <= 40))))
            .sort((a, b) => Math.abs(a.start - times.start) - Math.abs(b.start - times.start));
        if (every) return { times, every, end };
    }
    return undefined;
}

// A sleeve can taper again further down: a later list of times, and the
// stitches left after it. It starts where the first one ended in most sizes. A
// size may lose more in between (a chart with its own decreases), never gain.
export interface NextTaper { times: SizeList; every?: SizeList; end: Tuple; lost: number[] }

export function findNextTaper(first: Taper, lists: SizeList[], tuples: Map<string, Tuple>): NextTaper | undefined {
    const from = first.end.values;
    const after = (offsets: Array<number | null>, others: Array<number | null>) => offsets.every((o, k) => o === null || others[k] === null || o > others[k]!);
    for (const times of lists) {
        if (times.values.length !== from.length || times.values.some(v => v === null || !Number.isInteger(v) || v < 1 || v > 12)) continue;
        if (!first.end.lists.some(list => after(times.offsets, list.offsets))) continue;
        for (const end of tuples.values()) {
            if (end === first.end || !end.lists.some(list => after(list.offsets, times.offsets))) continue;
            const lost = from.map((n, k) => n - 2 * times.values[k]! - end.values[k]!);
            if (lost.some(n => n < 0 || n % 2) || 2 * lost.filter(n => n === 0).length <= lost.length) continue;
            // How often is the list printed closest before how many times.
            const before = lists.filter(l => l !== times && l.values.length === from.length && l.values.every(v => v !== null && Number.isInteger(v) && v >= 2 && v <= 40)
                && after(times.offsets, l.offsets) && first.end.lists.some(list => after(l.offsets, list.offsets)));
            const every = before.sort((a, b) => Math.max(...b.offsets.map(o => o ?? 0)) - Math.max(...a.offsets.map(o => o ?? 0)))[0];
            return { times, ...(every && { every }), end, lost };
        }
    }
    return undefined;
}

// The knitter's size's numbers from the best solution, or null if the pattern
// has no raglan we can be sure of: too few sizes, nothing that confirms it,
// solutions that disagree about the knitter's size, or a number whose place in
// the text can't be told.
export function solveForSize(context: MatchContext, parseCounts: number[]): SolvedRaglan | null {
    const position = context.resolved?.position;
    if (!position) return null;
    // A sock's numbers share multiples with a yoke's often enough to pass the
    // arithmetic, so a pattern that says it is a sock is left alone.
    if (classifyConstruction(context.patternText) === "sock") return null;
    const report = solveRaglan(context, parseCounts);
    if (report.sizes < FEWEST_SIZES) return null;
    const usable = report.solutions.filter(s => s.underarm && s.onNeedles);
    const k = position - 1;
    const best = usable[0];
    if (!best) return null;
    // Solutions that read the knitter's size differently are a guess.
    const same = (s: RaglanSolution) => s.total[k] === best.total[k] && s.start.values[k] === best.start.values[k] && s.sleeve.values[k] === best.sleeve.values[k]
        && s.frontBack.values[k] === best.frontBack.values[k] && s.underarm!.values[k] === best.underarm!.values[k];
    if (!usable.every(same)) return null;

    const tuples = report.tuples;
    const places: SolvedRaglan["places"] = [];
    let unclear = false;
    const print = (tuple: Tuple | undefined, role: Role, extra: { perUnit?: number; written?: number; trim?: number } = {}) => {
        if (!tuple) return;
        const value = tuple.values[k]!;
        const found = tuple.lists.flatMap(list => list.offsets[k] !== null && list.values[k] === value ? [list.offsets[k]!] : []);
        // A number that's the same for every size could be printed anywhere.
        if (!tuple.lists.length) {
            if (tuple.plain.length !== 1) { unclear = true; return; }
            found.push(tuple.plain[0]!);
        }
        for (const offset of found) places.push({ role, value, offset, ...extra });
    };
    print(best.start, "start");
    print(best.totalPrinted, "total");
    print(best.frontBack, "frontBack");
    print(best.sleeve, "sleeve");
    print(best.onNeedles, "onNeedles");
    print(best.underarm, "underarm");
    const units = best.units[k]!;
    // The start's parts as printed: the part itself, or counted with the raglan
    // stitches beside it, which changes the number by a stitch or two either way.
    const frontStart = best.frontBack.values.map((n, i) => n - 2 * best.units[i]!);
    const sleeveStart = best.sleeve.values.map((n, i) => n - 2 * best.units[i]!);
    for (const shift of RAGLAN_SHIFTS) {
        for (const [values, role] of [[frontStart, "frontStart"], [sleeveStart, "sleeveStart"]] as const) {
            const tuple = tuples.get(KEY(values.map(n => n + shift)));
            // A stitch or two off, a number on its own could be anything: a gauge, a measurement.
            if (shift === 0 || tuple?.lists.length) print(tuple, role, { trim: -shift });
        }
    }
    for (const repeat of best.repeats) print(repeat.tuple, "repeat", { perUnit: repeat.perUnit, written: repeat.written });
    // What hangs off the solution: the stops part way through the increases, and the sleeve's pick-up.
    const taken = new Set(places.map(p => p.offset));
    const extra: SolvedRaglan["places"] = [];
    const printedAt = (tuple: Tuple, role: Role, more: { perUnit?: number; written?: number; units?: number; difference?: number; trim?: number; taper?: TaperAt; held?: number } = {}) => {
        const value = tuple.values[k]!;
        const found = tuple.lists.flatMap(list => list.offsets[k] !== null && list.values[k] === value ? [list.offsets[k]!] : []);
        return found.map(offset => ({ role, value, offset, ...more }));
    };
    for (const stage of findStages(best, report.tuples)) {
        const parts = [
            ...printedAt(stage.front, "stageFront", { units: stage.units[k]! }), ...printedAt(stage.sleeve, "stageSleeve", { units: stage.units[k]!, trim: stage.trim }),
            ...(stage.total ? printedAt(stage.total, "stageTotal", { units: stage.units[k]! }) : []),
            ...stage.repeats.flatMap(r => printedAt(r.tuple, "stageRepeat", { units: stage.units[k]!, perUnit: r.perUnit, written: r.written })),
        ];
        // A stage that shares a number with anything already placed is left to the general rules.
        if (parts.some(p => taken.has(p.offset))) continue;
        for (const p of parts) { taken.add(p.offset); extra.push({ ...p, ...(stage.held && { held: stage.held }) }); }
    }
    // The round at the split can be printed again with the sleeve (or the front and back) counted with or without its raglan stitches.
    for (const shift of RAGLAN_SHIFTS) {
        if (shift === 0) continue;
        const sleeves = tuples.get(KEY(best.sleeve.values.map(n => n + shift)));
        const fronts = tuples.get(KEY(best.frontBack.values.map(n => n + shift)));
        for (const [tuple, role] of [[sleeves, "splitSleeve"], [fronts, "splitFront"]] as const) {
            if (!tuple?.lists.length) continue;
            const parts = printedAt(tuple, role, { trim: -shift });
            if (!parts.some(p => taken.has(p.offset))) for (const p of parts) { taken.add(p.offset); extra.push(p); }
        }
    }
    const arm = findPickUp(best, report.tuples);
    if (arm) {
        const difference = arm.pickUp.values[k]! - best.underarm!.values[k]!;
        const parts = [...printedAt(arm.pickUp, "pickUp", { difference }), ...printedAt(arm.arm, "arm")];
        if (!parts.some(p => taken.has(p.offset))) {
            extra.push(...parts);
            const lists = collectSizeLists(context);
            const taper = findTaper(arm.arm, lists, tuples);
            if (taper) {
                const next = findNextTaper(taper, lists, tuples);
                // A size with a dash does not taper first time round, so its sleeve ends as it began.
                const at: TaperAt = {
                    arm: arm.arm.values[k]!, times: taper.times.values[k] ?? 0, every: taper.every.values[k] ?? 0, end: taper.end.values[k]!,
                    ...(next && { next: { times: next.times.values[k]!, lost: next.lost[k]!, every: next.every?.values[k] ?? 0 } }),
                };
                const own = (role: Role, list: SizeList) => list.values[k] === null ? [] : [{ role, value: list.values[k]!, offset: list.offsets[k]!, taper: at }];
                const mine = [
                    ...own("taperTimes", taper.times), ...own("taperEvery", taper.every), ...printedAt(taper.end, "taperEnd", { taper: at }),
                    ...(next ? [...own("nextTimes", next.times), ...(next.every ? own("nextEvery", next.every) : []), ...printedAt(next.end, "nextEnd", { taper: at })] : []),
                ];
                if (!mine.some(p => taken.has(p.offset) || parts.some(q => q.offset === p.offset))) extra.push(...mine);
            }
        }
    }
    places.push(...extra);
    // A stretch that is held can print its own increases, or its rounds (two to
    // an increase), between the stage and the next number placed.
    for (const held of new Set(extra.flatMap(p => p.held ? [p.held] : []))) {
        const from = Math.max(...extra.filter(p => p.held === held).map(p => p.offset));
        const later = places.filter(p => p.offset > from).map(p => p.offset);
        const to = later.length ? Math.min(...later) : from;
        for (const m of context.patternText.slice(from, to).matchAll(/(?<![\d.,])\d+(?!\d|[.,]\d|st|nd|rd|th)/g)) {
            const offset = from + m.index, value = Number(m[0]);
            if ((value === held || value === 2 * held) && !context.slots.has(offset)) places.push({ role: "held", value, offset, held });
        }
    }
    if (unclear) return null;
    // One number can't be two things.
    const roles = new Map<number, string>();
    for (const p of places) {
        const seen = roles.get(p.offset);
        if (seen !== undefined && seen !== p.role) return null;
        roles.set(p.offset, p.role);
    }
    return {
        sleeveStart: best.sleeve.values[k]! - 2 * units, frontStart: best.frontBack.values[k]! - 2 * units,
        units, seam: best.seam, underarm: best.underarm!.values[k]!, places, bodyMultiple: sharedFactor(best.onNeedles!.values),
    };
}
