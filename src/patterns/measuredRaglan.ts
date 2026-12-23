import type { MatchContext } from "../rules/matchRules.js";
import { Placements, readNumber, result, type Gauge, type Printed, type YokeNote, type YokeResult } from "./placements.js";

// One-size raglans whose yoke is knit to a length, like the Roomy Raglan. The
// number of increase rounds is never printed: it's however many fit in that
// length at the knitter's gauge, and the sleeves and body follow from it. What
// the increases leave the body short of, the underarms make up.
//
// Why this stays its own reader: it is a one-size pattern worked to a
// measurement, and the shared raglan reader works from printed size lists, which
// this has none of. Turning this reader off drops its stamps from 100% to about
// 10% (checked on saved parses).

export interface MeasuredRaglan {
    // The round starts in the middle of the back, so half of it is on each side.
    halfBack: number;
    sleeve: number;
    // Increase rounds, one every second round.
    increases: number;
    underarm: number;
    // Rows worked across the back alone, and stitches picked up along them.
    backRows: number;
    pickedUp: number;
    decreases: number;
    // Rounds from one sleeve decrease to the next.
    every: number;
    shortRows: number;
}

// Two stitches at each raglan line go to the body when the sleeves are held.
const LINE = 2;
// Furthest an underarm may be stretched past the pattern's, in inches.
const MOST_WIDER = 1.1;
// And how much narrower one may be, or the body be off either way. Past these
// the gauge is an unlikely one, or its two numbers were swapped.
const MOST_NARROWER = 2;
const MOST_OFF = 5;
// A gauge above this is a slip of the keyboard.
const MOST_PER_4_INCHES = 200;

const even = (n: number) => n - n % 2;

export function raglanCounts(r: MeasuredRaglan) {
    const held = r.sleeve + 2 * r.increases - 2 * LINE;
    const total = r.underarm + r.pickedUp;
    // "Be sure you have an even number of stitches."
    const top = even(held + total);
    return {
        castOn: 4 * r.halfBack + 2 * r.sleeve, front: 2 * r.halfBack, held, total, top,
        body: 2 * (2 * r.halfBack + 2 * r.increases + 2 * LINE) + 2 * r.underarm, cuff: top - 2 * r.decreases,
    };
}

// Inches of raglan seam in one increase round and the plain one after it. The
// seam slopes, a stitch across for every two rounds down.
const seamPerIncrease = (gauge: Gauge) => Math.hypot(8 / gauge.rows, 4 / gauge.sts);

function nearest<T>(options: T[], error: (option: T) => number): T | undefined {
    let best: T | undefined;
    let bestError = Infinity;
    for (const option of options) {
        const now = error(option);
        if (now < bestError) [best, bestError] = [option, now];
    }
    return best;
}

const around = (ideal: number, smallest: number) => Array.from({ length: 13 }, (_, i) => Math.round(ideal) - 6 + i).filter(n => n >= smallest);

export function rescaleMeasuredRaglan(old: MeasuredRaglan, pattern: Gauge, knitter: Gauge): MeasuredRaglan | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_4_INCHES && gauge.rows <= MOST_PER_4_INCHES)) return null;
    const stitches = knitter.sts / pattern.sts;
    const rows = knitter.rows / pattern.rows;
    const was = raglanCounts(old);
    const off = (count: number, printed: number) => (count - printed * stitches) / knitter.sts * 4;

    const increases = Math.round(old.increases * seamPerIncrease(pattern) / seamPerIncrease(knitter));
    // Worked back and forth, so they stay even. One stitch at least is skipped.
    const backRows = Math.max(2, 2 * Math.round(old.backRows * rows / 2));
    const pickedUp = Math.max(1, Math.min(backRows - 1, Math.round(old.pickedUp / old.backRows * backRows * stitches / rows)));
    const neck = nearest(
        around(old.halfBack * stitches, 3).flatMap(halfBack => around(old.sleeve * stitches, 3).map(sleeve => ({ halfBack, sleeve }))),
        ({ halfBack, sleeve }) => off(4 * halfBack + 2 * sleeve, was.castOn) ** 2 + 2 * off(2 * halfBack, was.front) ** 2 + 2 * off(sleeve, old.sleeve) ** 2,
    );
    if (!neck || increases < 1) return null;

    const yoke = { ...old, ...neck, increases, backRows, pickedUp };
    const widest = (old.underarm * stitches) + MOST_WIDER * knitter.sts / 4;
    const underarms = Array.from({ length: Math.floor(widest / 2) }, (_, i) => 2 * (i + 1));
    const oldTop = was.held + was.total;
    const underarm = nearest(underarms, option => {
        const now = raglanCounts({ ...yoke, underarm: option });
        return off(now.body, was.body) ** 2 + (2 * off(now.held + now.total, oldTop)) ** 2 + (0.7 * off(option, old.underarm)) ** 2;
    });
    if (underarm === undefined) return null;

    const { top, body } = raglanCounts({ ...yoke, underarm });
    if (Math.abs(off(body, was.body)) > MOST_OFF || off(underarm, old.underarm) < -MOST_NARROWER) return null;
    const decreases = Math.max(1, Math.round((top - was.cuff * stitches) / 2));
    const every = Math.max(2, Math.round(old.decreases * old.every * rows / decreases));
    const shortRows = Math.max(2, 2 * Math.round(old.shortRows * rows / 2));
    return top - 2 * decreases > 0 ? { ...yoke, underarm, decreases, every, shortRows } : null;
}

// What to do with the short rows, which are written out one by one: the last
// two are worked again, or the last ones left out.
export function shortRowNote(from: number, to: number): string | null {
    const pairs = (to - from) / 2;
    if (pairs === 0) return null;
    if (pairs < 0) return `skip rounds ${to + 1}${from - to === 2 ? " and " : "-"}${from}`;
    return `work rounds ${from - 1} and ${from} ${["once", "twice"][pairs - 1] ?? `${pairs} times`} more`;
}

// Numbers that are the same at any gauge: needles and lengths, "1x1", markers,
// "K2", "K2TOG", which round it is, and how far from a marker to stop.
const SAME_AT_ANY_GAUGE = /\d+(?:\.\d+)?\s*(?:mm\b|["”″])|\b1x1\b|\bM\d\b|\bM1(?:[RL]P?)\b|\b[KP]2(?:TOG)?\b|\brounds?\s+\d+(?:\s+and\s+\d+)?|\b(?:to|stopping)\s+2\s+stitches\s+before\b|\buntil\s+4\s+stitches\s+before\b/gi;

export function readMeasuredRaglan(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { patternText, slots } = context;
    // Several numbers from one phrase, each as a group.
    const read = (phrase: string): Printed[] | null => {
        const match = new RegExp(phrase.replaceAll(" ", String.raw`\s+`), "di").exec(patternText);
        return match && match.indices!.slice(1).map(group => ({ value: Number(patternText.slice(...group!)), offset: group![0] }));
    };
    const castOn = readNumber(context, String.raw`cast on method C/O (\d+) stitches`);
    if (!castOn) return null;
    const neck = read(String.raw`K(\d+), place M1, K(\d+), place M2, K(\d+), place M3, K(\d+), place M4, K(\d+) to return to the BOR`);
    const shortRows = read(String.raw`round \d+-? work this round as you did round \d+ round (\d+)-? work this round as you did round \d+ after the last turn`);
    const increases = read(String.raw`K to 2 stitches before M1, M1R, K2 slip marker, K2 M1L\. repeat raglan increases at each marker the same way\. round 2-? K all stitches slipping markers as you work them\. repeat rounds 1 and 2 until the yoke measures \d+`);
    const backRows = read(String.raw`across the back in stockinette for (\d+) rows total`);
    const underarms = read(String.raw`C/O (\d+) underarm stitches, K the front section to M3, remove marker K2\.[^.]*\. using backwards loop method C/O (\d+) underarm stitches`);
    const held = read(String.raw`should have about (\d+) stitches resting on your scrap yarn`);
    const body = read(String.raw`should have about (\d+) stitches on the needles for the body`);
    const sleeve = read(String.raw`should be about (\d+) stitches depending on the depth of your yoke\. then pick up the (\d+) stitches from the underarm cast on, as well as (\d+) of the (\d+) stitches along the back where you knit the (\d+) extra rows for a total of (\d+) picked up stitches`);
    const every = read(String.raw`work decreases every (\d+)\s*(?:st|nd|rd|th) round`);
    const decreases = read(String.raw`decrease round-? K2 k2tog, K until 4 stitches before BOR marker, SSK, K2 continue until you have knit \((\d+)\) decrease rounds`);
    if (!neck || !shortRows || !increases || !backRows || !underarms || !held || !body || !sleeve || !every || !decreases) return null;

    const [half, side, front] = neck as [Printed, Printed, Printed, Printed, Printed];
    const worked = (body[0]!.value - 2 * underarms[0]!.value - 4 * half.value - 4 * LINE) / 4;
    const old: MeasuredRaglan = {
        halfBack: half.value, sleeve: side.value, increases: worked, underarm: underarms[0]!.value, backRows: backRows[0]!.value, pickedUp: sleeve[2]!.value,
        decreases: decreases[0]!.value, every: every[0]!.value, shortRows: shortRows[0]!.value,
    };
    if (!Number.isInteger(worked) || worked < 1 || old.backRows % 2 || old.shortRows % 2 || old.pickedUp >= old.backRows) return null;
    const was = raglanCounts(old);
    // "About 65" is 66.
    const closeEnough = 2;
    if (Math.abs(held[0]!.value - was.held) > closeEnough) return null;
    const fresh = rescaleMeasuredRaglan(old, pattern, knitter);
    if (!fresh) return null;
    const now = raglanCounts(fresh);
    const newHeld = now.held === was.held ? held[0]!.value : now.held;

    const p = new Placements();
    p.add(castOn, was.castOn, now.castOn);
    for (const i of [0, 4]) p.add(neck[i], old.halfBack, fresh.halfBack);
    for (const i of [1, 3]) p.add(neck[i], old.sleeve, fresh.sleeve);
    p.add(front, was.front, now.front);
    for (const printed of [backRows[0], sleeve[3], sleeve[4]]) p.add(printed, old.backRows, fresh.backRows);
    for (const printed of [...underarms, sleeve[1]]) p.add(printed, old.underarm, fresh.underarm);
    for (const printed of [held[0], sleeve[0]]) p.add(printed, held[0]!.value, newHeld);
    p.add(body[0], was.body, now.body);
    p.add(sleeve[2], old.pickedUp, fresh.pickedUp);
    p.add(sleeve[5], was.total, now.total);
    p.add(every[0], old.every, fresh.every);
    p.add(decreases[0], old.decreases, fresh.decreases);

    // Every other number from the cast-on to the last decrease has to be one
    // that stays, or there's something here that wasn't read.
    const end = decreases[0]!.offset + String(old.decreases).length;
    const instructions = [...patternText.slice(castOn.offset, end)];
    for (const { offset, from } of p.placed) instructions.fill(" ", offset - castOn.offset, offset - castOn.offset + String(from).length);
    if (/\d/.test(instructions.join("").replace(SAME_AT_ANY_GAUGE, " "))) return null;

    // Before the pattern starts: a marker for each decrease, and how to make the
    // sleeves longer.
    const markers = readNumber(context, String.raw`(\d+) for sleeve decreases`);
    if (markers) p.add(markers, old.decreases, fresh.decreases);
    const longer = read(String.raw`decrease every \((\d+)\) rows instead of \((\d+)\)`);
    if (longer) {
        p.add(longer[0], old.every + 1, fresh.every + 1);
        p.add(longer[1], old.every, fresh.every);
    }
    if (p.placed.some(count => slots.has(count.offset))) return null;

    const text = shortRowNote(old.shortRows, fresh.shortRows);
    const notes: YokeNote[] = text ? [{ offset: shortRows[0]!.offset, text, needed: true }] : [];
    const placed = result(p, [[was.castOn, now.castOn], [was.body, now.body], [held[0]!.value, newHeld]], notes);
    return placed && { ...placed, settled: [{ start: castOn.offset, end }], countsWithin: { start: castOn.offset, end } };
}
