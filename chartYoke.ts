import type { MatchContext } from "./matchRules.js";
import { Placements, result, type Gauge, type Printed, type YokeNote, type YokeResult } from "./placements.js";

// Round yokes worked from a chart, like Lavender Field: cast on, increase to
// whole repeats of the chart, work it, increase again, then split into body and
// sleeves. The chart is a picture, so it can't be changed, only worked a
// different number of times. The two increase rounds are written out for each
// size, and have to use up every stitch, so the counts are chosen together.

// Each repeat of the chart grows from 6 stitches to 15 over 55 rounds.
const CHART = { start: 6, end: 15, rounds: 55 };
// The cast-on, the two increase rounds and the plain one between them.
const OTHER_YOKE_ROUNDS = 4;

// How each size's increase round before the chart is written:
type Setup =
    | "none"
    | "each"     // *K a, kfb*
    | "pair"     // *K a, kfb, k b, kfb*
    | "group"    // *(K a, kfb) x n, k b, kfb*
    | "groupEnd" // the same, until some are left: k c, kfb
    | "pairs";   // *(K a, kfb, k b, kfb) x n, k c, kfb*
// And the one after it:
type After =
    | "each"     // K c, *m1L, k a*
    | "pair"     // K c, *k a, m1L, k b, m1L*
    | "ledPair"; // K c, m1L, *k a, m1L, k b, m1L*

export interface ChartYokeShape {
    setup: Setup;
    after: After;
}

export interface ChartYoke {
    castOn: number;
    // The numbers in each increase round as they're printed, the last being how
    // many stitches it adds.
    setup: number[];
    repeats: number;
    after: number[];
    sleeve: number;
    front: number;
    underarm: number;
    // Times the last two short rows are worked again.
    shortRepeats: number;
    plainRounds: number;
    // Sleeve decrease rounds after the first.
    decreases: number;
}

export interface SleeveLength {
    // Inches of sleeve before the cuff, and between decreases.
    length: number;
    every: number;
}

export function chartYokeCounts(y: ChartYoke) {
    const end = CHART.end * y.repeats;
    const half = Math.floor(y.front / 2);
    const top = y.sleeve + y.underarm + 2;
    return {
        start: CHART.start * y.repeats, end, total: end + y.after.at(-1)!,
        // The round starts in the middle of the back, which matches the front.
        half, otherHalf: y.front - half, body: 2 * (y.front + y.underarm),
        // One more stitch is picked up at each end of the underarm.
        pickUp: y.underarm / 2, top, firstDecrease: top - 2, cuff: top - 2 - 2 * y.decreases,
    };
}

interface Recipe {
    numbers: number[];
    // How unevenly the increases are spread.
    uneven: number;
}

// The numbers for a setup round that adds `added` stitches to `castOn`, or null
// if one written that way can't.
export function setupRound(shape: Setup, castOn: number, added: number): Recipe | null {
    if (shape === "none") return added === 0 ? { numbers: [], uneven: 0 } : null;
    if (added < 2) return null;
    let best: Recipe | null = null;
    const consider = (uneven: number, numbers: number[]) => { if (!best || uneven < best.uneven) best = { numbers, uneven }; };
    // A group of one reads oddly, so it's a last resort.
    const groupOfOne = (n: number) => n === 1 ? 0.5 : 0;
    const mostGroups = 8;
    if (shape === "each") {
        if (castOn % added === 0 && castOn / added >= 2) consider(0, [castOn / added - 1, added]);
    } else if (shape === "pair") {
        const times = added / 2;
        if (added % 2 === 0 && castOn % times === 0 && castOn / times >= 4) {
            const knit = castOn / times - 2;
            consider(0, [Math.ceil(knit / 2), Math.floor(knit / 2), added]);
        }
    } else for (let n = 1; n <= mostGroups; n++) {
        const perTime = shape === "pairs" ? 2 * n + 1 : n + 1;
        const times = (shape === "groupEnd" ? added - 1 : added) / perTime;
        if (!Number.isInteger(times) || times < 1) continue;
        if (shape === "groupEnd") {
            for (let a = 1; a <= castOn / (times * perTime); a++) for (const b of [a - 1, a, a + 1]) {
                const c = castOn - times * (n * (a + 1) + b + 1) - 1;
                if (b >= 1 && c >= 1 && Math.abs(c - a) <= 2) consider(groupOfOne(n) + Math.abs(c - a) * 0.1, [a, n, b, c + 1, c, added]);
            }
            continue;
        }
        if (castOn % times !== 0) continue;
        const knit = castOn / times - perTime;
        for (let a = 1; a * n <= knit; a++) {
            if (shape === "group") {
                const b = knit - n * a;
                if (b >= 1 && Math.abs(a - b) <= 1) consider(groupOfOne(n) + Math.abs(a - b) * 0.1, [a, n, b, added]);
            } else for (const b of [a, a + 1]) {
                const c = knit - n * (a + b);
                if (c >= 1 && Math.abs(c - a) <= 1) consider(groupOfOne(n) + Math.abs(c - a) * 0.1, [a, b, n, c, added]);
            }
        }
    }
    return best;
}

// The same for the round after the chart.
export function afterRound(shape: After, stitches: number, added: number): Recipe | null {
    if (added < 1) return null;
    if (shape === "each") {
        const a = Math.floor(stitches / added);
        const c = stitches - a * added;
        return a < 2 ? null : { numbers: [c, a, added], uneven: c };
    }
    const times = (shape === "pair" ? added : added - 1) / 2;
    if (!Number.isInteger(times) || times < 1) return null;
    let best: Recipe | null = null;
    const most = Math.floor(stitches / times);
    for (let both = most; both >= (shape === "pair" ? most : most - 3); both--) {
        const c = stitches - both * times;
        if (both < 4 || (shape === "ledPair" && c < 1)) continue;
        const uneven = shape === "pair" ? c : Math.abs(c - both / 2);
        if (!best || uneven < best.uneven) best = { numbers: [c, Math.floor(both / 2), Math.ceil(both / 2), added], uneven };
    }
    return best;
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_4_INCHES = 200;

export function rescaleChartYoke(old: ChartYoke, shape: ChartYokeShape, sleeve: SleeveLength, pattern: Gauge, knitter: Gauge): ChartYoke | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_4_INCHES && gauge.rows <= MOST_PER_4_INCHES)) return null;
    const stitches = knitter.sts / pattern.sts;
    const rows = knitter.rows / pattern.rows;
    const plainRounds = Math.max(1, Math.round(old.plainRounds * rows));
    // Short rows 1-4, and then the last two again.
    const shortRepeats = Math.max(1, Math.round(((4 + 2 * old.shortRepeats) * rows - 4) / 2));
    if (knitter.sts === pattern.sts) return { ...old, plainRounds, shortRepeats };

    const was = chartYokeCounts(old);
    const off = (count: number, printed: number) => (count - printed * stitches) / knitter.sts * 4;
    const evenNear = (printed: number, below: number, above: number) => {
        const middle = 2 * Math.floor(printed * stitches / 2);
        return Array.from({ length: (below + above) / 2 + 1 }, (_, i) => middle - below + 2 * i).filter(n => n >= 2);
    };
    const repeats = Math.floor(old.repeats * stitches);
    const fronts = Array.from({ length: 12 }, (_, i) => Math.floor(old.front * stitches) - 5 + i).filter(n => n > 1);

    let best: ChartYoke | null = null;
    let bestError = Infinity;
    for (let r = Math.max(3, repeats - 3); r <= repeats + 4; r++) {
        // The chart's lace stretches, so its last round counts for less.
        const chartError = off(CHART.start * r, was.start) ** 2 + (0.5 * off(CHART.end * r, was.end)) ** 2;
        // Even, for the neckband's "k1 tbl, p1".
        for (const castOn of evenNear(old.castOn, 10, 12)) {
            const setup = setupRound(shape.setup, castOn, CHART.start * r - castOn);
            if (!setup) continue;
            const neckError = chartError + off(castOn, old.castOn) ** 2 + setup.uneven * 0.1;
            for (const sleeveCount of evenNear(old.sleeve, 4, 6)) for (const underarm of evenNear(old.underarm, 2, 4)) {
                const top = sleeveCount + underarm + 2;
                const sleeveError = neckError + (2 * off(top, was.top)) ** 2 + off(underarm, old.underarm) ** 2;
                // The rest can only add to it.
                if (sleeveError >= bestError) continue;
                for (const front of fronts) {
                    const after = afterRound(shape.after, CHART.end * r, 2 * (front + sleeveCount) - CHART.end * r);
                    if (!after) continue;
                    const error = sleeveError + off(2 * (front + underarm), was.body) ** 2 + off(front, old.front) ** 2 + 0.3 * (after.uneven / knitter.sts * 4) ** 2;
                    if (error < bestError - 1e-9) {
                        best = { castOn, setup: setup.numbers, repeats: r, after: after.numbers, sleeve: sleeveCount, front, underarm, shortRepeats, plainRounds, decreases: 0 };
                        bestError = error;
                    }
                }
            }
        }
    }
    if (!best) return null;
    // No more decreases than there's sleeve for.
    const fit = Math.floor((sleeve.length - old.plainRounds / pattern.rows * 4) / sleeve.every + 1e-9);
    const decreases = Math.max(0, Math.min(Math.round((2 + 2 * old.decreases) * stitches / 2) - 1, fit));
    return { ...best, decreases };
}

// "#" stands for a list with a number (or "-") for every size, and "@" for one
// number. Returns each as its place in the text.
type Found = Array<{ start: number; end: number }>;
function find(text: string, phrase: string, sizes: number, from = 0): { groups: Found; start: number; end: number } | null {
    const number = String.raw`(?<![\d.])(?:-|\d+(?:\.\d+)?)(?![\d.])`;
    const source = phrase.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`).replaceAll(" ", String.raw`\s+`)
        .replaceAll("#", String.raw`((?:[\s,()]*${number}){${sizes}}\)?)`).replaceAll("@", String.raw`(\d+)`);
    const regex = new RegExp(source, "dgi");
    regex.lastIndex = from;
    const match = regex.exec(text);
    return match && { groups: match.indices!.slice(1).map(group => ({ start: group![0], end: group![1] })), start: match.index, end: match.index + match[0].length };
}

// One size's number in a list, or the number itself. Undefined for a "-".
function pick(text: string, { start, end }: { start: number; end: number }, position: number): Printed | undefined {
    const all = [...text.slice(start, end).matchAll(/\d+(?:\.\d+)?|-/g)];
    const own = all.length === 1 ? all[0] : all[position - 1];
    return own && own[0] !== "-" ? { value: Number(own[0]), offset: start + own.index } : undefined;
}

const SETUPS: Array<[Setup, string]> = [
    ["none", "K all."],
    ["each", "*K#, kfb; repeat from * until end. # sts inc'd, # sts on needles."],
    ["pairs", "*(K@, kfb, k@, kfb) x @, k@, kfb; repeat from * until end. @ sts inc'd, @ sts on needles."],
    ["groupEnd", "*(K@, kfb) x @, k@, kfb; repeat from * until @ sts remain, k@, kfb. @ sts inc'd, @ sts on needles."],
    ["group", "*(K@, kfb) x @, k@, kfb; repeat from * until end. @ sts inc'd, @ sts on needles."],
    ["pair", "*K@, kfb, k@, kfb; repeat from * until end. @ sts inc'd, @ sts on needles."],
];
const AFTERS: Array<[After, string]> = [
    ["each", "K#, *m1L, k#; repeat from * until end. # sts inc'd, # sts on needles."],
    ["ledPair", "K@, m1L, *k@, m1L, k@, m1L; repeat from * until end. @ sts inc'd, @ sts on needles."],
    ["pair", "K@, *k@, m1L, k@, m1L; repeat from * until end. @ sts inc'd, @ sts on needles."],
];

// "Sizes 2, 3 and 6 only Increase Round: ...", up to the next size's.
function readRecipe<T extends string>(text: string, start: number, end: number, sizes: number, position: number, shapes: Array<[T, string]>): { shape: T; printed: Printed[]; start: number; end: number } | null {
    const parts = [...text.slice(start, end).matchAll(/\bSizes?\s+([\d,\s]+(?:and\s+\d+\s+)?)only\s+(?:Increase|Next)\s+Round:\s*/gi)];
    const i = parts.findIndex(part => (part[1]!.match(/\d+/g) ?? []).map(Number).includes(position));
    if (i < 0) return null;
    const from = start + parts[i]!.index + parts[i]![0].length;
    const to = parts[i + 1] ? start + parts[i + 1]!.index : end;
    // "306sts on needles" is missing its space.
    const recipe = text.slice(from, to);
    for (const [shape, phrase] of shapes) {
        const match = find(recipe, phrase, sizes) ?? find(recipe, phrase.replace("@ sts on", "@sts on"), sizes);
        if (!match || match.start !== 0 || /\d/.test(recipe.slice(match.end))) continue;
        const printed = match.groups.map(group => pick(recipe, group, position));
        if (printed.some(p => !p)) return null;
        return { shape, printed: printed.map(p => ({ value: p!.value, offset: p!.offset + from })), start: start + parts[i]!.index, end: from + match.end };
    }
    return null;
}

interface ReadSize {
    old: ChartYoke;
    shape: ChartYokeShape;
    sleeve: SleeveLength;
    yokeLength: Printed;
    // The round after the chart is printed with one increase too few.
    missesOne: boolean;
    // As printed, which isn't always right.
    cuff: number;
    lines: Array<[Printed, (y: ChartYoke, c: ReturnType<typeof chartYokeCounts>) => number]>;
    start: number;
    end: number;
}

// Wording that's the same in every size, in the order it comes.
const PHRASES = {
    castOn: "YOKE SET UP CO # sts",
    start: "There are now # sts on needles.",
    repeats: "The chart repeats # times on each round.",
    end: "At the end of the chart there are # sts on needles. Change to larger needles and knit 1 round on all sts.",
    yokeLength: "until the yoke measures # cm / # inches from the cast on edge.",
    split: "Next Round: K#, put the next # sts on hold for the right sleeve, CO # sts for underarm, k#, put the next # sts on hold for the left sleeve, CO # sts for underarm, k until end.",
    body: "in the round. (# sts on needles for the body)",
    short1: "Short-row 1 (RS): K#, turn the work.",
    short2: "purl to BOR, sm, p#, turn the work.",
    shortRepeats: "Repeat Short-rows 3-4 another # times.",
    bodyLength: "until the body measures # cm / #” from the underarm",
    pickUp: "pick up and knit # sts along the side of the CO edge, then pick up and knit 1 st in the gap",
    pickUpAgain: "pick up and knit 1 st in the gap between the sleeve and the underarm CO edge and # sts along the second half",
    top: "in the round. (# sts on needles for the sleeve) Work @ rounds in Stockinette stitch.",
    firstDecrease: "K1, k2tog, k until 3 sts rem, ssk, k1. (2 sts dec'd, # sts on needles)",
    decreases: "Repeat the Sleeve Decrease Round every @ cm / #” another # times. (# sts on needles)",
    sleeveLength: "until the sleeve measures # cm / #” from the underarm",
    neckband: "starting at the middle of the back neck, pick up and knit # sts",
};

// Numbers that are the same at any gauge, or only say where you are.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`No\.\s*[\d-]+`, String.raw`©\s*Hobbii\s+\d{4}`, String.raw`hobbii-pattern-sku:[\d-]+`, String.raw`\d+(?:\.\d+)?\s*(?:cm\b|[”"])`,
    String.raw`\bk1\s+tbl\b`, String.raw`\bp1\b`, String.raw`\b[kp]2tog\b`, String.raw`\bsl1\b`, String.raw`\bm1L\b`, String.raw`\bk2,\s+turn\b|\bp2,\s+turn\b`,
    String.raw`\bShort-rows?\s+\d+(?:-\d+)?(?=\s+(?:\((?:RS|WS)\):|another))`, String.raw`\bWork\s+1\s+round\s+of\s+Stockinette\b`,
].join("|"), "gi");

function readSize(text: string, position: number, sizes: number): (ReadSize & { read: Found }) | null {
    const found = {} as Record<keyof typeof PHRASES, { groups: Found; start: number; end: number }>;
    let at = 0;
    for (const [name, phrase] of Object.entries(PHRASES)) {
        // "every 3 cm / 1.25”" is the same in every size.
        const match = find(text, name === "decreases" ? phrase.replace("@ cm / #”", "3 cm / 1.25”") : phrase, sizes, at);
        if (!match) return null;
        found[name as keyof typeof PHRASES] = match;
        at = match.end;
    }
    const own = (name: keyof typeof PHRASES, group = 0) => pick(text, found[name].groups[group]!, position);
    const setup = readRecipe(text, found.castOn.end, found.start.start, sizes, position, SETUPS);
    const after = readRecipe(text, found.end.end, found.yokeLength.start, sizes, position, AFTERS);
    const yokeLength = own("yokeLength", 1);
    const sleeveLength = own("sleeveLength", 1);
    if (!setup || !after || !yokeLength || !sleeveLength) return null;

    const lines: ReadSize["lines"] = [];
    let complete = true;
    const line = (printed: Printed | undefined, count: ReadSize["lines"][number][1]): number => {
        if (printed) lines.push([printed, count]);
        else complete = false;
        return printed?.value ?? NaN;
    };
    const castOn = line(own("castOn"), y => y.castOn);
    // The last number in each recipe is the total it comes to.
    setup.printed.forEach((printed, i, all) => line(printed, i === all.length - 1 ? (_, c) => c.start : y => y.setup[i]!));
    line(own("start"), (_, c) => c.start);
    const repeats = line(own("repeats"), y => y.repeats);
    line(own("end"), (_, c) => c.end);
    after.printed.forEach((printed, i, all) => line(printed, i === all.length - 1 ? (_, c) => c.total : y => y.after[i]!));
    line(own("split", 0), (_, c) => c.half);
    const sleeve = line(own("split", 1), y => y.sleeve);
    const underarm = line(own("split", 2), y => y.underarm);
    const front = line(own("split", 3), y => y.front);
    line(own("split", 4), y => y.sleeve);
    line(own("split", 5), y => y.underarm);
    line(own("body"), (_, c) => c.body);
    line(own("short1"), (_, c) => c.half);
    line(own("short2"), (_, c) => c.otherHalf);
    const shortRepeats = line(own("shortRepeats"), y => y.shortRepeats);
    line(own("pickUp"), (_, c) => c.pickUp);
    line(own("pickUpAgain"), (_, c) => c.pickUp);
    line(own("top"), (_, c) => c.top);
    const plainRounds = line(own("top", 1), y => y.plainRounds);
    line(own("firstDecrease"), (_, c) => c.firstDecrease);
    const decreases = line(own("decreases"), y => y.decreases);
    const cuff = own("decreases", 1);
    line(cuff, (_, c) => c.cuff);
    line(own("neckband"), y => y.castOn);
    if (!complete) return null;

    const values = (printed: Printed[]) => printed.slice(0, -1).map(p => p.value);
    const old: ChartYoke = { castOn, setup: values(setup.printed), repeats, after: values(after.printed), sleeve, front, underarm, shortRepeats, plainRounds, decreases };
    const was = chartYokeCounts(old);
    // Sizes 7 to 9 print a cuff two stitches over what the decreases leave.
    const isRight = ([printed, count]: ReadSize["lines"][number]) => printed.value === count(old, was) || (printed === cuff && printed.value === was.cuff + 2);
    if (!lines.every(isRight) || was.total !== 2 * (front + sleeve) || underarm % 2 || castOn % 2) return null;
    if (worked(SETUP_STEPS[setup.shape](old.setup), castOn) !== was.start - castOn) return null;
    const made = worked(AFTER_STEPS[after.shape](old.after), was.end);
    // Size 6 says 47, but makes 46.
    const missesOne = made === old.after.at(-1)! - 1 && after.shape === "each";
    if (made !== old.after.at(-1) && !missesOne) return null;

    const start = found.castOn.groups[0]!.start;
    return {
        old, shape: { setup: setup.shape, after: after.shape }, sleeve: { length: sleeveLength.value, every: 1.25 }, yokeLength, missesOne, cuff: cuff!.value, lines, start, end: found.neckband.end,
        read: Object.values(found).map(({ start, end }) => ({ start, end })).concat([setup, after].map(({ start, end }) => ({ start, end }))),
    };
}

// A round as the stitches to work before each increase: once to start with, then
// over and over, then once at the end. NaN increases if it doesn't come out even.
interface Steps {
    first?: number[];
    // Stitches knit without an increase before the repeats.
    lead?: number;
    repeat: number[];
    last?: number[];
}
const SETUP_STEPS: Record<Setup, (n: number[]) => Steps> = {
    // A kfb uses the stitch it's worked in.
    none: () => ({ repeat: [] }),
    each: ([a]) => ({ repeat: [a! + 1] }),
    pair: ([a, b]) => ({ repeat: [a! + 1, b! + 1] }),
    group: ([a, n, b]) => ({ repeat: [...Array(n).fill(a! + 1), b! + 1] }),
    groupEnd: ([a, n, b, left, c]) => ({ repeat: [...Array(n).fill(a! + 1), b! + 1], last: left === c! + 1 ? [left] : [NaN] }),
    pairs: ([a, b, n, c]) => ({ repeat: [...Array(n).fill([a! + 1, b! + 1]).flat(), c! + 1] }),
};
const AFTER_STEPS: Record<After, (n: number[]) => Steps> = {
    each: ([c, a]) => ({ lead: c!, repeat: [a!] }),
    pair: ([c, a, b]) => ({ lead: c!, repeat: [a!, b!] }),
    ledPair: ([c, a, b]) => ({ first: [c!], repeat: [a!, b!] }),
};
const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);

// How many stitches a round adds, or NaN if it doesn't use up every stitch.
function worked({ first = [], lead = 0, repeat, last = [] }: Steps, stitches: number): number {
    if (repeat.length === 0) return 0;
    const times = (stitches - lead - sum(first) - sum(last)) / sum(repeat);
    return Number.isInteger(times) && times > 0 ? first.length + times * repeat.length + last.length : NaN;
}

// What a round adds when it's worked as printed.
export const setupAdds = (shape: Setup, numbers: number[], stitches: number) => worked(SETUP_STEPS[shape](numbers), stitches);
export const afterAdds = (shape: After, numbers: number[], stitches: number) => worked(AFTER_STEPS[shape](numbers), stitches);

// A yoke this much deeper than the pattern's, in inches, needs saying.
const TOO_DEEP = 0.25;

export function readChartYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes } = context.resolved!;
    const { patternText: text } = context;
    const found = readSize(text, position, totalSizes);
    if (!found) return null;
    // Every size has to add up, or this isn't what was read.
    const sizes = Array.from({ length: totalSizes }, (_, i) => readSize(text, i + 1, totalSizes));
    if (!sizes.every(size => size !== null)) return null;
    const { old, shape, sleeve, yokeLength, missesOne, cuff, lines, start, end } = found;
    // Any other number has to be one that stays.
    const rest = text.slice(start, end).split("");
    for (const read of sizes.flatMap(size => size.read)) rest.fill(" ", Math.max(0, read.start - start), read.end - start);
    if (/\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    const fresh = rescaleChartYoke(old, shape, sleeve, pattern, knitter);
    if (!fresh) return null;
    const was = chartYokeCounts(old);
    const now = chartYokeCounts(fresh);
    const placements = new Placements();
    for (const [printed, count] of lines) placements.addTimes(printed, printed.value, count(fresh, now));

    const notes: YokeNote[] = [];
    const total = lines.find(([, count]) => count(old, was) === was.total)!;
    if (missesOne && fresh.repeats === old.repeats && fresh.after.every((n, i) => n === old.after[i])) notes.push({ offset: total[0].offset, text: "then m1L once more", needed: true });
    const depth = (CHART.rounds + OTHER_YOKE_ROUNDS) / knitter.rows * 4;
    if (depth > yokeLength.value + TOO_DEEP) notes.push({ offset: yokeLength.offset, text: `the chart makes it about ${depth.toFixed(1)} inches at your gauge`, needed: true });

    const placed = result(placements, [[old.castOn, fresh.castOn], [was.start, now.start], [was.end, now.end], [was.total, now.total], [was.body, now.body], [was.top, now.top], [cuff, now.cuff]], notes);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
