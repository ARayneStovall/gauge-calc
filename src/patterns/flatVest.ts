import type { MatchContext } from "../rules/matchRules.js";
import { findInText, pick, Placements, result, sizeNames, type Gauge, type Printed, type TextRange, type YokeResult } from "./placements.js";
import { COPYRIGHT_LINE } from "./footer.js";

// Vests knit flat from the shoulders: the back is cast on and
// worked down to the armholes, the fronts are picked up from its cast-on edge and
// shaped at the neck, then joined with a cast-on at the centre front, and the
// body is joined in the round with a cast-on under each arm. The neckband and
// armbands are picked up last. Lengths are in cm, so they stay; gauges are to
// 10 cm.

export interface FlatVest {
    shoulder: number;
    // Times each front neck increases, and the cast-on between the fronts.
    neck: number;
    centre: number;
    // Times the armholes increase on every second row, then on every row: none
    // for the sizes with no such rows.
    armhole: number;
    deep: number;
    underarm: number;
    // Picked up along the front neck's straight edges and its shaping, and the
    // armhole's shaping and straight edges.
    neckStraight: number;
    neckShaping: number;
    armShaping: number;
    armStraight: number;
}

export function vestCounts(v: FlatVest) {
    const backNeck = v.centre + 2 * v.neck;
    const castOn = 2 * v.shoulder + backNeck;
    const after = castOn + 2 * v.armhole + 4 * v.deep;
    const body = 2 * (after + v.underarm);
    const neckband = backNeck + 2 * v.neckStraight + 2 * v.neckShaping + v.centre;
    const armband = v.underarm + 2 * v.armShaping + 2 * v.armStraight;
    return {
        backNeck, castOn, after, front: v.shoulder + v.neck, body, half: v.underarm / 2,
        // The split hem: an ssk, then ribbing over the rest of the front half,
        // which starts and ends with a purl.
        hemSetup: body / 2 - 2, hemHalf: body / 2 - 1,
        // "approximately 90-92 sts"
        neckband, neckbandLow: neckband - 2, armband, armbandLow: armband - 2,
    };
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_10_CM = 200;

export function rescaleFlatVest(old: FlatVest, pattern: Gauge, knitter: Gauge): FlatVest | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_10_CM && gauge.rows <= MOST_PER_10_CM)) return null;
    // Each count is worked out with one division, so one that's exactly half way
    // always rounds up.
    const wider = (count: number, less = 0) => (count * knitter.sts - less * pattern.sts) / pattern.sts;
    const deeper = (rows: number) => rows * knitter.rows / pattern.rows;
    const was = vestCounts(old);
    // The neck keeps its depth, and the back neck its width: the cast-on between
    // the fronts makes up the difference.
    const neck = Math.max(1, Math.round(deeper(old.neck)));
    const centre = Math.max(2, 2 * Math.round(wider(was.backNeck, 2 * neck) / 2));
    const backNeck = centre + 2 * neck;
    // The shoulders take the rest of the back's width.
    const shoulder = Math.max(1, Math.round(wider(was.castOn, backNeck) / 2));
    let armhole: number;
    let deep = 0;
    if (!old.deep) armhole = Math.max(1, Math.round(wider(old.armhole)));
    else {
        // As wide and as deep as the pattern's, where both kinds of row are
        // worked at least once.
        const wide = Math.round(wider(old.armhole + 2 * old.deep));
        const high = Math.round(deeper(old.armhole + old.deep));
        deep = wide - high;
        armhole = 2 * high - wide;
        if (deep < 1 || armhole < 1) {
            deep = Math.max(1, Math.min(deep, Math.floor((wide - 1) / 2)));
            armhole = Math.max(1, wide - 2 * deep);
        }
    }
    const after = 2 * shoulder + backNeck + 2 * armhole + 4 * deep;
    // The even underarm that keeps both the bust and the underarm closest to the
    // pattern's; the smaller of two as close. In stitches at the pattern's gauge.
    let underarm = 2;
    let bestError = Infinity;
    for (let u = 2; u <= 2 * Math.ceil(wider(old.underarm)) + 2 * old.underarm + 2; u += 2) {
        const error = Math.abs(2 * (after + u) * pattern.sts - was.body * knitter.sts) + Math.abs(u * pattern.sts - old.underarm * knitter.sts);
        if (error < bestError) [underarm, bestError] = [u, error];
    }
    // Picked up across the edge's new length, at the new stitch gauge.
    const along = (printed: number, rows: number, printedRows: number) =>
        Math.max(1, Math.round(printed * rows * pattern.rows * knitter.sts / (printedRows * knitter.rows * pattern.sts)));
    return {
        shoulder, neck, centre, armhole, deep, underarm,
        neckStraight: Math.max(1, Math.round(wider(old.neckStraight))),
        neckShaping: along(old.neckShaping, neck, old.neck),
        armShaping: along(old.armShaping, armhole + deep, old.armhole + old.deep),
        armStraight: Math.max(1, Math.round(wider(old.armStraight))),
    };
}

// The armholes, worded the same on the back and the front. The sizes named
// before R3 are the ones that work it.
const ARMHOLE = "We will now increase 1 stitch at each edge to shape the armholes as follows: R1 (RS): K1, m1l, k to last stitch, m1r, k1. (2 stitches increased) R2 (WS): Purl to end. "
    + "Work R1 and R2 # more times.";
const DEEP = "only: R3 (RS): K1, m1l, k to last stitch, m1r, k1. (2 stitches increased) R4 (WS): P1, m1rp, p to last stitch, m1lp, p1. (2 stitches increased) "
    + "Work R3 and R4 # more times. #";
const RIB = "R1: [k1, p1] repeat to end. Repeat this row until ribbing measures #cm";

// The pattern's wording, in the order it comes.
const PHRASES = {
    castOn: "Back Using 4.50mm needles, cast on # sts using",
    backLength: "Work flat in Stocking Stitch until work measures # cm from cast on edge.",
    backArmhole: ARMHOLE,
    backDeep: `${DEEP} Back stitches after shaping.`,
    leftFront: "Left Front (as worn) Using 4.50mm needles, with right side of fabric facing you and starting # sts away from the left-most edge, pick up and knit # sts along the cast on edge of the Back. "
        + "Work flat in Stocking Stitch until work measures #cm from shoulder edge. We will now shape the Left Front Neck. R1 (RS): K1, m1l, k to end. (1 stitch increased) R2 (WS): Purl to end. "
        + "Work R1 and R2 # more times. # stitches for Left Front.",
    rightFront: "Right Front (as worn) Using your 4.50mm needles and with right side of fabric facing you, pick up and knit # sts along the cast on edge of the Back, starting from the right-most stitch. "
        + "Work flat in Stocking Stitch until work measures #cm from shoulder edge. We will now shape the Right Front Neck R1 (RS): Knit to last st, m1r, k1. (1 stitch increased) R2 (WS): Purl to end. "
        + "Work R1 and R2 # more times. # stitches for Right Front.",
    join: "cast on # stitches, now knit across all held Left Front stitches. Next (WS): Purl to end. # total Front stitches. Work flat in Stocking Stitch until work measures #cm from shoulder edge.",
    frontArmhole: ARMHOLE,
    frontDeep: `${DEEP} Front stitches after shaping.`,
    body: "Next (RS): [Knit across the Front stitches, then using backward loop cast on, cast on # sts for the left underarm, knit across all Back stitches, cast on # sts for the right underarm, "
        + "place a stitch marker for new beginning of round, then cast on # more sts. Join sts for working in the round and knit to the end. (2 rounds worked) # total body stitches. "
        + "Work in the round in Stocking Stitch until work measures #cm from underarm cast on",
    hem: "Hem - Standard Hem Change to smaller needles. R1: [k1, p1] repeat to end.",
    splitHem: "Setup (RS): ssk, [p1, k1] across next # sts, turn. (1 stitch decreased) # stitches for the front half of the Split Hem. "
        + "You will now work these active stitches flat, leaving the rest on hold on your other needle for later. R1 (WS): [p1, k1] repeat to last stitch, p1. R2 (RS): [k1, p1] repeat to last stitch, k1.",
    rates: "at a rate of 1:1 for horizontal edges along the Back Neck, as well as those cast on at the Front Neck. And at a rate of 3:4 for the vertical edges of the straight side and shaping sections of the Front Neck. "
        + "This means you will aim to pick up 3sts, then skip the 4th along those sections.",
    neckband: "aim to pick up and knit the following: # sts along Back Neck Cast on, # sts along straight edge of Left Front Neck, # sts along Left Neck Shaping, # sts along Centre Front Cast On, "
        + "# sts along Right Neck Shaping, # sts along straight edge of Right Front Neck. Place a marker and join for working in the round. You should have approximately",
    neckRib: RIB,
    armRates: "using the same ratio of 1:1 for horizontal edges, and 3:4 for vertical edges.",
    armband: "aim to pick up and knit the following: # sts along the Underarm Cast on, # sts along the Armhole Shaping, # sts along straight edge of Armhole to the shoulder",
    armbandEnd: "# sts along straight edge of Armhole, # sts along the Armhole Shaping, Place a marker and join for working in the round. You should have approximately",
    armRib: RIB,
};

// Numbers that are the same at any gauge, or only say where you are.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`\bV\d+(?:\.\d+)*\s*\|`, COPYRIGHT_LINE, String.raw`\b\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\s*[cm]m\b`,
].join("|"), "gi");

// "Sizes XL, 2XL, 3XL, 4XL and 5XL only:", up to the "only".
const ONLY = /^\s*Sizes\s+([A-Z\d]+(?:(?:,\s*|\s+and\s+)[A-Z\d]+)*)\s*$/;

interface Range {
    low: Printed;
    high: Printed;
}

// "90-92 (90-92, 98-100, ...) sts total", which starts at `from`: each size's
// range, and where the list ends.
function readRanges(text: string, from: number, sizes: number): { ranges: Range[]; end: number } | null {
    const regex = new RegExp(String.raw`\s*((?:[\s,()]*\d+-\d+){${sizes}}\)?)\s+sts\s+total\.`, "dy");
    regex.lastIndex = from;
    const match = regex.exec(text);
    if (!match) return null;
    const start = match.indices![1]![0];
    const ranges = [...match[1]!.matchAll(/(\d+)-(\d+)/g)].map(m => ({
        low: { value: Number(m[1]), offset: start + m.index },
        high: { value: Number(m[2]), offset: start + m.index + m[1]!.length + 1 },
    }));
    return { ranges, end: from + match[0].length };
}

type Line = [Printed, (v: FlatVest, c: ReturnType<typeof vestCounts>) => number];

interface ReadVest {
    old: FlatVest;
    lines: Line[];
}

type Found = Record<keyof typeof PHRASES, NonNullable<ReturnType<typeof findInText>>>;

function readSize(text: string, found: Found, ranges: { neckband: Range[]; armband: Range[] }, deepSizes: string[], names: string[], position: number): ReadVest | null {
    const lines: Line[] = [];
    let complete = true;
    const line = (printed: Printed | undefined, count: Line[1]): number => {
        if (printed) lines.push([printed, count]);
        else complete = false;
        return printed?.value ?? NaN;
    };
    const own = (key: keyof typeof PHRASES, group = 0) => pick(text, found[key].groups[group]!, position);
    const isDeep = deepSizes.includes(names[position - 1]!);
    // Both armholes have to agree on whether this size works R3 and R4.
    for (const key of ["backDeep", "frontDeep"] as const) if (isDeep !== Boolean(own(key, 0))) return null;

    line(own("castOn"), (_, c) => c.castOn);
    const armhole = line(own("backArmhole"), v => v.armhole - 1) + 1;
    const deep = isDeep ? line(own("backDeep", 0), v => v.deep - 1) + 1 : 0;
    line(own("backDeep", 1), (_, c) => c.after);
    const shoulder = line(own("leftFront", 0), v => v.shoulder);
    line(own("leftFront", 1), v => v.shoulder);
    const neck = line(own("leftFront", 3), v => v.neck - 1) + 1;
    line(own("leftFront", 4), (_, c) => c.front);
    line(own("rightFront", 0), v => v.shoulder);
    line(own("rightFront", 2), v => v.neck - 1);
    line(own("rightFront", 3), (_, c) => c.front);
    const centre = line(own("join", 0), v => v.centre);
    line(own("join", 1), (_, c) => c.castOn);
    line(own("frontArmhole"), v => v.armhole - 1);
    if (isDeep) line(own("frontDeep", 0), v => v.deep - 1);
    line(own("frontDeep", 1), (_, c) => c.after);
    const underarm = line(own("body", 0), v => v.underarm);
    line(own("body", 1), (_, c) => c.half);
    line(own("body", 2), (_, c) => c.half);
    line(own("body", 3), (_, c) => c.body);
    line(own("splitHem", 0), (_, c) => c.hemSetup);
    line(own("splitHem", 1), (_, c) => c.hemHalf);
    line(own("neckband", 0), (_, c) => c.backNeck);
    const neckStraight = line(own("neckband", 1), v => v.neckStraight);
    const neckShaping = line(own("neckband", 2), v => v.neckShaping);
    line(own("neckband", 3), v => v.centre);
    line(own("neckband", 4), v => v.neckShaping);
    line(own("neckband", 5), v => v.neckStraight);
    line(ranges.neckband[position - 1]?.low, (_, c) => c.neckbandLow);
    line(ranges.neckband[position - 1]?.high, (_, c) => c.neckband);
    line(own("armband", 0), v => v.underarm);
    const armShaping = line(own("armband", 1), v => v.armShaping);
    const armStraight = line(own("armband", 2), v => v.armStraight);
    line(own("armbandEnd", 0), v => v.armStraight);
    line(own("armbandEnd", 1), v => v.armShaping);
    line(ranges.armband[position - 1]?.low, (_, c) => c.armbandLow);
    line(ranges.armband[position - 1]?.high, (_, c) => c.armband);
    if (!complete) return null;

    const old: FlatVest = { shoulder, neck, centre, armhole, deep, underarm, neckStraight, neckShaping, armShaping, armStraight };
    const was = vestCounts(old);
    // The split hem needs a body that halves into an odd number.
    if (underarm % 2 || was.body % 4 || !lines.every(([printed, count]) => printed.value === count(old, was))) return null;
    return { old, lines };
}

// Why this stays its own reader: this is a flat vest joined in the round with a cast-on under each arm, not a top-down yoke.
// With this reader off, the dataset runs for its pattern lose stamps (260 fewer across 12 runs,
// compared at four gauges).
export function readFlatVest(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes: sizes } = context.resolved!;
    const { patternText: text } = context;
    const names = sizeNames(text, sizes);
    if (!names) return null;
    const found = {} as Found;
    const read: TextRange[] = [];
    let at = 0;
    for (const [key, phrase] of Object.entries(PHRASES)) {
        const match = findInText(text, phrase, sizes, at);
        if (!match) return null;
        found[key as keyof typeof PHRASES] = match;
        read.push(match);
        at = match.end;
    }
    const deepSizes: string[][] = [];
    for (const [armhole, deep] of [["backArmhole", "backDeep"], ["frontArmhole", "frontDeep"]] as const) {
        const only = ONLY.exec(text.slice(found[armhole].end, found[deep].start));
        if (!only) return null;
        deepSizes.push(only[1]!.split(/,\s*|\s+and\s+/));
        read.push({ start: found[armhole].end, end: found[deep].start });
    }
    const neckband = readRanges(text, found.neckband.end, sizes);
    const armband = readRanges(text, found.armbandEnd.end, sizes);
    if (!neckband || !armband || deepSizes[0]!.join() !== deepSizes[1]!.join()) return null;
    read.push({ start: found.neckband.end, end: neckband.end }, { start: found.armbandEnd.end, end: armband.end });

    // Every size has to add up, or this isn't what was read.
    const all: ReadVest[] = [];
    for (let size = 1; size <= sizes; size++) {
        const vest = readSize(text, found, { neckband: neckband.ranges, armband: armband.ranges }, deepSizes[0]!, names, size);
        if (!vest) return null;
        all.push(vest);
    }
    const own = all[position - 1];
    if (!own) return null;
    // Any other number has to be one that stays.
    const start = found.castOn.start;
    const end = found.armRib.end;
    const rest = text.slice(start, end).split("");
    for (const range of read) rest.fill(" ", Math.max(0, range.start - start), range.end - start);
    if (/\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    const fresh = rescaleFlatVest(own.old, pattern, knitter);
    if (!fresh) return null;
    const was = vestCounts(own.old);
    const now = vestCounts(fresh);
    const placements = new Placements();
    for (const [printed, count] of own.lines) placements.addTimes(printed, printed.value, count(fresh, now));
    const placed = result(placements, [
        [was.castOn, now.castOn], [was.after, now.after], [was.front, now.front], [was.body, now.body], [was.hemHalf, now.hemHalf],
    ]);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
