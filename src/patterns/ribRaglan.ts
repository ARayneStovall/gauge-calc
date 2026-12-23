import type { MatchContext } from "../rules/matchRules.js";
import { Placements, result, type Gauge, type Printed, type YokeNote, type YokeResult } from "./placements.js";
import { ordinal } from "../rules/rescale.js";
import { considerCandidate } from "../rules/solver.js";

// Sweaters knit top down in k2, p2 rib throughout, like Copper Crest. Each
// section has to start and end on the right stitch for the rib to run on into
// the next, so its counts only fit a few numbers. The cast-on, increases and
// underarms are chosen together, for the set that comes closest in inches.
//
// Why this stays its own reader: the shared raglan reader doesn't choose counts
// that keep the rib in step. With this reader off, every run in the dataset
// loses stamps (compared at four gauges).

export interface RibRaglan {
    // Times "k2, p2" is repeated in each sleeve, and in the front or back, in
    // the first round of the yoke.
    sleeveRepeats: number;
    frontRepeats: number;
    // Increase rounds, one every second round.
    increases: number;
    underarm: number;
    cuff: number;
    // Rounds from one sleeve decrease to the next.
    every: number;
    // How many of the last decreases have one round more between them, so the
    // sleeve narrows over the right length. The pattern has none.
    slower: number;
    collarRounds: number;
    bodyRounds: number;
    sleeveRounds: number;
}

const RIB = 4;
// Every increase round adds a stitch at each edge of a section, so it only
// starts and ends with p2 beside the raglan lines after a whole rib of them.
const INCREASE_STEP = RIB;
// Two knit stitches at each of the four raglan lines.
const RAGLANS = 8;
// Every size has at least this many stitches under the arm.
const SMALLEST_UNDERARM = 6;
// Furthest the neck, yoke, body, sleeve or underarm may be off, in inches. Past
// this the gauge is an unlikely one, or its two numbers were swapped.
const MOST_OFF = 2.5;
// The sleeve decreases may end this far from where the pattern's do, in inches,
// before some of them are worked further apart.
const MOST_TAPER_OFF = 2;
// A gauge above this is a slip of the keyboard.
const MOST_PER_4_INCHES = 200;

export function ribRaglanCounts(r: RibRaglan) {
    // A section starts as "p2, [k2, p2] 3 times", and grows by two at a time.
    const sleeveStart = 2 + RIB * r.sleeveRepeats;
    const frontStart = 2 + RIB * r.frontRepeats;
    const held = sleeveStart + 2 * r.increases;
    const front = frontStart + 2 * r.increases;
    const sleeve = held + r.underarm;
    const decreases = (sleeve - r.cuff) / 2;
    return {
        castOn: 2 * (sleeveStart + frontStart) + RAGLANS, sleeveStart, frontStart, yokeRounds: 2 * r.increases, front, held,
        // The raglan stitches go to the body.
        body: 2 * (front + r.underarm) + RAGLANS, sleeve, decreases, decreaseRounds: decreases * r.every + r.slower,
    };
}

// With `evenly`, the sleeve decreases are all the same distance apart.
export function rescaleRibRaglan(old: RibRaglan, pattern: Gauge, knitter: Gauge, evenly = false): RibRaglan | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= MOST_PER_4_INCHES && gauge.rows <= MOST_PER_4_INCHES)) return null;
    const stitches = knitter.sts / pattern.sts;
    const rows = knitter.rows / pattern.rows;
    const was = ribRaglanCounts(old);
    const off = (count: number, printed: number) => (count - printed * stitches) / knitter.sts * 4;
    const depthOff = (rounds: number) => (rounds - was.yokeRounds * rows) / knitter.rows * 4;

    let best: RibRaglan | null = null;
    let bestError = Infinity;
    let ranked: { value: RibRaglan; error: number } | null = null;
    const mostRepeats = Math.ceil((was.castOn * stitches + MOST_OFF * knitter.sts / 4) / RIB);
    const mostIncreases = (was.yokeRounds * rows + MOST_OFF * knitter.rows / 4) / 2;
    const mostUnderarm = old.underarm * stitches + MOST_OFF * knitter.sts / 4;
    for (let sleeveRepeats = 1; sleeveRepeats <= mostRepeats; sleeveRepeats++) {
        for (let frontRepeats = sleeveRepeats; frontRepeats <= mostRepeats; frontRepeats++) {
            const start = ribRaglanCounts({ ...old, sleeveRepeats, frontRepeats });
            if (Math.abs(off(start.castOn, was.castOn)) > MOST_OFF) continue;
            const neckError = off(start.castOn, was.castOn) ** 2 + off(start.frontStart, was.frontStart) ** 2 + off(start.sleeveStart, was.sleeveStart) ** 2;
            // Two stitches over a whole rib under the arm carry on from them.
            for (let increases = INCREASE_STEP; increases <= mostIncreases; increases += INCREASE_STEP) {
                const depth = depthOff(2 * increases);
                if (depth < -MOST_OFF) continue;
                for (let underarm = SMALLEST_UNDERARM; underarm <= mostUnderarm; underarm += RIB) {
                    const option = { ...old, sleeveRepeats, frontRepeats, increases, underarm };
                    const now = ribRaglanCounts(option);
                    const bodyOff = off(now.body, was.body);
                    const sleeveOff = off(now.sleeve, was.sleeve);
                    const underarmOff = off(underarm, old.underarm);
                    if ([bodyOff, sleeveOff, underarmOff].some(inches => Math.abs(inches) > MOST_OFF)) continue;
                    const error = neckError + bodyOff ** 2 + (2 * sleeveOff) ** 2 + (2 * depth) ** 2 + 3 * underarmOff ** 2;
                    ranked = considerCandidate(ranked, option, error);
                    if (ranked?.value === option) bestError = ranked.error;
                }
            }
            best = ranked?.value ?? null;
        }
    }
    if (!best) return null;

    const round = (count: number) => Math.max(1, Math.round(count * rows));
    const cuff = Math.max(RIB, RIB * Math.round(old.cuff * stitches / RIB));
    const sleeveRounds = round(old.sleeveRounds);
    const { decreases } = ribRaglanCounts({ ...best, cuff });
    if (decreases < 1) return null;
    // The decreases have to be finished by the end of the sleeve.
    const ideal = Math.min(Math.round(was.decreaseRounds * rows), sleeveRounds);
    let every = Math.min(Math.round(was.decreaseRounds * rows / decreases), Math.floor(sleeveRounds / decreases));
    let slower = 0;
    if (!evenly && Math.abs(ideal - decreases * every) / knitter.rows * 4 > MOST_TAPER_OFF && ideal >= 2 * decreases) {
        every = Math.floor(ideal / decreases);
        slower = ideal - decreases * every;
        // One alone isn't worth a note.
        if (slower === 1) slower = 0;
    }
    return every < 2 ? null : { ...best, cuff, every, slower, collarRounds: round(old.collarRounds), bodyRounds: round(old.bodyRounds), sleeveRounds };
}

// Numbers that are the same at any gauge or in any size: video links, the footer
// on each page, needles, "K2TOGL", "M1R", "[k2, p2]", which round it is, and
// what's worked at the raglan lines and the decreases.
const SAME_AT_ANY_GAUGE = new RegExp([
    String.raw`https?://\S+`, String.raw`No\.\s*[\d-]+`, String.raw`©\s*Hobbii\s+\d{4}`, String.raw`hobbii-pattern-sku:[\d-]+`,
    String.raw`\d+(?:\.\d+)?\s*mm(?:\s*/\s*US\s*\d+(?:\.\d+)?)?`, String.raw`\bK2tog[LR]?\b`, String.raw`\bM1[LR]\b`, String.raw`\b[kp][12]\b`,
    String.raw`\bRound\s+\d+(?=\s*(?:\(increase\s+round\))?\s*:|\.)`, String.raw`\b8\s+st(?:itche)?s\s+(?:increased|in\s+total)\b`, String.raw`\b2\s+raglan\s+sts\b`,
    String.raw`\b2\s+sts\s+decreased\b`, String.raw`\bto\s+last\s+2\s+sts\b`, String.raw`\b4\s+times\s+longer\b`,
].join("|"), "gi");

interface ReadSize {
    old: RibRaglan;
    // Each printed number with how to work out its replacement.
    lines: Array<[Printed, (r: RibRaglan, c: ReturnType<typeof ribRaglanCounts>) => number]>;
    everyOffset: number;
    start: number;
    end: number;
}

// One size's numbers, or null if they aren't all there or don't add up.
function readSize(context: MatchContext, position: number): ReadSize | null {
    const { patternText, slots } = context;
    const { totalSizes } = context.resolved!;
    const lists: Array<{ start: number; end: number }> = [];
    const lines: ReadSize["lines"] = [];
    let at = 0;
    // The end of the next place a phrase is found. They're read in order.
    const find = (phrase: string): number | null => {
        const regex = new RegExp(phrase.replaceAll(" ", String.raw`\s+`) + String.raw`\s*(?=\d)`, "gi");
        regex.lastIndex = at;
        const match = regex.exec(patternText);
        return match && (at = match.index + match[0].length);
    };
    const add = (offset: number, count: ReadSize["lines"][number][1]): number => {
        const value = parseInt(patternText.slice(offset), 10);
        lines.push([{ value, offset }, count]);
        return value;
    };
    // This size's number in the list after a phrase, or NaN.
    const list = (phrase: string, count: ReadSize["lines"][number][1]): number => {
        const start = find(phrase);
        if (start === null) return NaN;
        const own = [...slots].find(([, slot]) => slot.listStart === start && slot.length === totalSizes && slot.slot === position);
        if (!own) return NaN;
        lists.push({ start, end: own[1].listEnd });
        return add(own[0], count);
    };
    const one = (phrase: string, count: ReadSize["lines"][number][1]): number => {
        const offset = find(phrase);
        return offset === null ? NaN : add(offset, count);
    };

    const castOn = list(String.raw`rib stitch pattern \(k2, p2\)\. CO`, (_, c) => c.castOn);
    const start = lists[0]?.start;
    if (start === undefined) return null;
    const collarRounds = one("continue in rib stitch pattern until", r => r.collarRounds);
    // Rounds 1-5 are written out, with the sleeves and the front and back in turn.
    const repeats: number[][] = [];
    for (let round = 1; round <= 5; round++) {
        const found: number[] = [];
        for (let section = 0; section < 4; section++) {
            // By round 4 each section is a whole rib longer.
            const longer = round >= 4 ? 1 : 0;
            const phrase = (section === 0 ? String.raw`round ${round}(?: \(increase round\))?:(?:(?!round \d)[^[])*` : String.raw`[^[:]*`) + String.raw`\[k2, p2\]`;
            found.push(list(phrase, section % 2 ? r => r.frontRepeats + longer : r => r.sleeveRepeats + longer));
        }
        repeats.push(found);
    }
    const yokeRounds = list("continue in rib stitch pattern until", (_, c) => c.yokeRounds);
    const fronts = [list("the stitch distribution:", (_, c) => c.front)];
    const held = [list("sts on the front panel, 2 raglan sts,", (_, c) => c.held)];
    fronts.push(list("sts on the left sleeve, 2 raglan sts,", (_, c) => c.front));
    held.push(list("sts on the back panel, 2 raglan sts, and", (_, c) => c.held));
    held.push(list(String.raw`\(k2, p2\)\. place`, (_, c) => c.held));
    const underarms = [list(String.raw`sleeve sts on scrap yarn on both sides\. add the raglan sts to the body\. CO`, r => r.underarm)];
    const body = list("the stitch distribution:", (_, c) => c.body);
    const bodyRounds = list("work in rib stitch pattern straight until", r => r.bodyRounds);
    held.push(list(String.raw`\(k2, p2\)\. place`, (_, c) => c.held));
    underarms.push(list("sleeve sts from the holder back onto the needle and pick up the same", r => r.underarm));
    const sleeve = list("the stitch distribution:", (_, c) => c.sleeve);
    // "Sizes 1 (2) 3 (4) – (-) – (-) only Rounds 1–4:", the plain rounds before
    // the first decrease. The sizes are numbered, so they're found by name.
    let plainRounds = NaN;
    const groups: Array<{ start: number; end: number }> = [];
    for (const group of patternText.slice(at).matchAll(/\bSizes\s+([\d\s()–-]+?)\s+only\s+Rounds\s+1\s*[–-]\s*(\d+)(?=\s*:)/gid)) {
        groups.push({ start: at + group.index, end: at + group.index + group[0].length });
        if ((group[1]!.match(/\d+/g) ?? []).map(Number).includes(position)) plainRounds = Number.isNaN(plainRounds) ? add(at + group.indices![2]![0], r => r.every - 1) : Infinity;
    }
    const decreaseRounds = list(String.raw`continue in rib stitch pattern \(k2, p2\) until`, (_, c) => c.decreaseRounds);
    const every = list("work the decreases with k2togL and k2togR in every", r => r.every);
    const everyOffset = lines.at(-1)?.[0].offset;
    const cuff = list("the stitch distribution:", r => r.cuff);
    const sleeveRounds = list(String.raw`continue in rib stitch pattern \(k2, p2\) straight, without decreases, until`, r => r.sleeveRounds);
    if (lines.some(([{ value }]) => !Number.isInteger(value)) || [castOn, collarRounds, yokeRounds, body, bodyRounds, sleeve, plainRounds, decreaseRounds, every, cuff, sleeveRounds].some(n => !Number.isInteger(n))) return null;

    const [sleeveRepeats, frontRepeats] = repeats[0] as [number, number];
    const old: RibRaglan = {
        sleeveRepeats, frontRepeats, increases: yokeRounds / 2, underarm: underarms[0]!, cuff, collarRounds, bodyRounds, sleeveRounds,
        // Size 4 says every 5th round, but its 30 decreases end at round 120.
        every: decreaseRounds / ((sleeve - cuff) / 2), slower: 0,
    };
    const was = ribRaglanCounts(old);
    const addsUp = Number.isInteger(old.every) && old.every >= 2 && yokeRounds % (2 * INCREASE_STEP) === 0 && old.underarm % RIB === 2 && cuff % RIB === 0
        && castOn === was.castOn && body === was.body && sleeve === was.sleeve && decreaseRounds <= sleeveRounds
        && plainRounds === every - 1 && Math.abs(every - old.every) <= 1
        && fronts.every(n => n === was.front) && held.every(n => n === was.held) && underarms.every(n => n === old.underarm)
        // Rounds 4 and 5 are printed a repeat short, which is put right.
        && repeats.every((round, i) => round.every((n, section) => {
            const first = section % 2 ? frontRepeats : sleeveRepeats;
            return n === first || (i >= 3 && n === first + 1);
        }));
    if (!addsUp) return null;

    // Any other number between the cast-on and the last round has to be one that
    // stays, or there's something here that wasn't read.
    const end = lists.at(-1)!.end;
    const rest = [...patternText.slice(start, end)];
    for (const read of [...lists, ...groups]) rest.fill(" ", read.start - start, read.end - start);
    const collarOffset = lines[1]![0].offset;
    rest.fill(" ", collarOffset - start, collarOffset - start + String(collarRounds).length);
    return /\d/.test(rest.join("").replace(SAME_AT_ANY_GAUGE, " ")) ? null : { old, lines, everyOffset: everyOffset!, start, end };
}

export function readRibRaglan(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { position, totalSizes } = context.resolved!;
    const found = readSize(context, position);
    if (!found) return null;
    // Every size has to add up, or this isn't what was read.
    for (let other = 1; other <= totalSizes; other++) if (!readSize(context, other)) return null;
    const { old, lines, everyOffset, start, end } = found;
    const fresh = rescaleRibRaglan(old, pattern, knitter, context.keepAllRows);
    if (!fresh) return null;
    const was = ribRaglanCounts(old);
    const now = ribRaglanCounts(fresh);
    const placements = new Placements();
    for (const [printed, count] of lines) placements.add(printed, printed.value, count(fresh, now));
    const notes: YokeNote[] = fresh.slower > 0 ? [{ offset: everyOffset, text: `work the last ${fresh.slower} decreases every ${ordinal(fresh.every + 1)} round`, needed: true }] : [];
    const placed = result(placements, [[was.castOn, now.castOn], [was.body, now.body], [was.sleeve, now.sleeve], [old.cuff, fresh.cuff]], notes);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}
