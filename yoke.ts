import { isAcceptableMatch, type MatchContext } from "./matchRules.js";
import { rescaleCount } from "./rescale.js";

// Top-down raglan yokes: cast on, increase eight stitches every second round,
// then split the round into a body and two sleeves. All of it depends on the
// cast-on and the number of increase rounds, so rescaling the numbers one at a
// time gives a yoke the increases can't reach and a split that doesn't add up.
//
// The numbers are small, close together and often the same as each other, so
// they're read and stamped by position rather than searched for by value.
// Covers Tin Can Knits' FLAX up to adult L and the Step by Step Sweater. A yoke
// whose printed numbers don't add up this way is left to the general rules.

export interface Gauge {
    sts: number;
    rows: number;
}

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
export function rescaleYoke(yoke: Yoke, pattern: Gauge, knitter: Gauge, smallestSleeve = 1): Yoke | null {
    if (!(pattern.sts > 0 && knitter.sts > 0)) return null;
    const ratio = knitter.sts / pattern.sts;
    const start = rescaleCount(pattern.sts, knitter.sts, yoke.start, 4, "yoke", "stitches");
    const underarm = rescaleCount(pattern.sts, knitter.sts, yoke.underarm, 2, "yoke", "underarm");
    const rounds = Math.round((yoke.total * ratio - start) / PER_ROUND);
    if (rounds < 1) return null;

    const half = (start - yoke.seam) / 2;
    let best: Yoke | null = null;
    let bestError = Infinity;
    for (let sleeveStart = yoke.sleeveStart % 2 || 2; sleeveStart < half; sleeveStart += 2) {
        if (sleeveStart < smallestSleeve) continue;
        const option = build(sleeveStart, half - sleeveStart, rounds, yoke.seam, underarm);
        const error = Math.abs(option.sleeve - yoke.sleeve * ratio) + Math.abs(option.front - yoke.front * ratio);
        if (error < bestError) [best, bestError] = [option, error];
    }
    return best;
}

// Decrease rounds from a sleeve to the cuff nearest its ideal size, and how
// many rounds apart. Halfway goes to the roomier cuff.
export function rescaleSleeve(arm: number, newArm: number, decreases: number, every: number, pattern: Gauge, knitter: Gauge): { decreases: number; every: number; cuff: number } {
    const idealCuff = (arm - 2 * decreases) * knitter.sts / pattern.sts;
    const newDecreases = Math.max(1, Math.ceil((newArm - idealCuff) / 2 - 0.5));
    const rounds = decreases * every * knitter.rows / pattern.rows;
    return { decreases: newDecreases, every: Math.max(2, Math.round(rounds / newDecreases)), cuff: newArm - 2 * newDecreases };
}

// A number at a known place on the page, and what replaces it.
export interface PlacedCount {
    offset: number;
    from: number;
    to: number;
}

interface Printed {
    value: number;
    offset: number;
}

const LIST = String.raw`(\d+(?:[\s,()]+\d+)+\)?)`;

// Every match of a phrase, as the knitter's number from each of its size lists.
// "#" stands for a list, and a space for any white space. Matches with a list
// that doesn't cover the knitter's size are skipped.
function readPhrase(context: MatchContext, phrase: string): Printed[][] {
    const source = phrase.replaceAll(" ", String.raw`\s+`).replaceAll("#", String.raw`\s*${LIST}\s*`);
    const matches: Printed[][] = [];
    for (const match of context.patternText.matchAll(new RegExp(source, "dgi"))) {
        const printed = match.indices!.slice(1).map(group => group && knittersNumber(context, group[0], group[1]));
        if (printed.every(p => p)) matches.push(printed as Printed[]);
    }
    return matches;
}

function knittersNumber(context: MatchContext, start: number, end: number): Printed | null {
    for (const m of context.patternText.slice(start, end).matchAll(/\d+/g)) {
        if (isAcceptableMatch(context, start + m.index, m[0], "listed")) return { value: Number(m[0]), offset: start + m.index };
    }
    return null;
}

// Something to tell the knitter that no printed number can say, shown by the
// number at `offset`.
export interface YokeNote {
    offset: number;
    text: string;
}

// Fewer than this is too little depth to matter.
const FEWEST_PLAIN_ROUNDS = 2;

// The stitches decide how many increase rounds there are, so a knitter with
// more rows to the inch finishes them before the yoke is deep enough. This is
// how many plain rounds make up the difference, or 0.
export function plainRoundsToAdd(rows: number, newRows: number, pattern: Gauge, knitter: Gauge): number {
    const missing = Math.round(rows * knitter.rows / pattern.rows - newRows);
    return missing >= FEWEST_PLAIN_ROUNDS ? missing : 0;
}

export interface YokeResult {
    placed: PlacedCount[];
    notes: YokeNote[];
    // New counts for the sections that sit on one of the yoke's totals.
    counts: Map<number, number>;
}

// Collects replacements, refusing the lot if a number isn't what the pattern's
// own arithmetic says it should be.
class Placements {
    readonly placed: PlacedCount[] = [];
    ok = true;
    add(printed: Printed | undefined, expected: number, to: number): void {
        if (!printed || printed.value !== expected || !(to > 0)) this.ok = false;
        else this.placed.push({ offset: printed.offset, from: expected, to });
    }
}

function result(placements: Placements, pairs: Array<[number, number]>, notes: YokeNote[] = []): YokeResult | null {
    if (!placements.ok) return null;
    const counts = new Map<number, number>();
    const conflicting = new Set<number>();
    for (const [from, to] of pairs) {
        if (counts.has(from) && counts.get(from) !== to) conflicting.add(from);
        counts.set(from, to);
    }
    conflicting.forEach(from => counts.delete(from));
    return { placed: placements.placed, notes, counts };
}

// Step by Step: "k 11 (13, 15), place marker, k2, place marker, k 6 (4, 2), ..."
function readMarkedYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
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
    const fresh = rescaleYoke(yoke, pattern, knitter);
    if (!fresh || fresh.frontStart % 2 || yoke.frontStart % 2) return null;

    const p = new Placements();
    p.add(castOn[0], yoke.start, fresh.start);
    [0, 4].forEach(i => p.add(setup[i], yoke.frontStart / 2, fresh.frontStart / 2));
    [1, 3].forEach(i => p.add(setup[i], yoke.sleeveStart, fresh.sleeveStart));
    p.add(setup[2], yoke.frontStart, fresh.frontStart);
    p.add(plain[1], 2 * yoke.rounds, 2 * fresh.rounds);
    // With the short-row neck, its own increase rows replace some rounds.
    for (const [repeat] of everyRepeat) p.add(repeat, repeat!.value, fresh.rounds - (yoke.rounds - repeat!.value));
    p.add(total[0], yoke.total, fresh.total);
    for (const [sleeve] of held) p.add(sleeve, yoke.sleeve, fresh.sleeve);
    for (const [underarm] of underarms) p.add(underarm, yoke.underarm, fresh.underarm);
    p.add(body[0], yoke.body, fresh.body);
    p.add(transfer[0], yoke.sleeve, fresh.sleeve);
    p.add(pickUp[0], yoke.underarm, fresh.underarm);
    const sleeve = rescaleSleeve(yoke.arm, fresh.arm, decreases[0]!.value, every[0]!.value, pattern, knitter);
    p.add(every[0], every[0]!.value, sleeve.every);
    p.add(decreases[0], decreases[0]!.value, sleeve.decreases);
    // FLAX needs no note: it says to work on until the yoke measures enough.
    const plainRounds = plainRoundsToAdd(2 * yoke.rounds, 2 * fresh.rounds, pattern, knitter);
    const notes = plainRounds ? [{ offset: total[0]!.offset, text: `+ ${plainRounds} plain rounds before dividing` }] : [];
    return result(p, [[yoke.start, fresh.start], [yoke.total, fresh.total], [yoke.body, fresh.body], [yoke.sleeve, fresh.sleeve]], notes);
}

// FLAX: "[k2, p8 (8, 10), k2, PM, k22 (26, 28), PM] twice", with a purled panel
// down the middle of each sleeve.
function readPanelYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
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
    const fresh = rescaleYoke(yoke, pattern, knitter, edges + 2);
    if (!fresh) return null;
    const newCastOn = rescaleCount(pattern.sts, knitter.sts, castOn[0]!.value, 2, "neckline", "stitches");

    const p = new Placements();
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
    return result(p, [
        [castOn[0]!.value, newCastOn], [yoke.start, fresh.start], [yoke.total, fresh.total], [yoke.sleeve, fresh.sleeve],
        [yoke.body, fresh.body], [yoke.arm, fresh.arm], ...cuffs,
    ]);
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

// Counts that have to agree before a size is read off them.
const FEWEST_AGREEING = 3;

// Where the knitter's size sits in the pattern's lists when its name isn't one
// of the pattern's (an "S" knitting sizes A to G). The parser still picked one,
// so its counts all sit in the same place: 72, 272 and 180 are each third of
// seven. Null unless one place clearly wins.
function sizeFromCounts(context: MatchContext, counts: number[]): { position: number; totalSizes: number } | null {
    const tally = new Map<string, Set<number>>();
    for (const [offset, { slot, length }] of context.slots) {
        const value = Number(/^\d+/.exec(context.patternText.slice(offset, offset + 6))?.[0]);
        if (!counts.includes(value)) continue;
        const key = `${slot}/${length}`;
        tally.set(key, (tally.get(key) ?? new Set()).add(value));
    }
    const [best, second] = [...tally].sort((a, b) => b[1].size - a[1].size);
    if (!best || best[1].size < FEWEST_AGREEING || best[1].size === second?.[1].size) return null;
    const [position, totalSizes] = best[0].split("/").map(Number) as [number, number];
    return { position, totalSizes };
}

// The yoke's new numbers, or null for any other pattern. `counts` are the
// stitch counts the parser read for the knitter's size.
export function findYoke(context: MatchContext, counts: number[], pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!(pattern.sts > 0 && pattern.rows > 0 && knitter.sts > 0 && knitter.rows > 0)) return null;
    const size = context.resolved ?? sizeFromCounts(context, counts);
    if (!size) return null;
    const sized = { ...context, resolved: { ...context.resolved, ...size } as MatchContext["resolved"] };
    return readMarkedYoke(sized, pattern, knitter) ?? readPanelYoke(sized, pattern, knitter);
}
