import type { MatchContext } from "./matchRules.js";
import { findInText, pick, Placements, result, type Gauge, type Printed, type TextRange, type YokeNote, type YokeResult } from "./placements.js";

// Raglans knit from the neck down whose first round sets up the parts, like
// Summer Lotus: two back halves, two sleeves and the front, with a raglan stitch
// between each. Every increase round adds one stitch to each back half and two
// to each sleeve and to the front. At the division the raglan stitches join the
// body, and each underarm is cast on and later picked up for the sleeve. Lengths
// are in cm, so they stay; gauges are to 10 cm.

export interface SetupRaglan {
    // Stitches set up for each back half (the front is two of them) and each sleeve.
    back: number;
    sleeve: number;
    increaseRounds: number;
    underarm: number;
}

const RAGLAN_STITCHES = 4;

export function raglanCounts(r: SetupRaglan) {
    const castOn = 4 * r.back + 2 * r.sleeve + RAGLAN_STITCHES;
    const backHalf = r.back + r.increaseRounds;
    const front = 2 * backHalf;
    return {
        castOn, rounds: 2 * r.increaseRounds, total: castOn + 8 * r.increaseRounds,
        backHalf, sleeve: r.sleeve + 2 * r.increaseRounds, front,
        // Knit at the division, with the raglan stitches.
        knitBack: backHalf + 1, knitFront: front + 2,
        body: 2 * (backHalf + 1) + front + 2 + 2 * r.underarm,
    };
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_10_CM = 200;

export function rescaleSetupRaglan(old: SetupRaglan, pattern: Gauge, knitter: Gauge): SetupRaglan | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_10_CM && gauge.rows <= MOST_PER_10_CM)) return null;
    // The yoke's depth. One division, so a count exactly half way rounds up.
    const increaseRounds = Math.max(1, Math.round(old.increaseRounds * knitter.rows / pattern.rows));
    // How far a count is from the old one's width, in stitches at the pattern's
    // gauge, which keeps it exact.
    const off = (now: number, was: number) => Math.abs(now * pattern.sts - was * knitter.sts);
    const was = raglanCounts(old);
    // The back halves and sleeves together, keeping the neck and every part of
    // the yoke their width; when two are as close, the ones nearest their own.
    let best: { back: number; sleeve: number; error: number; fromOwn: number } | null = null;
    const most = (count: number) => Math.ceil(2 * count * knitter.sts / pattern.sts) + 2;
    for (let back = 1; back <= most(old.back); back++) {
        for (let sleeve = 1; sleeve <= most(old.sleeve); sleeve++) {
            const now = raglanCounts({ back, sleeve, increaseRounds, underarm: 0 });
            const error = off(now.castOn, was.castOn) + 2 * off(now.backHalf, was.backHalf) + 2 * off(now.sleeve, was.sleeve) + off(now.front, was.front);
            const fromOwn = off(back, old.back) + off(sleeve, old.sleeve);
            if (!best || error < best.error || (error === best.error && fromOwn < best.fromOwn)) best = { back, sleeve, error, fromOwn };
        }
    }
    if (!best) return null;
    // The underarm keeps the body its width, and stays even so the sleeve's
    // marker sits in the middle; when two are as close, the smaller.
    const body = (underarm: number) => raglanCounts({ ...best!, increaseRounds, underarm }).body;
    let underarm = 2;
    for (let more = 4; off(body(more), was.body) < off(body(underarm), was.body); more += 2) underarm = more;
    return { back: best.back, sleeve: best.sleeve, increaseRounds, underarm };
}

// The pattern's wording, in the order it comes.
const PHRASES = {
    castOn: "BLOUSE CO # sts using needles 6 mm, 40 cm and 2 strands of Friends Kid Silk held together.",
    setup: "Knit # sts (back panel, left side), stm, k1, stm, k # (left sleeve), stm, k1, stm, k # (Front panel), st m, k1, stm, k # (right sleeve), stm, k1, stm, "
        + "k # (Back panel, right side) Rnd 1: *knit until first stm, m1r, slip stm, k1, slip stm, m1l* repeat increases at the next 6 markers. Knit until end. "
        + "Rnd 2: Knit The total stitch count will increase with 8 sts after each rnd of increases. Repeat rnd 1 + 2 until you have worked a total of # increase rounds.",
    yoke: "I.e., a total of # rounds i = # sts on your needles The yoke now measures approx.: # cm / # inches. The stitches are divided like this: "
        + "# sts (Back, left side), 1 r-st, # sts (left sleeve), stm, 1 r-st, stm, # sts (Front panel), stm, 1 r-st, stm, # sts (right sleeve), stm, 1 r-st, stm, "
        + "# sts (Back, right side) Dividing for body and sleeves The 4 raglan stitches will be part of the body stitches.",
    divide: "Knit # sts, place # sts to rest (left sleeve), CO # sts, knit # sts, place # sts to rest (right sleeve), CO # sts, knit # sts. = # sts on your needles "
        + "Continue in stockinette stitch until work measures: # cm",
    sleeve: "Move the # resting for the sleeve onto circular needles 6, 40 cm. Pick up and knit # sts in the newly cast on sts under the sleeve. "
        + "Work around in stockinette stitch across all the sts of the sleeve. Place a stm between the # new cast on sts.",
    neck: "Pick up and knit # sts along the neck opening",
};

// Numbers that are the same at any gauge, or only say where you are.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`No\.\s*\d+-\d+-\d+`, String.raw`©\s*Hobbii\s+\d{4}`, String.raw`pattern-\d+-\d+-\d+`,
    String.raw`\b\d+(?:\.\d+)?\s*(?:[cm]m|inch(?:es)?)\b`,
].join("|"), "gi");

type Count = (r: SetupRaglan, c: ReturnType<typeof raglanCounts>) => number;
// The count, and whether it's an underarm.
type Line = [Printed, Count, boolean];
type Found = Record<keyof typeof PHRASES, NonNullable<ReturnType<typeof findInText>>>;

interface ReadRaglan {
    old: SetupRaglan;
    lines: Line[];
    // The underarm as printed, when it doesn't add up to the printed body: the
    // body is taken as meant.
    misprinted?: number;
}

function readSize(text: string, found: Found, position: number): ReadRaglan | null {
    const lines: Line[] = [];
    let complete = true;
    const line = (key: keyof typeof PHRASES, group: number, count: Count, isUnderarm = false): number => {
        const printed = pick(text, found[key].groups[group]!, position);
        if (printed) lines.push([printed, count, isUnderarm]);
        else complete = false;
        return printed?.value ?? NaN;
    };
    line("castOn", 0, (_, c) => c.castOn);
    const back = line("setup", 0, r => r.back);
    const sleeve = line("setup", 1, r => r.sleeve);
    line("setup", 2, r => 2 * r.back);
    line("setup", 3, r => r.sleeve);
    line("setup", 4, r => r.back);
    const increaseRounds = line("setup", 5, r => r.increaseRounds);
    line("yoke", 0, (_, c) => c.rounds);
    line("yoke", 1, (_, c) => c.total);
    line("yoke", 4, (_, c) => c.backHalf);
    line("yoke", 5, (_, c) => c.sleeve);
    line("yoke", 6, (_, c) => c.front);
    line("yoke", 7, (_, c) => c.sleeve);
    line("yoke", 8, (_, c) => c.backHalf);
    line("divide", 0, (_, c) => c.knitBack);
    line("divide", 1, (_, c) => c.sleeve);
    const underarm = line("divide", 2, r => r.underarm, true);
    line("divide", 3, (_, c) => c.knitFront);
    line("divide", 4, (_, c) => c.sleeve);
    line("divide", 5, r => r.underarm, true);
    line("divide", 6, (_, c) => c.knitBack);
    const body = line("divide", 7, (_, c) => c.body);
    line("sleeve", 0, (_, c) => c.sleeve);
    line("sleeve", 1, r => r.underarm, true);
    line("sleeve", 2, r => r.underarm, true);
    line("neck", 0, (_, c) => c.castOn);
    if (!complete) return null;

    const printed: SetupRaglan = { back, sleeve, increaseRounds, underarm };
    const adds = (r: SetupRaglan) => lines.every(([p, count]) => p.value === count(r, raglanCounts(r)));
    if (adds(printed)) return { old: printed, lines };
    // The body as printed with every underarm the same, but not what they make:
    // the underarm the body needs, if it's an even one.
    const meant = (body - raglanCounts({ ...printed, underarm: 0 }).body) / 2;
    if (!(Number.isInteger(meant) && meant >= 2 && meant % 2 === 0)) return null;
    const old = { ...printed, underarm: meant };
    // Every other number has to add up with the meant one.
    if (!lines.every(([p, count, isUnderarm]) => p.value === (isUnderarm ? underarm : count(old, raglanCounts(old))))) return null;
    return { old, lines, misprinted: underarm };
}

export function readSetupRaglan(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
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
    const all: ReadRaglan[] = [];
    for (let size = 1; size <= sizes; size++) {
        const raglan = readSize(text, found, size);
        if (!raglan) return null;
        all.push(raglan);
    }
    const own = all[position - 1];
    if (!own) return null;
    // Any other number has to be one that stays.
    const start = found.castOn.start;
    const end = found.neck.end;
    const rest = text.slice(start, end).split("");
    for (const range of read) rest.fill(" ", Math.max(0, range.start - start), range.end - start);
    if (/\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    const fresh = rescaleSetupRaglan(own.old, pattern, knitter);
    if (!fresh) return null;
    const was = raglanCounts(own.old);
    const now = raglanCounts(fresh);
    const placements = new Placements();
    let misprint: Printed | undefined;
    for (const [printed, count, isUnderarm] of own.lines) {
        const misprinted = isUnderarm && own.misprinted !== undefined;
        if (misprinted) misprint ??= printed;
        placements.add(printed, misprinted ? own.misprinted! : count(own.old, was), count(fresh, now));
    }
    const notes: YokeNote[] = misprint ? [{ offset: misprint.offset, text: `the pattern's ${own.misprinted} should be ${own.old.underarm} to make its ${was.body} sts` }] : [];
    const placed = result(placements, [
        [was.castOn, now.castOn], [was.total, now.total], [was.sleeve, now.sleeve], [was.body, now.body],
    ], notes);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
