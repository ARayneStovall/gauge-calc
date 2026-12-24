import type { MatchContext } from "../rules/matchRules.js";
import { readChartYoke } from "./chartYoke.js";
import { readCollarYoke } from "./collarYoke.js";
import { readFlatVest } from "./flatVest.js";
import { readHatCrown } from "./hatCrown.js";
import { readMeasuredRaglan } from "./measuredRaglan.js";
import { FEWEST_PLAIN_ROUNDS, Placements, plainRoundsToAdd, readPhrase, result, type Gauge, type Printed, type YokeNote, type YokeResult } from "./placements.js";
import { ordinal, rescaleCount } from "../rules/rescale.js";
import { raglanProblems, sleeveProblems } from "./raglanModel.js";
import { ARM_TOTAL, CAST_ON, INCREASE_REPEATS, MARKED_FROM_BACK_CENTRE, MARKED_PARTS, ON_NEEDLES, readEvenRounds, readIncreasedBy, readSlot, SLEEVE_DECREASE, SLEEVE_DECREASE_EVERY, SLEEVE_HELD, SLEEVE_PICKUP, SHORT_ROW_REPEATS, SPLIT_PARTS, START_PARTS, START_TOTAL, UNDERARM } from "./raglanWording.js";
import { solveForSize } from "./raglanSolver.js";
import { readRibRaglan } from "./ribRaglan.js";
import { readSetupRaglan } from "./setupRaglan.js";
import { readShortRowRaglan } from "./shortRowRaglan.js";
import { readSlitHemRaglan } from "./slitHemRaglan.js";
import { readSplitBody } from "./splitBody.js";
import { readBottomUpNeck } from "../readers/body.js";
import { readVNeckYoke } from "./vNeckYoke.js";
import { sizeFromCounts } from "../rules/resolveSize.js";
import { spacingNote } from "../pipeline/shaping.js";

// Top-down raglan yokes: cast on, increase eight stitches every second round,
// then split the round into a body and two sleeves. All of it depends on the
// cast-on and the number of increase rounds, so rescaling the numbers one at a
// time gives a yoke the increases can't reach and a split that doesn't add up.
//
// The numbers are small, close together and often the same as each other, so
// they're read and stamped by position rather than searched for by value.
// Covers panel yokes, step-by-step yokes and a cardigan whose cast-on and
// neckline stay the same in every size. A yoke
// whose printed numbers don't add up this way is left to the general rules.

export interface Yoke {
    // Stitches when the increases start, and how many increase rounds.
    start: number;
    rounds: number;
    // Stitches set apart between the sections at the raglan lines, if the
    // pattern counts them separately.
    seam: number;
    // Each sleeve, and the front (or back), before and after the increases.
    sleeveStart: number;
    frontStart: number;
    sleeve: number;
    front: number;
    total: number;
    // Cast on under each arm.
    underarm: number;
    body: number;
    // A sleeve with its underarm picked up.
    arm: number;
}

const PER_ROUND = 8;
const PER_SECTION = 2;

function build(sleeveStart: number, frontStart: number, rounds: number, seam: number, underarm: number): Yoke {
    const sleeve = sleeveStart + PER_SECTION * rounds;
    const front = frontStart + PER_SECTION * rounds;
    return {
        start: 2 * (sleeveStart + frontStart) + seam, rounds, seam, sleeveStart, frontStart, sleeve, front,
        total: 2 * (sleeve + front) + seam, underarm, body: 2 * (front + underarm) + seam, arm: sleeve + underarm,
    };
}

// The start keeps its remainder over 4 and each part stays odd or even, so the
// front matches the back and the sleeves and body still fit a k1, p1 rib.
// `smallestSleeve` is the fewest stitches a sleeve can start on.
export function rescaleYoke(yoke: Yoke, pattern: Gauge, knitter: Gauge, smallestSleeve = 1, bodyMultiple = 1): Yoke | null {
    if (!(pattern.sts > 0 && knitter.sts > 0)) return null;
    const ratio = knitter.sts / pattern.sts;
    const start = rescaleCount(pattern.sts, knitter.sts, yoke.start, 4, "yoke", "stitches");
    const underarm = rescaleCount(pattern.sts, knitter.sts, yoke.underarm, 2, "yoke", "underarm");
    const rounds = Math.round((yoke.total * ratio - start) / PER_ROUND);
    if (rounds < 1) return null;

    // A body that has to be a whole number of repeats gets there through the share
    // between the sleeves and the front and back. The yoke can be one increase round
    // (two rounds of knitting) deeper or shallower, so the sleeves aren't left to take up the whole difference.
    // The underarm stays at its ideal.
    if (bodyMultiple > 1) {
        const plain = rescaleYoke(yoke, pattern, knitter, smallestSleeve);
        if (!plain || plain.body % bodyMultiple === 0) return plain;
    }
    const half = (start - yoke.seam) / 2;
    let best: Yoke | null = null;
    let bestError = Infinity;
    for (const move of bodyMultiple > 1 ? ROUND_MOVES : [0]) {
        if (rounds + move < 1) continue;
        for (let sleeveStart = yoke.sleeveStart % 2 || 2; sleeveStart < half; sleeveStart += 2) {
            if (sleeveStart < smallestSleeve) continue;
            const option = build(sleeveStart, half - sleeveStart, rounds + move, yoke.seam, underarm);
            if (bodyMultiple > 1 && option.body % bodyMultiple) continue;
            const error = Math.abs(option.sleeve - yoke.sleeve * ratio) + Math.abs(option.front - yoke.front * ratio) + (bodyMultiple > 1 ? Math.abs(option.body - yoke.body * ratio) / 2 + Math.abs(move) : 0);
            if (error < bestError) [best, bestError] = [option, error];
        }
    }
    // No way to fit the repeats: the body is left as the arithmetic has it.
    return best ?? (bodyMultiple > 1 ? rescaleYoke(yoke, pattern, knitter, smallestSleeve) : null);
}

// How many increase rounds a body that has to fit a repeat may add or drop. One
// is two rounds of knitting on a raglan that increases every other round.
const ROUND_MOVES = [0, 1, -1];

// Decrease rounds from a sleeve to the cuff nearest its ideal size, and how
// many rounds apart. Halfway goes to the roomier cuff.
export function rescaleSleeve(arm: number, newArm: number, decreases: number, every: number, pattern: Gauge, knitter: Gauge): { decreases: number; every: number; cuff: number } {
    const idealCuff = (arm - 2 * decreases) * knitter.sts / pattern.sts;
    const newDecreases = Math.max(1, Math.ceil((newArm - idealCuff) / 2 - 0.5));
    const rounds = decreases * every * knitter.rows / pattern.rows;
    return { decreases: newDecreases, every: Math.max(2, Math.round(rounds / newDecreases)), cuff: newArm - 2 * newDecreases };
}

// A knitter with fewer rows to the inch gets too deep a yoke when every increase
// round has a plain one after it. This is how often to skip the plain round, and
// how many that skips, or null if the yoke isn't too deep. They're spread evenly
// so the raglan lines stay straight. `repeats` is how many increase rounds each
// version of the yoke works that way: one with a shaped neck has fewer, but the
// same number of plain rounds too many. The first version counts for more.
export function plainRoundsToSkip(rows: number, newRows: number, repeats: number[], pattern: Gauge, knitter: Gauge): { every: number; skipped: number[] } | null {
    const extra = Math.round(newRows - rows * knitter.rows / pattern.rows);
    if (extra < FEWEST_PLAIN_ROUNDS) return null;
    let best: { every: number; skipped: number[] } | null = null;
    let bestError = Infinity;
    for (let every = 2; every <= Math.min(...repeats); every++) {
        const skipped = repeats.map(times => Math.floor(times / every));
        const error = skipped.reduce((sum, count, i) => sum + Math.abs(count - extra) * (i === 0 ? 1 : 0.5), 0);
        if (error < bestError) [best, bestError] = [{ every, skipped }, error];
    }
    return best;
}

// A yoke as one wording prints it: the numbers it gives, the fewest stitches a
// sleeve can start on, and where each printed number goes. `place` returns null
// if a printed number isn't what the arithmetic says it should be.
interface YokeReading {
    yoke: Yoke;
    smallestSleeve: number;
    place: (p: Placements, fresh: Yoke, pattern: Gauge, knitter: Gauge) => { pairs: Array<[number, number]>; notes?: YokeNote[]; settled?: YokeResult["settled"] } | null;
}

// Each wording reads its own phrases. They share the yoke arithmetic and the
// rescaling, so a new wording is one more entry here.
const YOKE_WORDINGS = [markedWording, panelWording, raglanWording];

export function readSharedYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    for (const wording of YOKE_WORDINGS) {
        const reading = wording(context);
        if (!reading) continue;
        const fresh = rescaleYoke(reading.yoke, pattern, knitter, reading.smallestSleeve);
        const p = new Placements();
        const placed = fresh && reading.place(p, fresh, pattern, knitter);
        const found = placed && result(p, placed.pairs, placed.notes);
        if (found) return placed.settled ? { ...found, settled: placed.settled } : found;
    }
    return null;
}

// A step-by-step sweater: "k 11 (13, 15), place marker, k2, place marker, k 6 (4, 2), ..."
function markedWording(context: MatchContext): YokeReading | null {
    const gap = ",? place marker, k2, place marker, k";
    const [setup] = readPhrase(context, `k#${gap}#${gap}#${gap}#${gap}#to end`);
    const [castOn] = readPhrase(context, "cast on#stitches");
    const [plain] = readPhrase(context, "work rounds 1 and 2 a total of#times, so you have worked#rows");
    const everyRepeat = readPhrase(context, "work rounds 1 and 2 a total of#times");
    const [total] = readPhrase(context, "when finished you should have#stitches");
    const held = readPhrase(context, "put the next#stitches");
    const underarms = readPhrase(context, "cast on#underarm stitches");
    const [body] = readPhrase(context, "you should now have#stitches");
    const [transfer] = readPhrase(context, "transfer the#stitches");
    const [pickUp] = readPhrase(context, "pick up#stitches from the underarm");
    const [every] = readPhrase(context, "decrease round once every#rounds");
    const [decreases] = readPhrase(context, "a total of#decrease rounds");
    if (!setup || !castOn || !plain || !total || !body || !underarms[0] || !transfer || !pickUp || !every || !decreases) return null;

    const seam = 8;
    const yoke = build(setup[1]!.value, setup[2]!.value, plain[0]!.value, seam, underarms[0][0]!.value);
    return { yoke, smallestSleeve: 1, place: (p, fresh, pattern, knitter) => {
        if (fresh.frontStart % 2 || yoke.frontStart % 2) return null;
        p.add(castOn[0], yoke.start, fresh.start);
        [0, 4].forEach(i => p.add(setup[i], yoke.frontStart / 2, fresh.frontStart / 2));
        [1, 3].forEach(i => p.add(setup[i], yoke.sleeveStart, fresh.sleeveStart));
        p.add(setup[2], yoke.frontStart, fresh.frontStart);
        // With the short-row neck, its own increase rows replace some rounds.
        const repeats = everyRepeat.map(([repeat]) => fresh.rounds - (yoke.rounds - repeat!.value));
        everyRepeat.forEach(([repeat], i) => p.add(repeat, repeat!.value, repeats[i]!));
        const skip = plainRoundsToSkip(2 * yoke.rounds, 2 * fresh.rounds, repeats, pattern, knitter);
        p.add(plain[1], 2 * yoke.rounds, 2 * fresh.rounds - (skip?.skipped[0] ?? 0));
        p.add(total[0], yoke.total, fresh.total);
        for (const [sleeve] of held) p.add(sleeve, yoke.sleeve, fresh.sleeve);
        for (const [underarm] of underarms) p.add(underarm, yoke.underarm, fresh.underarm);
        p.add(body[0], yoke.body, fresh.body);
        p.add(transfer[0], yoke.sleeve, fresh.sleeve);
        p.add(pickUp[0], yoke.underarm, fresh.underarm);
        const sleeve = rescaleSleeve(yoke.arm, fresh.arm, decreases[0]!.value, every[0]!.value, pattern, knitter);
        p.add(every[0], every[0]!.value, sleeve.every);
        p.add(decreases[0], decreases[0]!.value, sleeve.decreases);
        // A panel yoke needs no note either way: it says to work on until the yoke
        // measures enough, and its increases don't go past that depth.
        const plainRounds = plainRoundsToAdd(2 * yoke.rounds, 2 * fresh.rounds, pattern, knitter);
        const notes = plainRounds ? [{ offset: total[0]!.offset, text: `+ ${plainRounds} plain rounds before dividing` }]
            : skip ? everyRepeat.map(([repeat]) => ({ offset: repeat!.offset, text: `skip round 2 every ${ordinal(skip.every)} time` }))
            : [];
        // Every row of the short-row neck is an increase row, so rows 1-2 and each
        // repeat of rows 3-4 stand in for a round. They were taken off the rounds
        // after them, so they're worked as often as before.
        const [shortRows] = readPhrase(context, "work rows 3-4 a total of#times");
        const isCounted = shortRows && everyRepeat.some(([repeat]) => yoke.rounds - repeat!.value === 1 + shortRows[0]!.value);
        return {
            pairs: [[yoke.start, fresh.start], [yoke.total, fresh.total], [yoke.body, fresh.body], [yoke.sleeve, fresh.sleeve]],
            notes,
            settled: isCounted ? [{ start: shortRows[0]!.offset, end: shortRows[0]!.offset + String(shortRows[0]!.value).length }] : undefined,
        };
    } };
}

// How many rounds are worked in all between `decreases` decreases when that
// isn't a whole number each: the spacings either side, shared out, and the one
// used most (the one the page shows). Null if one spacing does, or one would be
// every round.
export function mixedSpacing(decreases: number, rounds: number): { mix: { longer: { interval: number; times: number }; shorter: { interval: number; times: number } }; printed: number } | null {
    const shorter = Math.floor(rounds / decreases);
    const longerTimes = Math.round(rounds) - shorter * decreases;
    if (shorter < 2 || longerTimes <= 0 || longerTimes >= decreases) return null;
    const mix = { longer: { interval: shorter + 1, times: longerTimes }, shorter: { interval: shorter, times: decreases - longerTimes } };
    // The first decrease is on the page already, so it comes off the spacing used
    // most, and the page shows whichever is used most after that.
    const shorterTimes = decreases - longerTimes;
    const left = longerTimes >= shorterTimes ? { longer: longerTimes - 1, shorter: shorterTimes } : { longer: longerTimes, shorter: shorterTimes - 1 };
    return { mix, printed: left.longer >= left.shorter ? shorter + 1 : shorter };
}

// Rounds and short-row pairs written out before a repeat, at most: a round 1, or
// two pairs of short rows and then a round 1.
const MOST_WRITTEN = 3;

// Shares `total` between counts in proportion to what they were, the
// biggest remainder rounding up. Null if there is nothing to share.
export function shareUnits(was: number[], total: number): number[] | null {
    const sum = was.reduce((a, b) => a + b, 0);
    if (sum <= 0 || total < 0) return null;
    const ideal = was.map(n => n * total / sum);
    const shares = ideal.map(Math.floor);
    const byRemainder = ideal.map((n, i) => ({ i, rest: n - Math.floor(n), n: was[i]! })).sort((a, b) => b.rest - a.rest || b.n - a.n);
    for (let left = total - shares.reduce((a, b) => a + b, 0), k = 0; left > 0; left--, k++) shares[byRemainder[k]!.i]!++;
    return shares;
}

// A top-down raglan worded by what its numbers mean (raglanWording.ts): the
// round at the split with its parts, the stitches the increases started from,
// what's cast on under each arm, and the stitches left once the sleeves are
// held. They're read together only if they add up (raglanModel.ts). Numbers
// this doesn't read are left to the general rules.
function raglanWording(context: MatchContext): YokeReading | null {
    const all = <N extends string>(found: ReturnType<typeof readSlot<N>>) => found.flatMap(f => f.matches);
    const splits = all(readSlot(context, SPLIT_PARTS));
    // The earliest count is the start: the ones after it have the increases in.
    const starts = all(readSlot(context, START_TOTAL)).sort((a, b) => a.start.offset - b.start.offset);
    const startParts = all(readSlot(context, START_PARTS));
    const underarms = all(readSlot(context, UNDERARM));
    const needles = all(readSlot(context, ON_NEEDLES));
    const raglanRepeats = all(readSlot(context, INCREASE_REPEATS)).map(m => m.times).sort((a, b) => a.offset - b.offset);
    const shortRepeats = all(readSlot(context, SHORT_ROW_REPEATS)).map(m => m.times).sort((a, b) => a.offset - b.offset);
    if (!splits.length || !starts.length || !underarms.length || !needles.length || !raglanRepeats.length) return null;

    for (const { total, frontBack, sleeve } of splits) {
        for (const { start } of starts) {
            const units = (total.value - start.value) / PER_ROUND;
            const sleeveStart = sleeve.value - PER_SECTION * units;
            const frontStart = frontBack.value - PER_SECTION * units;
            if (!Number.isInteger(units) || units < 1 || sleeveStart < 1 || frontStart < 1) continue;
            for (const { underarm } of underarms) {
                const onNeedles = total.value - 2 * sleeve.value + 2 * underarm.value;
                const facts = {
                    start: start.value, perUnit: PER_ROUND, units, total: total.value, frontBack: frontBack.value, sleeve: sleeve.value, seam: 0,
                    frontBackStart: frontStart, sleeveStart, underarm: underarm.value, onNeedles,
                };
                const body = needles.filter(n => n.onNeedles.value === onNeedles);
                if (!body.length || raglanProblems(facts).length) continue;
                // Where the start's parts are printed, they have to be these.
                if (startParts.length && !startParts.some(m => m.frontBack.value === frontStart && m.sleeve.value === sleeveStart)) continue;

                // Each repeat of the increase rounds, with the short rows before it
                // if any, has to make up the rounds with what's written out.
                const groups: Array<{ short?: Printed; raglan: Printed; written: number }> = [];
                let previous = -1;
                for (const raglan of raglanRepeats) {
                    const short = shortRepeats.filter(s => s.offset > previous && s.offset < raglan.offset).at(-1);
                    const written = units - raglan.value - (short?.value ?? 0);
                    if (written >= 0 && written <= MOST_WRITTEN) groups.push({ ...(short && { short }), raglan, written });
                    previous = raglan.offset;
                }
                if (!groups.length) continue;

                const yoke = build(sleeveStart, frontStart, units, 0, underarm.value);
                return { yoke, smallestSleeve: 1, place: (p, fresh, pattern, knitter) => {
                    const seen = new Set<number>();
                    const add = (found: Printed | undefined, expected: number, to: number) => {
                        if (!found || seen.has(found.offset)) return;
                        seen.add(found.offset);
                        p.add(found, expected, to);
                    };
                    for (const m of starts) if (m.start.value === start.value) add(m.start, yoke.start, fresh.start);
                    for (const m of splits) if (m.total.value === total.value && m.frontBack.value === frontBack.value && m.sleeve.value === sleeve.value) {
                        add(m.total, yoke.total, fresh.total);
                        add(m.frontBack, yoke.front, fresh.front);
                        add(m.sleeve, yoke.sleeve, fresh.sleeve);
                    }
                    for (const m of underarms) if (m.underarm.value === underarm.value) add(m.underarm, yoke.underarm, fresh.underarm);
                    for (const m of body) add(m.onNeedles, yoke.body, fresh.body);
                    // The start's parts, wherever they're printed.
                    for (const m of [...startParts, ...all(readSlot(context, MARKED_PARTS))]) {
                        if (m.frontBack.value !== yoke.frontStart || m.sleeve.value !== yoke.sleeveStart) continue;
                        add(m.frontBack, yoke.frontStart, fresh.frontStart);
                        add(m.sleeve, yoke.sleeveStart, fresh.sleeveStart);
                    }
                    // Marked from the middle of the back, the first part is half of it
                    // and the last part is the rest.
                    for (const m of all(readSlot(context, MARKED_FROM_BACK_CENTRE))) {
                        const half = yoke.frontStart / 2;
                        if (m.sleeve.value !== yoke.sleeveStart || m.otherSleeve.value !== yoke.sleeveStart || m.frontBack.value !== yoke.frontStart) continue;
                        if (m.half.value !== Math.floor(half) && m.half.value !== Math.ceil(half)) continue;
                        const rounding = m.half.value === Math.floor(half) ? Math.floor : Math.ceil;
                        add(m.half, m.half.value, rounding(fresh.frontStart / 2));
                        add(m.sleeve, yoke.sleeveStart, fresh.sleeveStart);
                        add(m.frontBack, yoke.frontStart, fresh.frontStart);
                        add(m.otherSleeve, yoke.sleeveStart, fresh.sleeveStart);
                    }
                    // The increases spread round the cast-on to make the start: the
                    // stitches between them stay and the count of them follows.
                    const castOns = all(readSlot(context, CAST_ON));
                    for (const { between, times, rest } of readEvenRounds(context)) {
                        const used = (between.value + 1) * times.value + rest.value;
                        const cast = castOns.find(m => m.castOn.value === between.value * times.value + rest.value && used === start.value);
                        if (!cast) continue;
                        const castOn = rescaleCount(pattern.sts, knitter.sts, cast.castOn.value, 2, "yoke", "cast on");
                        const newTimes = fresh.start - castOn;
                        if (newTimes < 1) continue;
                        // The spacing stays if the stitches still fit it, or moves by
                        // the least that lets the last stretch be no longer than a gap.
                        // If none does, the largest gap that doesn't run short, so the least is
                        // left over and the line still adds up to the start.
                        // If the cast-on and the count are unchanged, so is what's printed.
                        const unchanged = castOn === cast.castOn.value && newTimes === times.value;
                        let newBetween = unchanged ? between.value : 0;
                        let largest = 0;
                        for (let gap = 1; !unchanged && gap <= castOn; gap++) {
                            const left = castOn - gap * newTimes;
                            if (left < 0) continue;
                            largest = gap;
                            if (left > gap) continue;
                            if (!newBetween || Math.abs(gap - between.value) < Math.abs(newBetween - between.value)) newBetween = gap;
                        }
                        if (!newBetween) newBetween = largest;
                        if (!newBetween) continue;
                        const newRest = castOn - newBetween * newTimes;
                        add(cast.castOn, cast.castOn.value, castOn);
                        add(between, between.value, newBetween);
                        add(times, times.value, newTimes);
                        if (newRest === 0) { if (!seen.has(rest.offset)) { seen.add(rest.offset); p.addTimes(rest, rest.value, 0); } } else add(rest, rest.value, newRest);
                    }
                    // Each round adds the same eight whatever the gauge.
                    for (const printed of readIncreasedBy(context)) if (printed.value === PER_ROUND) add(printed, PER_ROUND, PER_ROUND);
                    for (const { short, raglan, written } of groups) {
                        const shares = shareUnits(short ? [short.value, raglan.value] : [raglan.value], fresh.rounds - written);
                        const now = shares && (short ? { short: shares[0]!, raglan: shares[1]! } : { raglan: shares[0]! });
                        if (!now || now.raglan < 1) return null;
                        add(raglan, raglan.value, now.raglan);
                        if (short && now.short !== undefined) {
                            if (now.short !== 0) add(short, short.value, now.short);
                            else p.addTimes(short, short.value, 0);
                        }
                    }
                    // The sleeve, wherever its numbers are found and add up.
                    for (const m of all(readSlot(context, SLEEVE_HELD))) if (m.sleeve.value === yoke.sleeve) add(m.sleeve, yoke.sleeve, fresh.sleeve);
                    for (const m of all(readSlot(context, SLEEVE_PICKUP))) {
                        if (m.pickUp.value === yoke.underarm) add(m.pickUp, yoke.underarm, fresh.underarm);
                        else if (2 * m.pickUp.value === yoke.underarm) add(m.pickUp, m.pickUp.value, fresh.underarm / 2);
                    }
                    for (const m of all(readSlot(context, ARM_TOTAL))) if (m.arm.value === yoke.arm) add(m.arm, yoke.arm, fresh.arm);
                    const decreases = [
                        ...all(readSlot(context, SLEEVE_DECREASE_EVERY)),
                        ...all(readSlot(context, SLEEVE_DECREASE)).map(m => ({ ...m, every: undefined })),
                    ];
                    const ends: Array<[number, number]> = [];
                    const notes: YokeNote[] = [];
                    for (const { every, times, end } of decreases) {
                        if (sleeveProblems(yoke.sleeve, yoke.underarm, yoke.arm, times.value, end.value).length) continue;
                        const sleeve = rescaleSleeve(yoke.arm, fresh.arm, times.value + 1, every?.value ?? 1, pattern, knitter);
                        if (sleeve.decreases < 2) continue;
                        add(times, times.value, sleeve.decreases - 1);
                        add(end, end.value, sleeve.cuff);
                        if (every) {
                            // Rounds that don't divide evenly between the decreases are
                            // shared between two spacings, and a note says how.
                            const mix = mixedSpacing(sleeve.decreases, (times.value + 1) * every.value * knitter.rows / pattern.rows);
                            add(every, every.value, mix?.printed ?? sleeve.every);
                            if (mix) notes.push({ offset: every.offset, needed: true, noRetry: true, text: spacingNote({ mix: mix.mix, intervalRows: mix.printed, eventCount: sleeve.decreases, statedCount: sleeve.decreases - 1, decreasing: true }, "round", false) });
                        }
                        ends.push([end.value, sleeve.cuff]);
                    }
                    return { pairs: [[yoke.start, fresh.start], [yoke.total, fresh.total], [yoke.body, fresh.body], [yoke.sleeve, fresh.sleeve], [yoke.arm, fresh.arm], ...ends], notes };
                } };
            }
        }
    }
    return null;
}

// A panel yoke: "[k2, p8 (8, 10), k2, PM, k22 (26, 28), PM] twice", with a purled panel
// down the middle of each sleeve.
function panelWording(context: MatchContext): YokeReading | null {
    const [setup] = readPhrase(context, String.raw`\[k2, p#, k2, PM, k#, PM\] twice`);
    const [castOn] = readPhrase(context, "cast on#sts, place BOR");
    const [increase] = readPhrase(context, String.raw`knit increasing#sts evenly spaced\. \[#sts\]`);
    const [rounds] = readPhrase(context, String.raw`work rounds 1-2 a total of#times\. this is#rounds\. \[#total sts,#sts at each sleeve,#sts at each front and back\]`);
    const held = readPhrase(context, "place the#sts to the next marker on hold");
    const [underarm] = readPhrase(context, "cast on#sts using backwards loop");
    const [front] = readPhrase(context, "knit#sts to the next marker");
    const [body] = readPhrase(context, String.raw`\[#body sts`);
    const [heldBack] = readPhrase(context, "place#held sts");
    const pickUps = readPhrase(context, "pick up and knit(?: a further)?#sts(?:,| at underarm)");
    const [arm] = readPhrase(context, String.raw`\[#sts\] throughout the sleeve`);
    if (!setup || !castOn || !increase || !rounds || !held[0] || !underarm || !front || !body || !heldBack || !arm) return null;

    const edges = 4;
    const yoke = build(setup[0]!.value + edges, setup[1]!.value, rounds[0]!.value, 0, underarm[0]!.value);
    return { yoke, smallestSleeve: edges + 2, place: (p, fresh, pattern, knitter) => {
        const newCastOn = rescaleCount(pattern.sts, knitter.sts, castOn[0]!.value, 2, "neckline", "stitches");

        const castOns = [castOn, ...readPhrase(context, "cast-on, this is#sts")];
        for (const [printed] of castOns) p.add(printed, yoke.start - increase[0]!.value, newCastOn);
        p.add(increase[0], yoke.start - castOn[0]!.value, fresh.start - newCastOn);
        p.add(increase[1], yoke.start, fresh.start);
        for (const [panel] of [setup, ...readPhrase(context, "the central#sts purled")]) p.add(panel, yoke.sleeveStart - edges, fresh.sleeveStart - edges);
        p.add(setup[1], yoke.frontStart, fresh.frontStart);
        const roundValues = (y: Yoke) => [y.rounds, 2 * y.rounds, y.total, y.sleeve, y.front];
        roundValues(yoke).forEach((value, i) => p.add(rounds[i], value, roundValues(fresh)[i]!));
        for (const [sleeve] of [...held, heldBack]) p.add(sleeve, yoke.sleeve, fresh.sleeve);
        p.add(underarm[0], yoke.underarm, fresh.underarm);
        p.add(front[0], yoke.front, fresh.front);
        p.add(body[0], yoke.body, fresh.body);
        for (const [pickUp] of pickUps) p.add(pickUp, yoke.underarm / 2, fresh.underarm / 2);
        p.add(arm[0], yoke.arm, fresh.arm);

        const cuffs: Array<[number, number]> = [];
        for (const [even, every, times, cuff] of readPhrase(context, String.raw`work#rounds even\. work these#rounds a total of#times\. \[#sts\]`)) {
            const sleeve = rescaleSleeve(yoke.arm, fresh.arm, times!.value, every!.value, pattern, knitter);
            p.add(even, every!.value - 1, sleeve.every - 1);
            p.add(every, every!.value, sleeve.every);
            p.add(times, times!.value, sleeve.decreases);
            p.add(cuff, yoke.arm - 2 * times!.value, sleeve.cuff);
            cuffs.push([cuff!.value, sleeve.cuff]);
        }
        placeBackNeck(context, yoke, fresh, pattern, knitter, p);
        return { pairs: [
            [castOn[0]!.value, newCastOn], [yoke.start, fresh.start], [yoke.total, fresh.total], [yoke.sleeve, fresh.sleeve],
            [yoke.body, fresh.body], [yoke.arm, fresh.arm], ...cuffs,
        ] };
    } };
}

// Optional short rows either side of the middle of the back, each turning five
// stitches before the last.
function placeBackNeck(context: MatchContext, yoke: Yoke, fresh: Yoke, pattern: Gauge, knitter: Gauge, p: Placements): void {
    const [center] = readPhrase(context, "3 times, k#, place CB marker");
    const turns = readPhrase(context, "[kp]#, turn work");
    const [repeats] = readPhrase(context, "work short rows 3-4 a total of#, this is#rows");
    if (!center || !turns[0] || !repeats) return;
    const width = Math.round(turns[0][0]!.value * knitter.sts / pattern.sts);
    const times = Math.round(repeats[0]!.value * knitter.rows / pattern.rows);
    const stitchesBetweenTurns = 5;
    const newTimes = Math.max(1, Math.min(times, Math.floor((width - 1) / stitchesBetweenTurns)));
    p.add(center[0], yoke.front / 2, fresh.front / 2);
    for (const [turn] of turns) p.add(turn, turns[0][0]!.value, width);
    p.add(repeats[0], repeats[0]!.value, newTimes);
    p.add(repeats[1], 2 * repeats[0]!.value, 2 * newTimes);
}

// A cardigan's yoke, with a front on either side of the opening.
export interface Cardigan {
    castOn: number;
    // Row 5 between the bands: a front, sleeve, back, sleeve and front.
    setup: [number, number, number, number, number];
    // How many times the increase rows are worked. Half a time is the first
    // increase row and the wrong-side row after it.
    repeats: number;
    total: number;
    front: number;
    sleeve: number;
    back: number;
    body: number;
    cuff: number;
    // With fewer rows to the inch, some wrong-side rows increase as well: every
    // how many, at the raglan markers only.
    wrongSideEvery?: number;
}

const BAND = 3;
const FIRST_INCREASE = 8;
const BOTH_INCREASES = 18;
const ROWS_PER_REPEAT = 4;
const UNDERARM_PICKUP = 2;

// The bands stay as wide as they are. The cast-on, sleeves and cuff stay even,
// for the k1, p1 rib and for sleeves decreased two at a time, which leaves the
// body even too. Where the parts can't all be ideal, the body comes first,
// since that sets the chest.
export function rescaleCardigan(old: Cardigan, pattern: Gauge, knitter: Gauge): Cardigan | null {
    if (!(pattern.sts > 0 && knitter.sts > 0)) return null;
    const ratio = knitter.sts / pattern.sts;
    const even = (count: number) => rescaleCount(pattern.sts, knitter.sts, count, 2, "yoke", "stitches");
    const castOn = even(old.castOn);
    const start = castOn + 2 * BAND;

    const idealTotal = old.total * ratio;
    let repeats = 0;
    let total = start;
    for (let halves = 1; total < idealTotal; halves++) {
        const next = start + BOTH_INCREASES * Math.floor(halves / 2) + (halves % 2 ? FIRST_INCREASE : 0);
        if (Math.abs(next - idealTotal) > Math.abs(total - idealTotal)) break;
        [repeats, total] = [halves / 2, next];
    }
    if (repeats < 1) return null;

    let setup: Cardigan["setup"] | null = null;
    let setupError = Infinity;
    for (let sleeve = 1; 2 * sleeve < castOn; sleeve++) {
        for (let right = 1; 2 * right + 2 * sleeve < castOn; right++) {
            // The two fronts are never more than a stitch apart.
            for (const left of [right, right + 1]) {
                const option: Cardigan["setup"] = [left, sleeve, castOn - left - right - 2 * sleeve, sleeve, right];
                const error = option.reduce((sum, count, i) => sum + (count - old.setup[i]! * ratio) ** 2, 0);
                if (option[2] > 0 && error < setupError) [setup, setupError] = [option, error];
            }
        }
    }
    if (!setup) return null;

    let best: Cardigan | null = null;
    let bestError = Infinity;
    for (let sleeve = 2; 2 * sleeve < total; sleeve += 2) {
        const body = total - 2 * sleeve;
        // The front and back share out the body in the pattern's proportions.
        const front = Math.round(old.front * body / old.body);
        const error = (body - old.body * ratio) ** 2 + 2 * (sleeve - old.sleeve * ratio) ** 2;
        if (front > BAND && body > 2 * front && error < bestError) {
            [best, bestError] = [{ castOn, setup, repeats, total, front, sleeve, back: body - 2 * front, body, cuff: even(old.cuff) }, error];
        }
    }
    return best && best.cuff < best.sleeve + UNDERARM_PICKUP ? best : null;
}

// The same cardigan when its yoke comes out too deep, or null if it doesn't or
// if this fits no better.
// Every right-side row already increases, so a few wrong-side rows do too,
// evenly spread to keep the raglan lines straight. The neck edges stay out of
// those, which leaves the V at the pattern's slope. Depth, body and sleeves are
// weighed together in inches, depth and sleeves double.
export function rescaleDeepCardigan(old: Cardigan, fresh: Cardigan, pattern: Gauge, knitter: Gauge): Cardigan | null {
    const idealRows = ROWS_PER_REPEAT * old.repeats * knitter.rows / pattern.rows;
    if (Math.round(ROWS_PER_REPEAT * fresh.repeats - idealRows) < FEWEST_PLAIN_ROUNDS) return null;
    const ratio = knitter.sts / pattern.sts;
    const inches = (count: number, ideal: number) => (count - ideal) / knitter.sts;

    const misfit = (rows: number, body: number, sleeve: number) =>
        2 * ((rows - idealRows) / knitter.rows) ** 2 + inches(body, old.body * ratio) ** 2 + 2 * inches(sleeve, old.sleeve * ratio) ** 2;

    let best: Cardigan | null = null;
    let bestError = misfit(ROWS_PER_REPEAT * fresh.repeats, fresh.body, fresh.sleeve);
    const nearest = Math.round(idealRows / 2);
    // Each repeat has two right-side rows, and as many wrong-side ones.
    for (let pairs = Math.max(2, nearest - 1); pairs <= nearest + 1; pairs++) {
        // Not so few that plain rows would have to go back in.
        if (plainRoundsToAdd(ROWS_PER_REPEAT * old.repeats, 2 * pairs, pattern, knitter)) continue;
        for (let every = 2; every < pairs; every++) {
            // The last wrong-side row takes the markers out, so it can't increase.
            if (pairs % every === 0) continue;
            const total = fresh.castOn + 2 * BAND + BOTH_INCREASES * Math.floor(pairs / 2) + FIRST_INCREASE * (pairs % 2 + Math.floor(pairs / every));
            for (let sleeve = 2; 2 * sleeve < total; sleeve += 2) {
                const body = total - 2 * sleeve;
                const front = Math.round(old.front * body / old.body);
                if (front <= BAND || body <= 2 * front || fresh.cuff >= sleeve + UNDERARM_PICKUP) continue;
                const error = misfit(2 * pairs, body, sleeve);
                if (error < bestError) [best, bestError] = [{ ...fresh, repeats: pairs / 2, total, front, sleeve, back: body - 2 * front, body, wrongSideEvery: every }, error];
            }
        }
    }
    return best;
}

// An open cardigan: "K19(22, 25), place 32(36, 40) on holder, K40(44, 48), ...", with
// the cast-on and neckline the same for every size.
//
// Why this stays its own reader: an open-front cardigan has a cast-on and neckline that stay the same for every size, which the shared raglan reader doesn't read.
// With this reader off, the dataset runs for its pattern lose stamps (80 fewer across 4 runs,
// compared at four gauges).
export function readCardigan(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes } = context.resolved!;
    // The first match of a phrase, as one number from each group: the only one,
    // or the knitter's from a list. "#" stands for a list.
    const read = (phrase: string): { numbers: Printed[]; start: number; end: number } | null => {
        const source = phrase.replaceAll(" ", String.raw`\s+`).replaceAll("#", String.raw`\s*(\d+\s*\(\s*\d+(?:\s*,\s*\d+)*\s*\))\s*`);
        const match = new RegExp(source, "di").exec(context.patternText);
        if (!match) return null;
        const numbers = match.indices!.slice(1).map(group => {
            const [start, end] = group!;
            const found = [...context.patternText.slice(start, end).matchAll(/\d+/g)].map(m => ({ value: Number(m[0]), offset: start + m.index }));
            return found.length === 1 ? found[0] : found.length === totalSizes ? found[position - 1] : undefined;
        });
        return numbers.every(n => n) ? { numbers: numbers as Printed[], start: match.index, end: match.index + match[0].length } : null;
    };

    const castOn = read(String.raw`cast on: (\d+) sts`);
    const firstBand = read(String.raw`pick up and knit 3 sts from side of work \((\d+) sts\)`);
    const setup = read(String.raw`K3, P(\d+), pm, P(\d+), pm, P(\d+), pm, P(\d+), pm, P(\d+), pick up and knit 3 sts from side of work \((\d+) sts\)`);
    const increases = read(String.raw`\(8 sts added\).*?\(10 sts added\).*?repeat rows 6-9 until#sts`);
    const boy = read("K1, K2 tog, YO, K#, place#(?:sts )?on holder, K#, place#(?:sts )?on holder, K#girl:");
    const girl = read("girl: K#, place#(?:sts )?on holder, K#, place#(?:sts )?on holder, K#, YO, K2 tog, K1#sts");
    const buttonholes = read(String.raw`buttonholes every ((?:[\s,()]*\d+\s*th)+)`);
    const held = read("distribute the#sleeve sts and pick up 2 sts");
    const arm = read("center of the underarm#");
    const armAgain = read(String.raw`ssk after the marker\)#`);
    const cuff = read("repeat: rows 1-4 until#");
    if (!castOn || !firstBand || !setup || !increases || !boy || !girl || !buttonholes || !held || !arm || !armAgain || !cuff) return null;

    const values = setup.numbers.slice(0, 5).map(n => n.value) as Cardigan["setup"];
    const [total] = increases.numbers;
    const [, , back, , front] = boy.numbers;
    const start = castOn.numbers[0]!.value + 2 * BAND;
    const old: Cardigan = {
        castOn: castOn.numbers[0]!.value, setup: values, repeats: (total!.value - start) / BOTH_INCREASES, total: total!.value,
        front: front!.value, sleeve: held.numbers[0]!.value, back: back!.value, body: 2 * front!.value + back!.value, cuff: cuff.numbers[0]!.value,
    };
    const addsUp = values.reduce((sum, n) => sum + n, 0) === old.castOn && Number.isInteger(old.repeats) && old.body + 2 * old.sleeve === old.total;
    const usual = addsUp ? rescaleCardigan(old, pattern, knitter) : null;
    if (!usual) return null;
    const fresh = rescaleDeepCardigan(old, usual, pattern, knitter) ?? usual;

    const p = new Placements();
    const all = (found: { numbers: Printed[] }, counts: (c: Cardigan) => number[]) => found.numbers.forEach((n, i) => p.add(n, counts(old)[i]!, counts(fresh)[i]!));
    all(castOn, c => [c.castOn]);
    all(firstBand, c => [c.castOn + BAND]);
    all(setup, c => [...c.setup, c.castOn + 2 * BAND]);
    all(increases, c => [c.total]);
    // The buttonhole takes up the first three stitches of its front.
    all(boy, c => [c.front - BAND, c.sleeve, c.back, c.sleeve, c.front]);
    all(girl, c => [c.front, c.sleeve, c.back, c.sleeve, c.front - BAND, c.body]);
    all(held, c => [c.sleeve]);
    for (const found of [arm, armAgain]) all(found, c => [c.sleeve + UNDERARM_PICKUP]);
    all(cuff, c => [c.cuff]);
    // Buttonholes go on the right side, so they're an even number of rows apart.
    const [every] = buttonholes.numbers;
    p.add(every, every!.value, rescaleCount(pattern.rows, knitter.rows, every!.value, 2, "body", "rows"));

    const rows = ROWS_PER_REPEAT * old.repeats;
    const newRows = ROWS_PER_REPEAT * fresh.repeats;
    const plainRows = 2 * Math.round(plainRoundsToAdd(rows, newRows, pattern, knitter) / 2);
    const steps = [...(Number.isInteger(fresh.repeats) ? [] : ["stop after row 7"]), ...(plainRows ? [`+ ${plainRows} plain rows before dividing`] : [])];
    // Row 5 is a wrong-side row too, so the note says where to count from.
    const notes = [
        ...(steps.length ? [steps.join(", ")] : []),
        ...(fresh.wrongSideEvery ? [`every ${ordinal(fresh.wrongSideEvery)} wrong-side row (row 7 is 1st): Pfb (purl front and back) before and after each marker`] : []),
    ];
    const found = result(p, [
        [old.castOn, fresh.castOn], [old.total, fresh.total], [old.body, fresh.body],
        [old.sleeve + UNDERARM_PICKUP, fresh.sleeve + UNDERARM_PICKUP], [old.cuff, fresh.cuff],
    ], notes.map(text => ({ offset: total!.offset, text })));
    return found && { ...found, settled: [{ start: castOn.start, end: girl.end }, { start: buttonholes.start, end: buttonholes.end }, { start: held.start, end: cuff.end }] };
}

// A top-down raglan found by what its numbers add up to, not by the words around
// them (raglanSolver.ts). Only tried when no reader of the wording found one.
// It rescales the yoke and nothing past it: the sleeve's decreases have no
// wording to find them by, so they are left to the general rules.
// A knitter's gauge a long way from the pattern's, or a stitch and row gauge in
// no usual proportion, is more likely a typing slip (200 sts, or rows and
// stitches the wrong way round) than a gauge, so the yoke is left to the
// general rules, which don't rebuild the whole of it.
const LARGEST_CHANGE = 2;
const ROWS_PER_STITCH = { fewest: 0.75, most: 3 };

export function isPlausibleChange(pattern: Gauge, knitter: Gauge): boolean {
    const within = (ratio: number) => ratio <= LARGEST_CHANGE && ratio >= 1 / LARGEST_CHANGE;
    const shape = knitter.rows / knitter.sts;
    return within(knitter.sts / pattern.sts) && within(knitter.rows / pattern.rows) && shape >= ROWS_PER_STITCH.fewest && shape <= ROWS_PER_STITCH.most;
}

// A sleeve's first round: its held stitches and the pick-up, which moves with the underarm.
function armDifference(solved: { places: Array<{ role: string; difference?: number }> }): number {
    return solved.places.find(p => p.role === "pickUp")?.difference ?? 0;
}

export function readSolvedYoke(context: MatchContext, counts: number[], pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!isPlausibleChange(pattern, knitter)) return null;
    const solved = solveForSize(context, counts);
    if (!solved) return null;
    const yoke = build(solved.sleeveStart, solved.frontStart, solved.units, solved.seam, solved.underarm);
    const fresh = rescaleYoke(yoke, pattern, knitter, 1, solved.bodyMultiple);
    if (!fresh) return null;
    const to: Record<string, number> = {
        start: fresh.start, total: fresh.total, frontBack: fresh.front, sleeve: fresh.sleeve, onNeedles: fresh.body,
        underarm: fresh.underarm, frontStart: fresh.frontStart, sleeveStart: fresh.sleeveStart,
    };
    const p = new Placements();
    const seen = new Set<number>();
    const tapers: NonNullable<YokeResult["tapers"]> = [];
    // A held stretch is kept only where the yoke has increases left over for before it.
    const fits = (held: number | undefined) => held !== undefined && fresh.rounds > held;
    const notes: YokeNote[] = [];
    const tooShort = solved.places.find(p => p.held !== undefined && !fits(p.held));
    if (tooShort) notes.push({ offset: tooShort.offset, needed: true, text: `your gauge needs ${fresh.rounds} increase rounds in all, too few for the ${tooShort.held} set out after this` });
    for (const place of solved.places) {
        if (seen.has(place.offset)) continue;
        if (place.role === "held" && !fits(place.held)) continue;
        seen.add(place.offset);
        // A repeat counts rounds or pairs of them, less what's written out.
        let now: number;
        if (place.role === "repeat") now = place.perUnit! * fresh.rounds - place.written!;
        else if (place.role === "splitSleeve") now = fresh.sleeve - place.trim!;
        else if (place.role === "splitFront") now = fresh.front - place.trim!;
        else if (place.role === "pickUp") now = fresh.underarm + place.difference!;
        else if (place.role === "arm") now = fresh.sleeve + (fresh.underarm + armDifference(solved));
        else if (place.role.startsWith("taper") || place.role.startsWith("next")) {
            // The stitches decreased scale with the stitch gauge, two a decrease, so
            // the end follows from the sleeve's first round. The decreases are
            // spread over the same length as before. A second
            // taper carries on from there, with as many decreases as it had.
            const t = place.taper!;
            const newArm = fresh.sleeve + fresh.underarm + armDifference(solved);
            // A pattern that decreases more than once still does.
            const times = t.times && Math.max(Math.min(2, t.times), Math.round(t.times * knitter.sts / pattern.sts));
            const end = newArm - 2 * times;
            // From the first decrease to the last there is one gap fewer than decreases.
            const rows = knitter.rows / pattern.rows;
            const every = Math.max(2, Math.round(t.every * rows * (t.times > 1 && times > 1 ? (t.times - 1) / (times - 1) : 1)));
            const nextEnd = t.next && end - t.next.lost - 2 * t.next.times;
            now = place.role === "taperTimes" ? times : place.role === "taperEvery" ? every : place.role === "taperEnd" ? end
                : place.role === "nextTimes" ? t.next!.times : place.role === "nextEvery" ? Math.max(2, Math.round(t.next!.every * rows)) : nextEnd!;
            // The solver has done this shaping, so the general rules are told to leave it.
            if (place.role === "taperTimes") tapers.push({ start: t.arm, times: t.times, end: t.end, newEnd: end });
            if (place.role === "nextTimes") tapers.push({ start: t.end - t.next!.lost, times: t.next!.times, end: t.end - t.next!.lost - 2 * t.next!.times, newEnd: nextEnd! });
        } else if (place.role.startsWith("stage")) {
            // Part way through the increases, in the same share of them as before.
            // Unless what comes after is held, and fits: then this takes all the change.
            const stops = fits(place.held) ? fresh.rounds - place.held! : Math.min(fresh.rounds - 1, Math.max(1, Math.round(place.units! * fresh.rounds / solved.units)));
            now = place.role === "stageFront" ? fresh.frontStart + 2 * stops : place.role === "stageSleeve" ? fresh.sleeveStart + 2 * stops - place.trim!
                : place.role === "stageTotal" ? fresh.start + PER_ROUND * stops : place.perUnit! * stops - place.written!;
        } else if (place.role === "held") now = place.value;
        else now = place.role === "sleeveStart" ? fresh.sleeveStart - (place.trim ?? 0) : place.role === "frontStart" ? fresh.frontStart - (place.trim ?? 0) : to[place.role]!;
        p.add({ value: place.value, offset: place.offset }, place.value, now);
    }
    // The sleeve's first round is what the pattern prints, if it prints a pick-up.
    const pickUp = solved.places.find(p => p.role === "pickUp");
    const arm: [number, number] = pickUp ? [yoke.sleeve + pickUp.value, fresh.sleeve + fresh.underarm + pickUp.difference!] : [yoke.arm, fresh.arm];
    const found = result(p, [[yoke.start, fresh.start], [yoke.total, fresh.total], [yoke.body, fresh.body], [yoke.sleeve, fresh.sleeve], arm, ...tapers.map(t => [t.end, t.newEnd] as [number, number])], notes);
    return found && { ...found, tapers };
}

// The new numbers for a yoke, or a body split in half, or null for any other
// pattern. `counts` are the stitch counts the parser read for the knitter's size.
export function findYoke(context: MatchContext, counts: number[], pattern: Gauge, knitter: Gauge): YokeResult | null {
    // A hat's crown doesn't depend on the rows, or on finding a size: a needle
    // "size 7/8" can look like two of them. A one-size raglan has no sizes either.
    return findSized(context, counts, pattern, knitter) ?? readHatCrown(context, pattern, knitter) ?? readMeasuredRaglan(context, pattern, knitter);
}

function findSized(context: MatchContext, counts: number[], pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!(pattern.sts > 0 && pattern.rows > 0 && knitter.sts > 0 && knitter.rows > 0)) return null;
    const size = context.resolved ?? sizeFromCounts(context, counts);
    if (!size) return null;
    const sized = { ...context, resolved: { ...context.resolved, ...size } as MatchContext["resolved"] };
    return readSharedYoke(sized, pattern, knitter) ?? readCardigan(sized, pattern, knitter) ?? readVNeckYoke(sized, pattern, knitter) ?? readSplitBody(sized, pattern, knitter) ?? readCollarYoke(sized, pattern, knitter) ?? readRibRaglan(sized, pattern, knitter) ?? readChartYoke(sized, pattern, knitter) ?? readShortRowRaglan(sized, pattern, knitter) ?? readFlatVest(sized, pattern, knitter) ?? readBottomUpNeck(sized, pattern, knitter) ?? readSetupRaglan(sized, pattern, knitter) ?? readSlitHemRaglan(sized, pattern, knitter) ?? readSolvedYoke(sized, counts, pattern, knitter);
}
