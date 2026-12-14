import type { MatchContext } from "./matchRules.js";
import { findInText, pick, Placements, result, type Gauge, type Printed, type TextRange, type YokeNote, type YokeResult } from "./placements.js";

// Top-down raglans that start with a few short rows to raise the back neck, like
// Real Easy Raglan: every second round adds 8 stitches, then 4 on the body only,
// and the sleeves end in a decrease round written out for each size. The counts
// all follow from a few choices, which are made together so that round and both
// ribs come out even. Lengths are in cm, and gauges to 10 cm.

// How each size's decrease round before the cuff is written:
type Cuff =
    | "each"   // [k a, k2tog]
    | "two"    // [k a, k2tog, k b, k2tog]
    | "three"  // [k a, k2tog, k b, k2tog, k c, k2tog]
    | "halves"; // [k a, k2tog] n times, k b, k2tog, and the same again

export interface ShortRowRaglan {
    sleeve: number;
    front: number;
    // Times the second set of short rows is worked again, which can be none.
    shortRepeats: number;
    // Rounds that increase the sleeves and body, then the body only.
    raglan: number;
    bodyOnly: number;
    underarm: number;
    // Sleeve decrease rounds after the first, and how many rounds apart.
    decreases: number;
    every: number;
    // The numbers in the decrease round before the cuff, one of each.
    cuff: number[];
}

export interface RaglanShape {
    cuff: Cuff;
    // Sizes with an odd sleeve lose one more stitch.
    extra: 0 | 1;
}

// What a cuff's round uses up and makes, or null if it doesn't come out even.
export function cuffMade(shape: Cuff, numbers: number[], stitches: number): number | null {
    const [a, b, c] = numbers as [number, number, number];
    const steps = shape === "halves" ? [...Array(b).fill(a), c, ...Array(b).fill(a), c] : numbers;
    const uses = steps.reduce((sum: number, n: number) => sum + n + 2, 0);
    const times = stitches / uses;
    if (!Number.isInteger(times) || times < 1 || (shape === "halves" && times !== 1)) return null;
    return stitches - times * steps.length;
}

export function raglanCounts(r: ShortRowRaglan, { cuff, extra }: RaglanShape) {
    // The first set of short rows, the second, and its repeats: each raises the
    // back by two rows, and adds 8 stitches.
    const sets = r.shortRepeats + 2;
    const sleeve = r.sleeve + 2 * (sets + r.raglan);
    const front = r.front + 2 * (sets + r.raglan);
    const widest = front + 2 * r.bodyOnly;
    const castOn = 2 * (r.sleeve + r.front);
    const top = sleeve + r.underarm - extra;
    const wrist = top - 2 * (r.decreases + 1);
    const afterCuff = cuffMade(cuff, r.cuff, wrist);
    return {
        castOn, backStart: Math.floor(r.front / 2), backEnd: Math.ceil(r.front / 2), afterShortRows: castOn + 8 * sets,
        sleeve, front, raglanTotal: 2 * (sleeve + front), widest, total: 2 * (sleeve + widest), body: 2 * (widest + r.underarm),
        half: r.underarm / 2, pickedUp: r.underarm + 4, top, wrist, afterCuff, cuffDecreases: wrist - (afterCuff ?? NaN),
        // At the center back, with the setup round.
        yokeRows: 1 + 2 * (sets + r.raglan + r.bodyOnly), shortRowRise: 2 * sets,
        // Each turn is 4 stitches past the last, and the front grows by 2.
        gap: r.front + 2 * sets - 2 * (5 + 4 * (sets - 1)),
    };
}

interface CuffRound {
    numbers: number[];
    wrist: number;
    made: number;
}

// Every way of writing the round over this many stitches, with the decreases
// spread evenly.
function cuffRounds(shape: Cuff, wrist: number): number[][] {
    const rounds: number[][] = [];
    if (shape === "halves") {
        if (wrist % 2) return [];
        for (let n = 2; n < 12; n++) for (let a = 2; a < 30; a++) {
            const b = wrist / 2 - n * (a + 2) - 2;
            if (b >= 2 && Math.abs(a - b) <= 1) rounds.push([a, n, b]);
        }
        return rounds;
    }
    const each = { each: 1, two: 2, three: 3 }[shape];
    for (let uses = 4 * each; uses <= wrist / 2; uses++) {
        if (wrist % uses) continue;
        const knit = uses - 2 * each;
        rounds.push(Array.from({ length: each }, (_, i) => Math.floor((knit + each - 1 - i) / each)));
    }
    return rounds;
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_10_CM = 200;
// The short rows stay this far apart at the front, as in the biggest size.
const LEAST_GAP = 2;
// Further off than this, in cm around, and it isn't the same sweater.
const MOST_OFF = { neck: 5, body: 3, sleeve: 2 };

export function rescaleShortRowRaglan(old: ShortRowRaglan, shape: RaglanShape, pattern: Gauge, knitter: Gauge): ShortRowRaglan | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_10_CM && gauge.rows <= MOST_PER_10_CM)) return null;
    const stitches = knitter.sts / pattern.sts;
    const was = raglanCounts(old, shape);
    const wide = (count: number, printed: number) => (count - printed * stitches) / knitter.sts * 10;
    const deep = (rows: number, printed: number) => rows / knitter.rows * 10 - printed / pattern.rows * 10;
    // Whole numbers around the exact one, which is rarely whole.
    const near = (exact: number, below: number, above: number, least = 1) =>
        Array.from({ length: below + above + 1 }, (_, i) => Math.floor(exact) - below + i).filter(n => n >= least);

    const cuffs = new Map<number, (CuffRound & { error: number }) | null>();
    const bestCuff = (wrist: number) => {
        let best = cuffs.get(wrist);
        if (best !== undefined) return best;
        best = null;
        for (const numbers of cuffRounds(shape.cuff, wrist)) {
            const made = cuffMade(shape.cuff, numbers, wrist)!;
            // Even, for the k1, p1 rib.
            if (made % 2) continue;
            const error = wide(made, was.afterCuff!) ** 2;
            if (!best || error < best.error - 1e-9) best = { numbers, wrist, made, error };
        }
        cuffs.set(wrist, best);
        return best;
    };
    const ends = new Map<number, { decreases: number; cuff: number[]; error: number } | null>();
    const bestEnd = (top: number) => {
        let best = ends.get(top);
        if (best !== undefined) return best;
        best = null;
        for (let decreases = 1; top - 2 * (decreases + 1) >= 12; decreases++) {
            const wrist = top - 2 * (decreases + 1);
            const cuff = bestCuff(wrist);
            if (!cuff) continue;
            const error = wide(wrist, was.wrist) ** 2 + cuff.error;
            if (!best || error < best.error - 1e-9) best = { decreases, cuff: cuff.numbers, error };
        }
        ends.set(top, best);
        return best;
    };

    let best: ShortRowRaglan | null = null;
    let bestError = Infinity;
    for (const shortRepeats of near((old.shortRepeats + 2) * knitter.rows / pattern.rows - 2, 1, 2, 0)) {
        const sets = shortRepeats + 2;
        const riseError = (0.7 * deep(2 * sets, was.shortRowRise)) ** 2;
        for (const sleeve of near(old.sleeve * stitches, 3, 4)) for (const front of near(old.front * stitches, 5, 6)) {
            const start = { ...old, sleeve, front, shortRepeats };
            if (raglanCounts(start, shape).gap / knitter.sts * 10 < LEAST_GAP - 1e-9) continue;
            // The neck's ribbing stretches, so it counts for less.
            const neckError = riseError + (0.5 * wide(2 * (sleeve + front), was.castOn)) ** 2 + wide(sleeve, old.sleeve) ** 2 + (0.5 * wide(front, old.front)) ** 2;
            if (neckError >= bestError) continue;
            for (const raglan of near((was.sleeve * stitches - sleeve - 2 * sets) / 2, 4, 5)) for (const half of near(old.underarm * stitches / 2, 2, 3, 2)) {
                const underarm = 2 * half;
                const c = raglanCounts({ ...start, raglan, underarm }, shape);
                const end = bestEnd(c.top);
                if (!end) continue;
                const sleeveError = neckError + wide(c.sleeve, was.sleeve) ** 2 + (1.5 * wide(c.top, was.top)) ** 2 + wide(underarm, old.underarm) ** 2 + 0.5 * end.error;
                // The rest can only add to it.
                if (sleeveError >= bestError) continue;
                for (let bodyOnly = 1; bodyOnly < 20; bodyOnly++) {
                    const next = { ...start, raglan, underarm, bodyOnly };
                    const { body, widest, yokeRows } = raglanCounts(next, shape);
                    // A yoke that's too shallow is knit plain to its length.
                    const depth = deep(yokeRows, was.yokeRows);
                    const error = sleeveError + wide(body, was.body) ** 2 + (0.5 * wide(widest, was.widest)) ** 2 + ((depth > 0 ? 1 : 0.25) * depth) ** 2;
                    if (error < bestError - 1e-9) {
                        best = { ...next, decreases: end.decreases, cuff: end.cuff };
                        bestError = error;
                    }
                }
            }
        }
    }
    if (!best) return null;
    const { castOn, body, top } = raglanCounts(best, shape);
    const isOff = (count: number, printed: number, most: number) => Math.abs(wide(count, printed)) > most + 1e-9;
    if (isOff(castOn, was.castOn, MOST_OFF.neck) || isOff(body, was.body, MOST_OFF.body) || isOff(top, was.top, MOST_OFF.sleeve)) return null;
    // The decreases take about as much of the sleeve. 4 to 20 all end in "th".
    const every = Math.round(old.every * (old.decreases + 1) / (best.decreases + 1) * knitter.rows / pattern.rows);
    return { ...best, every: Math.min(20, Math.max(4, every)) };
}

// The pattern's wording, in the order it comes.
const PHRASES = {
    castOn: "cast on # sts and join to work in the round",
    collar: "until ribbing measures @cm from cast on edge",
    setup: "Setup Round: k# for half of back, place marker, k# for left sleeve, pm, k# for front, pm, k# for right sleeve, pm, k# for half of back, ending at CB marker.",
    shortRows: "R1 (left RS): [Knit to 2 sts before marker, kfb, k1, sm, kfb] twice, k3, turn. (4 sts increased) R2 (left WS): Work 1 DS, purl to CB marker, do not turn. "
        + "R3 (right WS): [Purl to 2 sts before marker, pfb, p1, sm, pfb] twice, p3, turn. (4 sts increased) R4 (right RS): Work 1 DS, knit to CB marker, do not turn. "
        + "R5 (left RS): [Knit to 2 sts before marker, kfb, k1, sm, kfb] twice, k to ds from previous row, knit the ds like a k2tog, k3, turn. (4 sts increased) R6 (left WS): Work same as R2. "
        + "R7 (right WS): [Purl to 2 sts before marker, pfb, p1, sm, pfb] twice, p to ds from previous row, purl the ds like a p2tog, p3, turn. (4 sts increased) R8 (right RS): Work same as R4. "
        + "Repeat rows R5 to R8 # more times. You will now resume working in the round. # total stitches",
    raglan: "R1: [Knit to 2 sts before marker, kfb, k1, sm, kfb] four times, knit to CB marker. (8 sts increased) R2: Knit to end of round, slipping raglan markers. "
        + "Repeat these two rounds until you have # stitches. [# for each sleeve, # for both front and back]",
    bodyOnly: "R1: [Knit to 2 sts before marker, kfb, k1, sm, knit to marker, sm, kfb] twice, knit to CB marker. (4 sts increased) R2: Knit to end of round, slipping raglan markers. "
        + "Work these two rounds a total of # times, or until you have # stitches. [# for each sleeve, # for both front and back]",
    yokeLength: "until the yoke measures # cm, measured from cast on at center back",
    split: "slip next # sleeve stitches onto scrap yarn, using backwards loop method cast on @ sts onto right needle, rm] twice, knit to end. # body stitches",
    bodyLength: "until the body measures # cm from armhole",
    held: "transfer # held sleeve stitches to needle",
    corner: "pick up and knit 2 sts in the gap between",
    firstHalf: "then pick up and knit @ stitches along the underarm cast on",
    secondHalf: "pick up the remaining @ stitches along the underarm cast on, plus an additional 2 stitches in the gap",
    pickedUp: "(@* stitches picked up) *2 stitches picked up in the first corner, @ stitches cast on to match the body, and 2 stitches from the 2nd corner. You have increased @ stitches in total. "
        + "The 4 total stitches picked up for the corners will be decreased in the following rounds.",
    corners: "R1: k@, ssk, k to @sts before marker, k2tog, k to end. R2: k to end. Repeat R1 once more (4 sts decreased)",
    extra: "k1, k2tog, k to end. (1 st decreased) All sizes: knit one more round. # sleeve stitches",
    decreases: "Decrease: k1, k2tog, k to last 3 sts, ssk, k1. (2 sts decreased) Knit @ more plain rounds. Continue working Decrease round every @th round # more times, until # sts remain.",
    sleeveLength: "until sleeve measures # cm from underarm",
    cuff: "# sleeve stitches. Change to smaller needles. Next: [k1, p1] repeat to end.",
};
const CUFFS: Array<[Cuff, string]> = [
    ["each", "[k@, k2tog] to end. (@ sts decreased)"],
    ["two", "[k@, k2tog, k@, k2tog] to end. (@ sts decreased)"],
    ["three", "[k@, k2tog, k@, k2tog, k@, k2tog] to end. (@ sts decreased)"],
    ["halves", "[k@, k2tog] @ times, k@, k2tog, [k@, k2tog] @ times, k@, k2tog. (@ sts decreased)"],
];

// Numbers that are the same at any gauge, or only say where you are.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`\bV\d+(?:\.\d+)*\s*\|`, String.raw`©\s*Maker\s+Maker\s+\d{4}`, String.raw`\b\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\s*[cm]m\b`,
    String.raw`\bR1:(?=\s+\[k1,\s+p1\])`, String.raw`\[k1,\s+p1\]`, String.raw`\b1\s+marker\s+to\s+indicate\b`, String.raw`\b4\s+markers\s+for\b`,
].join("|"), "gi");

interface ReadRaglan {
    old: ShortRowRaglan;
    shape: RaglanShape;
    collar: number;
    yokeLength: Printed;
    lines: Array<[Printed, (r: ShortRowRaglan, c: ReturnType<typeof raglanCounts>) => number]>;
    read: TextRange[];
    start: number;
    end: number;
}

// "Sizes: XS (S, SM, M, L, XL, XXL)", for the rounds that go by name.
function sizeNames(text: string, sizes: number): string[] | null {
    const match = /\bSizes:\s*([A-Z\d]+\s*\([A-Z\d,\s]+\))/.exec(text);
    const names = match?.[1]!.match(/[A-Z\d]+/g);
    return names?.length === sizes ? names : null;
}

function readSize(text: string, position: number, sizes: number): ReadRaglan | null {
    const name = sizeNames(text, sizes)?.[position - 1];
    if (!name) return null;
    const found = {} as Record<keyof typeof PHRASES, NonNullable<ReturnType<typeof findInText>>>;
    let at = 0;
    for (const [key, phrase] of Object.entries(PHRASES)) {
        const match = findInText(text, phrase, sizes, at);
        if (!match) return null;
        found[key as keyof typeof PHRASES] = match;
        at = match.end;
    }
    const lines: ReadRaglan["lines"] = [];
    let complete = true;
    const line = (printed: Printed | undefined, count: ReadRaglan["lines"][number][1]): number => {
        if (printed) lines.push([printed, count]);
        else complete = false;
        return printed?.value ?? NaN;
    };
    const own = (key: keyof typeof PHRASES, group = 0) => pick(text, found[key].groups[group]!, position);

    // "Sizes SM, M and XXL: k1, k2tog, k to end."
    const named = /\bSizes?\s+([A-Z\d]+(?:(?:,\s*|\s+and\s+)[A-Z\d]+)*):\s*$/.exec(text.slice(found.corners.end, found.extra.start));
    if (!named) return null;
    const extra = named[1]!.split(/,\s*|\s+and\s+/).includes(name) ? 1 : 0;
    const cuffs = [...text.slice(found.sleeveLength.end, found.cuff.start).matchAll(/\bSize\s+([A-Z\d]+):\s*/g)].map(m => ({ name: m[1], start: found.sleeveLength.end + m.index, from: found.sleeveLength.end + m.index + m[0].length }));
    const i = cuffs.findIndex(cuff => cuff.name === name);
    if (i < 0) return null;
    const recipe = text.slice(cuffs[i]!.from, cuffs[i + 1]?.start ?? found.cuff.end);
    const round = CUFFS.map(([shape, phrase]) => ({ shape, match: findInText(recipe, phrase, sizes) })).find(({ match }) => match?.start === 0);
    if (!round) return null;
    const numbers = round.match!.groups.map(group => pick(recipe, group, position)!).map(p => ({ ...p, offset: p.offset + cuffs[i]!.from }));

    line(own("castOn"), (_, c) => c.castOn);
    line(own("setup", 0), (_, c) => c.backStart);
    const sleeve = line(own("setup", 1), r => r.sleeve);
    const front = line(own("setup", 2), r => r.front);
    line(own("setup", 3), r => r.sleeve);
    line(own("setup", 4), (_, c) => c.backEnd);
    const shortRepeats = line(own("shortRows", 0), r => r.shortRepeats);
    const afterShortRows = line(own("shortRows", 1), (_, c) => c.afterShortRows);
    const raglanTotal = line(own("raglan", 0), (_, c) => c.raglanTotal);
    line(own("raglan", 1), (_, c) => c.sleeve);
    line(own("raglan", 2), (_, c) => c.front);
    const bodyOnly = line(own("bodyOnly", 0), r => r.bodyOnly);
    line(own("bodyOnly", 1), (_, c) => c.total);
    line(own("bodyOnly", 2), (_, c) => c.sleeve);
    line(own("bodyOnly", 3), (_, c) => c.widest);
    line(own("split", 0), (_, c) => c.sleeve);
    const underarm = line(own("split", 1), r => r.underarm);
    line(own("split", 2), (_, c) => c.body);
    line(own("held"), (_, c) => c.sleeve);
    line(own("firstHalf"), (_, c) => c.half);
    line(own("secondHalf"), (_, c) => c.half);
    line(own("pickedUp", 0), (_, c) => c.pickedUp);
    line(own("pickedUp", 1), r => r.underarm);
    line(own("pickedUp", 2), (_, c) => c.pickedUp);
    // The last stitch from under the arm is worked with the corner's first.
    line(own("corners", 0), (_, c) => c.half - 1);
    line(own("corners", 1), (_, c) => c.half + 1);
    line(own("extra"), (_, c) => c.top);
    line(own("decreases", 0), r => r.every - 1);
    const every = line(own("decreases", 1), r => r.every);
    const decreases = line(own("decreases", 2), r => r.decreases);
    line(own("decreases", 3), (_, c) => c.wrist);
    const cuffNumbers = numbers.slice(0, round.shape === "halves" ? 3 : -1).map(p => p.value);
    numbers.forEach((printed, n, all) => line(printed, n === all.length - 1 ? (_, c) => c.cuffDecreases : r => r.cuff[n % r.cuff.length]!));
    line(own("cuff"), (_, c) => c.afterCuff!);
    const yokeLength = own("yokeLength");
    const collar = own("collar");
    if (!complete || !yokeLength || !collar) return null;

    const shape: RaglanShape = { cuff: round.shape, extra };
    const old: ShortRowRaglan = { sleeve, front, shortRepeats, raglan: (raglanTotal - afterShortRows) / 8, bodyOnly, underarm, decreases, every, cuff: cuffNumbers };
    const was = raglanCounts(old, shape);
    if (!Number.isInteger(old.raglan) || was.afterCuff === null || !lines.every(([printed, count]) => printed.value === count(old, was))) return null;
    return {
        old, shape, collar: collar.value, yokeLength, lines, start: found.castOn.groups[0]!.start, end: found.cuff.end,
        read: [...Object.values(found), { start: cuffs[i]!.start, end: cuffs[i]!.from + round.match!.end }].map(({ start, end }) => ({ start, end })),
    };
}

// A yoke this much deeper than it's meant to measure, in cm, needs saying.
const TOO_DEEP = 1.5;

export function readShortRowRaglan(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes } = context.resolved!;
    const { patternText: text } = context;
    // Every size has to add up, or this isn't what was read.
    const sizes: ReadRaglan[] = [];
    for (let size = 1; size <= totalSizes; size++) {
        const read = readSize(text, size, totalSizes);
        if (!read) return null;
        sizes.push(read);
    }
    const own = sizes[position - 1];
    if (!own) return null;
    const { old, shape, collar, yokeLength, lines, start, end } = own;
    // Any other number has to be one that stays.
    const rest = text.slice(start, end).split("");
    for (const read of sizes.flatMap(size => size.read)) rest.fill(" ", Math.max(0, read.start - start), read.end - start);
    if (/\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    const fresh = rescaleShortRowRaglan(old, shape, pattern, knitter);
    if (!fresh) return null;
    const was = raglanCounts(old, shape);
    const now = raglanCounts(fresh, shape);
    const placements = new Placements();
    for (const [printed, count] of lines) placements.addTimes(printed, printed.value, count(fresh, now));

    const notes: YokeNote[] = [];
    const depth = collar + now.yokeRows / knitter.rows * 10;
    if (depth > yokeLength.value + TOO_DEEP) notes.push({ offset: yokeLength.offset, text: `the increases make it about ${depth.toFixed(1)} cm at your gauge`, needed: true });

    const placed = result(placements, [
        [was.castOn, now.castOn], [was.afterShortRows, now.afterShortRows], [was.raglanTotal, now.raglanTotal], [was.total, now.total],
        [was.body, now.body], [was.sleeve, now.sleeve], [was.top, now.top], [was.wrist, now.wrist], [was.afterCuff!, now.afterCuff!],
    ], notes);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
