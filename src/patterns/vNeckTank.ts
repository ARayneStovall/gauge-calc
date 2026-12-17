import type { MatchContext } from "../rules/matchRules.js";
import { findInText, pick, Placements, result, sizeNames, type Gauge, type Printed, type TextRange, type YokeResult } from "./placements.js";

// Tanks knit from the bottom up in two halves, like Tip Top Tank: each half is a
// split hem with one stitch increased, and above the armholes each half is
// worked as two quarters. Each quarter decreases at the armhole and the V neck
// together, then at the neck only, leaving a strap. The seamed version casts on
// a selvedge stitch more at each side and takes them off again before the
// armholes. Lengths are in cm, so they stay; gauges are to 10 cm.

export interface VNeckTank {
    // Stitches in a quarter: half the front or the back.
    quarter: number;
    // Rows that decrease at both the armhole and the neck, counting the setup.
    armhole: number;
    // Rows that decrease at the neck only.
    neck: number;
    strap: number;
}

export function tankCounts(t: VNeckTank) {
    const half = 2 * t.quarter;
    return {
        // In the round, each hem piece, then both after their increase.
        castOn: half - 1, total: 2 * half,
        // Each quarter after the rows at both edges.
        remain: t.quarter - 2 * t.armhole,
        // The seamed version: cast on, after its increase, after the selvedges.
        seamedCastOn: half + 1, seamedTotal: half + 2, seamedAfter: half,
    };
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_10_CM = 200;
// The edges are "Sl1, k2, p1" and "p1, k2, sl1", and the last neck decrease
// needs two more; a size with no neck-only rows ends on a decrease at each side.
const LEAST_STRAP = 9;
const LEAST_STRAP_WITHOUT_NECK_ROWS = 10;

// `noNeckRows`: the size works no rows that decrease at the neck only, and has to
// stay that way; every other size works at least one.
export function rescaleVNeckTank(old: VNeckTank, noNeckRows: boolean, pattern: Gauge, knitter: Gauge): VNeckTank | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_10_CM && gauge.rows <= MOST_PER_10_CM)) return null;
    // One division each, so a count exactly half way rounds up.
    const wider = (count: number) => count * knitter.sts / pattern.sts;
    // The bust.
    const quarter = Math.round(wider(old.quarter));
    // The armhole and the strap each as close to their width as they can be, the
    // neck taking the rest; when two are as close, the plain rounding.
    const armholeNear = Math.max(2, Math.round(wider(old.armhole)));
    const strapNear = Math.round(wider(old.strap));
    let best: (VNeckTank & { error: number; fromRounding: number }) | null = null;
    for (let armhole = 2; armhole < quarter; armhole++) {
        for (let strap = noNeckRows ? LEAST_STRAP_WITHOUT_NECK_ROWS : LEAST_STRAP; strap < quarter; strap++) {
            const neck = quarter - 2 * armhole - strap;
            if (noNeckRows ? neck !== 0 : neck < 1) continue;
            // In stitches at the pattern's gauge, which keeps it exact.
            const error = Math.abs(armhole * pattern.sts - old.armhole * knitter.sts) + Math.abs(strap * pattern.sts - old.strap * knitter.sts);
            const fromRounding = Math.abs(armhole - armholeNear) + Math.abs(strap - strapNear);
            if (!best || error < best.error || (error === best.error && fromRounding < best.fromRounding)) best = { quarter, armhole, neck, strap, error, fromRounding };
        }
    }
    return best && { quarter, armhole: best.armhole, neck: best.neck, strap: best.strap };
}

const RIGHT_SIDE = "R1 (RS): Sl1, k2, p1, k2tog, k to last 6 sts, ssk, p1, k2, sl1. (2 sts decreased) R2 (WS): P3, k1, p to last 4 sts, k1, p3 Repeat these two rows # more times, until # stitches remain.";
const NECK_ROWS = "R2 (WS): P3, k1, p to last 4 sts, k1, p3 Repeat these two rows # more times, until # stitches remain for strap.";

// The pattern's wording, in the order it comes.
const PHRASES = {
    castOn: "Split Hem Using smaller 60-100cm circular needles, cast on # sts. Do not join in the round yet. R1 (RS): [k1, p1] repeat to last st, k1. R2 (WS): [p1, k1] repeat to last st, p1. "
        + "Repeat these two rows until ribbing measures",
    join: "Next (RS): k3, p1, kfb, k to last 4 sts, p1, k3, place marker. (1 st increased) Making sure the right side is facing you, work across the other hem piece as above, "
        + "which will connect the two hems together. # total stitches.",
    round: "Next: [k3, p1, k to 4 sts BM, p1, k3, slip marker] work twice.",
    length: "Repeat this round until work measures: # cm from cast on edge for cropped length, Or # cm for longer length.",
    leftFront: "Place a central marker (CM) # stitches along from beginning of round Setup 1 (RS): Sl1, k2, p1, k2tog, k to last 6 sts before CM, ssk, p1, k2, sl1, turn work. (2 sts decreased) "
        + "Setup 2 (WS): P3, k1, p to last 4 sts, k1, p3",
    leftRows: RIGHT_SIDE,
    leftNeck: `Then work following rows, to decrease for v neck side only: R1 (RS): Sl1, k2, p1, k to last 6 sts, ssk, p1, k2, sl1. (1 st decreased) ${NECK_ROWS}`,
    strap: "until strap measures # cm from underarm, or until desired length for your body shape. R1 (RS): Sl1, k2, p1, k to last 4 sts, p1, k2, sl1. R2 (WS): P3, k1, p to last 4 sts, k1, p3",
    rightFront: "Slip next # stitches from left needle to right needle",
    rightRows: `Reattach yarn on the following row: Setup 1 (WS): P3, k1, p to last 4 sts, k1, p3 ${RIGHT_SIDE}`,
    rightNeck: `Then work following rows, to decrease for v neck side only: R1 (RS): Sl1, k2, p1, k2tog k to last 4 sts, p1, k2, sl1. (1 st decreased) ${NECK_ROWS}`,
    bindOff: "call this stitch k1^, and continue as follows: Bind off: [K1^, bind off 1 st as usual] repeat to end.",
    seamed: "PATTERN - SEAMED Front Body Using smaller needles, cast on # sts. R1 (RS): k1, [k1, p1] repeat to last 2 sts, k2. R2 (WS): p1, [p1, k1] repeat to last 2 sts, p2. "
        + "Repeat these two rows until ribbing measures",
    seamedBody: "Next (RS): k4, p1, kfb, k to last 5 sts, p1, k4. (1 st increased) # total stitches. R1 (WS): [p4, k1, p to last 5 sts, k1, p4. R2 (RS): [k4, p1, k to last 5 sts, p1, k4 "
        + "Repeat these two rows until work measures: # cm from cast on edge for cropped length, Or # cm for longer length.",
    seamedAfter: "Next (WS): p2tog, p2, k1, p to last 5 sts, k1, p2, p2tog. (2 sts decreased) # total stitches.",
};

// Numbers that are the same at any gauge, or only say where you are.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`©\s*Maker\s+Maker\s+\d{4}`, String.raw`\b\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\s*[cm]m\b`,
].join("|"), "gi");

// "ALL SIZES EXCEPT XL:", up to the neck-only rows.
const EXCEPT = /^\s*ALL\s+SIZES\s+EXCEPT\s+([A-Z\d]+(?:(?:,\s*|\s+and\s+)[A-Z\d]+)*):\s*$/;

type Line = [Printed, (t: VNeckTank, c: ReturnType<typeof tankCounts>) => number];
type Found = Record<keyof typeof PHRASES, NonNullable<ReturnType<typeof findInText>>>;

interface ReadTank {
    old: VNeckTank;
    lines: Line[];
}

function readSize(text: string, found: Found, noNeckRows: boolean, position: number): ReadTank | null {
    const lines: Line[] = [];
    let complete = true;
    const line = (printed: Printed | undefined, count: Line[1]): number => {
        if (printed) lines.push([printed, count]);
        else complete = false;
        return printed?.value ?? NaN;
    };
    const own = (key: keyof typeof PHRASES, group = 0) => pick(text, found[key].groups[group]!, position);

    line(own("castOn"), (_, c) => c.castOn);
    line(own("join"), (_, c) => c.total);
    const quarter = line(own("leftFront"), t => t.quarter);
    const armhole = line(own("leftRows", 0), t => t.armhole - 2) + 2;
    line(own("leftRows", 1), (_, c) => c.remain);
    const strap = line(own("leftNeck", 1), t => t.strap);
    line(own("rightFront"), t => t.quarter);
    line(own("rightRows", 0), t => t.armhole - 1);
    line(own("rightRows", 1), (_, c) => c.remain);
    line(own("rightNeck", 1), t => t.strap);
    line(own("seamed"), (_, c) => c.seamedCastOn);
    line(own("seamedBody", 0), (_, c) => c.seamedTotal);
    line(own("seamedAfter"), (_, c) => c.seamedAfter);
    // The sizes that skip the neck-only rows still print a 0 for them.
    const neckMore = own("leftNeck", 0);
    const rightNeckMore = own("rightNeck", 0);
    if (!neckMore || !rightNeckMore) return null;
    if (noNeckRows) {
        if (neckMore.value !== 0 || rightNeckMore.value !== 0) return null;
    } else {
        line(neckMore, t => t.neck - 1);
        line(rightNeckMore, t => t.neck - 1);
    }
    if (!complete) return null;

    const old: VNeckTank = { quarter, armhole, neck: noNeckRows ? 0 : neckMore.value + 1, strap };
    const was = tankCounts(old);
    if (was.remain - old.neck !== strap || !lines.every(([printed, count]) => printed.value === count(old, was))) return null;
    return { old, lines };
}

export function readVNeckTank(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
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
    // Both fronts skip the neck-only rows in the same sizes.
    const skipped: string[][] = [];
    for (const [rows, neck] of [["leftRows", "leftNeck"], ["rightRows", "rightNeck"]] as const) {
        const except = EXCEPT.exec(text.slice(found[rows].end, found[neck].start));
        if (!except) return null;
        const these = except[1]!.split(/,\s*|\s+and\s+/);
        if (!these.every(name => names.includes(name))) return null;
        skipped.push(these);
        read.push({ start: found[rows].end, end: found[neck].start });
    }
    if (skipped[0]!.join() !== skipped[1]!.join()) return null;

    // Every size has to add up, or this isn't what was read.
    const all: ReadTank[] = [];
    for (let size = 1; size <= sizes; size++) {
        const tank = readSize(text, found, skipped[0]!.includes(names[size - 1]!), size);
        if (!tank) return null;
        all.push(tank);
    }
    const own = all[position - 1];
    if (!own) return null;
    // Any other number has to be one that stays.
    const start = found.castOn.start;
    const end = found.seamedAfter.end;
    const rest = text.slice(start, end).split("");
    for (const range of read) rest.fill(" ", Math.max(0, range.start - start), range.end - start);
    if (/\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    const fresh = rescaleVNeckTank(own.old, own.old.neck === 0, pattern, knitter);
    if (!fresh) return null;
    const was = tankCounts(own.old);
    const now = tankCounts(fresh);
    const placements = new Placements();
    for (const [printed, count] of own.lines) placements.addTimes(printed, printed.value, count(fresh, now));
    const placed = result(placements, [
        [was.castOn, now.castOn], [was.total, now.total], [was.seamedCastOn, now.seamedCastOn], [was.seamedTotal, now.seamedTotal], [was.seamedAfter, now.seamedAfter],
        [own.old.strap, fresh.strap],
    ]);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
