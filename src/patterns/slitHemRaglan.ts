import type { MatchContext } from "../rules/matchRules.js";
import { findInText, pick, Placements, result, type Gauge, type Printed, type TextRange, type YokeResult } from "./placements.js";
import { COPYRIGHT_LINE, SKU_LINE } from "./footer.js";

// Raglans knit from a ribbed collar down: short rows raise the
// back neck, every odd round adds a stitch each side of four 3-stitch raglans,
// and the body ends in a front and a back hem knit flat, with slits at the sides.
// The first short row sets up each sleeve and the front; the yoke's rounds,
// counted from that row, each add one stitch to every part. Lengths are in cm, so
// they stay; gauges are to 10 cm.
//
// Why this stays its own reader: the shared raglan reader doesn't read the
// short-row start or the slit hems. With this reader off, every run in the
// dataset loses stamps (compared at four gauges).

export interface SlitHemRaglan {
    // Stitches set up for each sleeve and for the front (and back).
    sleeve: number;
    front: number;
    // Short rows in all, and the "more times" they're repeated. The pattern's own
    // two are kept as they are, so the second changes as much as the first does.
    shortRows: number;
    more: number;
    yokeRounds: number;
    underarm: number;
    collar: number;
    bodyRounds: number;
    hemRows: number;
    sleeveRounds: number;
    cuff: number;
}

const RAGLAN_STITCHES = 4 * 3;

export function slitHemCounts(r: SlitHemRaglan) {
    const front = r.front + r.yokeRounds;
    const sleeve = r.sleeve + r.yokeRounds;
    const body = 2 * front + RAGLAN_STITCHES + 2 * r.underarm;
    return { castOn: RAGLAN_STITCHES + 2 * r.sleeve + 2 * r.front, front, sleeve, body, half: body / 2, sleeveTotal: sleeve + r.underarm };
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_10_CM = 200;
// "More times" is what's left after the 4 short rows written out, so at least one.
const FEWEST_SHORT_ROWS = 6;

export function rescaleSlitHemRaglan(old: SlitHemRaglan, pattern: Gauge, knitter: Gauge): SlitHemRaglan | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_10_CM && gauge.rows <= MOST_PER_10_CM)) return null;
    // Lengths by the row gauge; a count exactly half way rounds up.
    const rows = (n: number) => Math.max(1, Math.round(n * knitter.rows / pattern.rows));
    const evenRows = (n: number) => 2 * Math.round(n * knitter.rows / (2 * pattern.rows));
    // Every odd round increases, so the yoke keeps an even number.
    const yokeRounds = 2 * rows(old.yokeRounds / 2);
    const shortRows = Math.min(yokeRounds, Math.max(FEWEST_SHORT_ROWS, evenRows(old.shortRows)));
    // How far a count is from the old one's width, in stitches at the pattern's
    // gauge, which keeps it exact.
    const off = (now: number, was: number) => Math.abs(now * pattern.sts - was * knitter.sts);
    const was = slitHemCounts(old);
    // The sleeves and front together, keeping the neck, the sleeves and the front
    // their width; the neck counts as much as a sleeve or the front, as nothing
    // later makes up for it. The sleeve stays odd or even, so the cuff's p2tog is
    // still for the same sizes. When two are as close, the ones nearest their own.
    let best: { sleeve: number; front: number; error: number; fromOwn: number } | null = null;
    const most = (count: number) => Math.ceil(2 * count * knitter.sts / pattern.sts) + 2;
    for (let sleeve = 2 - old.sleeve % 2; sleeve <= most(old.sleeve); sleeve += 2) {
        for (let front = 1; front <= most(old.front); front++) {
            const now = slitHemCounts({ ...old, sleeve, front, yokeRounds });
            const error = off(now.castOn, was.castOn) + off(now.front, was.front) + off(now.sleeve, was.sleeve);
            const fromOwn = off(sleeve, old.sleeve) + off(front, old.front);
            if (!best || error < best.error || (error === best.error && fromOwn < best.fromOwn)) best = { sleeve, front, error, fromOwn };
        }
    }
    if (!best) return null;
    // The underarm keeps the body its width, and stays even so the sleeve's
    // marker sits in the middle; when two are as close, the smaller.
    const body = (underarm: number) => slitHemCounts({ ...old, sleeve: best!.sleeve, front: best!.front, yokeRounds, underarm }).body;
    let underarm = 2;
    for (let more = 4; off(body(more), was.body) < off(body(underarm), was.body); more += 2) underarm = more;
    return {
        sleeve: best.sleeve, front: best.front, shortRows, more: old.more + (shortRows - old.shortRows) / 2, yokeRounds, underarm,
        collar: rows(old.collar), bodyRounds: rows(old.bodyRounds), hemRows: Math.max(2, evenRows(old.hemRows)),
        sleeveRounds: rows(old.sleeveRounds), cuff: rows(old.cuff),
    };
}

// The pattern's wording, in the order it comes. "@" is a number that's the same
// for every size.
const PHRASES = {
    collar: "CO # sts. Work in rib stitch pattern as follows: Round 1: [K1, p1] to marker, SM. Round 2: [K1, p1] to marker, SM. "
        + "Continue in rib stitch pattern until @ rounds have been completed, counting from CO.",
    shortRows: "Short row 1 (increase round): M1R, PM to mark the beginning of the round, SM, k3, PM, M1L, k#, M1R, PM, k3, PM, M1L, k#, M1R, PM, k3, PM, M1L, k#, "
        + "M1R, PM, k3, PM, M1L, k1, turn. 8 sts increased. "
        + "Short row 2: Slip first stitch and create Double stitch, p1, SM, p3, SM, p#, SM, p3, SM, p#, SM, p3, SM, p#, SM, p3, SM, p2, turn. "
        + "Short row 3 (increase round): Slip first stitch and create Double stitch, k1, M1R, SM, k3, SM, M1L, k#, M1R, SM, k3, SM, M1L, k#, M1R, SM, k3, SM, M1L, k#, "
        + "M1R, SM, k3, SM, M1L, k1, knit through both legs of Double stitch, k1, turn. 8 sts increased. "
        + "Short row 4: Slip first stitch and create Double stitch, p1, p2, SM, p3, SM, p#, SM, p3, SM, p#, SM, p3, SM, p#, SM, p3, SM, p2, "
        + "purl through both legs of Double stitch, p1, turn. Repeat the short rows, with increases on both sides of the 3 raglan sts, "
        + "and turn 1 st after the double stitch from last row # more times until a total of # rows have been worked.",
    yoke: "until # rounds have been completed, counting from the first yoke round. In every odd round, work M1R and M1L increases at the raglan stitches, "
        + "adding 8 stitches in total per increase round.",
    parts: "The stitch distribution: front – # sts, 3 raglan sts, left sleeve – # sts, 3 raglan sts, back – # sts, 3 raglan sts, right sleeve – # sts, 3 raglan sts.",
    divide: "round: work in knit stitches, place # sleeve stitches on a strand of contrasting yarn on both sides, include the raglan stitches into the body, "
        + "CO # sts under each sleeve. Work in knit stitches straight until # rounds have been completed, counting from the first body round.",
    body: "You will now have a total of # sts on your needles.",
    backHem: "Divide the body stitches in half and place the # front stitches onto contrasting yarn. "
        + "Sizes 1 (2) - (-) 5 (-) 7 (8) – Only Row 1: K1, [k1, p1] to last 4 sts, k1, k2togL, p1. Video k2togL:",
    backRib: "Sizes - (-) 3 (4) - (6) - (-) – Only Row 1: K1, [k1, p1] to last 1 st, p1. Row 2: Sl1, [k1, p1] to last 1 st, p1. "
        + "Continue in rib stitch pattern [k1, p1] until @ rows have been completed, counting from the first hem row. "
        + "Cast off: Cut the yarn leaving a tail 4 times longer than the hem width",
    frontHem: "Transfer the # front stitches from the resting yarn onto the needle. "
        + "Sizes - (2) 3 (-) 5 (6) - (8) – Only Row 1: K1, [k1, p1] to last 4 sts, k1, k2togL, p1. "
        + "Sizes 1 (-) - (4) - (-) 7 (-) – Only Row 1: K1, [k1, p1] to last 1 st, p1. Row 2: Sl1, [k1, p1] to last 1 st, p1. "
        + "Continue in rib stitch pattern (k1, p1) until @ rows have been completed, counting from the first hem row. "
        + "Cast off: Cut the yarn leaving a tail 4 times longer than the hem width",
    sleeve: "Place # sleeve stitches from the holder onto the needle and pick up the same # stitches that were cast on under the sleeve.",
    sleeveTotal: "You will now have a total of # sts on your needles. Continue in knit stitches until # rounds have been completed, "
        + "counting from the first sleeve round. The sleeve should measure # cm / # inches",
    cuff: "Work in rib stitch pattern [k1, p1] until @ rounds have been completed, counting from the first cuff round. "
        + "For sizes 1, 3, 6, 7: work p2tog over the last 2 stitches of the first round.",
};

// Numbers that are the same at any gauge, or only say where you are.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`No\.\s*\d+-\d+-\d+`, COPYRIGHT_LINE, SKU_LINE, String.raw`https?://\S+`,
    String.raw`\b\d+(?:\.\d+)?\s*(?:[cm]m|inch(?:es)?)\b`, String.raw`\bUS\s*\d+\b`,
].join("|"), "gi");

type Count = (r: SlitHemRaglan, c: ReturnType<typeof slitHemCounts>) => number;
type Found = Record<keyof typeof PHRASES, NonNullable<ReturnType<typeof findInText>>>;

function readSize(text: string, found: Found, position: number): { old: SlitHemRaglan; lines: Array<[Printed, Count]> } | null {
    const lines: Array<[Printed, Count]> = [];
    let complete = true;
    const line = (key: keyof typeof PHRASES, group: number, count: Count): number => {
        const printed = pick(text, found[key].groups[group]!, position);
        if (printed) lines.push([printed, count]);
        else complete = false;
        return printed?.value ?? NaN;
    };
    line("collar", 0, (_, c) => c.castOn);
    const collar = line("collar", 1, r => r.collar);
    // Short rows 1 to 4: each sleeve, the front and the other sleeve.
    let sleeve = NaN, front = NaN;
    for (const [row, more] of [0, 2, 2, 4].entries()) {
        const s = line("shortRows", 3 * row, r => r.sleeve + more);
        const f = line("shortRows", 3 * row + 1, r => r.front + more);
        line("shortRows", 3 * row + 2, r => r.sleeve + more);
        if (row === 0) [sleeve, front] = [s, f];
    }
    const more = line("shortRows", 12, r => r.more);
    const shortRows = line("shortRows", 13, r => r.shortRows);
    const yokeRounds = line("yoke", 0, r => r.yokeRounds);
    line("parts", 0, (_, c) => c.front);
    line("parts", 1, (_, c) => c.sleeve);
    line("parts", 2, (_, c) => c.front);
    line("parts", 3, (_, c) => c.sleeve);
    line("divide", 0, (_, c) => c.sleeve);
    const underarm = line("divide", 1, r => r.underarm);
    const bodyRounds = line("divide", 2, r => r.bodyRounds);
    line("body", 0, (_, c) => c.body);
    line("backHem", 0, (_, c) => c.half);
    const hemRows = line("backRib", 0, r => r.hemRows);
    line("frontHem", 0, (_, c) => c.half);
    line("frontHem", 1, r => r.hemRows);
    line("sleeve", 0, (_, c) => c.sleeve);
    line("sleeve", 1, r => r.underarm);
    line("sleeveTotal", 0, (_, c) => c.sleeveTotal);
    const sleeveRounds = line("sleeveTotal", 1, r => r.sleeveRounds);
    const cuff = line("cuff", 0, r => r.cuff);
    if (!complete) return null;
    const old: SlitHemRaglan = { sleeve, front, shortRows, more, yokeRounds, underarm, collar, bodyRounds, hemRows, sleeveRounds, cuff };
    // The yoke increases on odd rounds, the short rows go 4 and then 2 at a time,
    // and the underarm is split by the sleeve's marker.
    if (yokeRounds % 2 || shortRows % 2 || shortRows < 4 || shortRows > yokeRounds || more < 1 || underarm % 2) return null;
    return lines.every(([p, count]) => p.value === count(old, slitHemCounts(old))) ? { old, lines } : null;
}

export function readSlitHemRaglan(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes: sizes } = context.resolved!;
    const { patternText: text } = context;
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
    // Every size has to add up, or this isn't what was read.
    const all = [];
    for (let size = 1; size <= sizes; size++) {
        const raglan = readSize(text, found, size);
        if (!raglan) return null;
        all.push(raglan);
    }
    const own = all[position - 1];
    if (!own) return null;
    // Any other number has to be one that stays.
    const start = found.collar.start;
    const end = found.cuff.end;
    const rest = text.slice(start, end).split("");
    for (const range of read) rest.fill(" ", Math.max(0, range.start - start), range.end - start);
    if (/\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    const fresh = rescaleSlitHemRaglan(own.old, pattern, knitter);
    if (!fresh) return null;
    const was = slitHemCounts(own.old);
    const now = slitHemCounts(fresh);
    const placements = new Placements();
    for (const [printed, count] of own.lines) placements.add(printed, count(own.old, was), count(fresh, now));
    const placed = result(placements, [
        [was.castOn, now.castOn], [was.body, now.body], [was.half, now.half], [was.sleeveTotal, now.sleeveTotal],
    ]);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
