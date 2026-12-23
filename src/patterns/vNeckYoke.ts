import type { MatchContext } from "../rules/matchRules.js";
import { Placements, plainRoundsToAdd, readNumber, readPhrase, result, type Gauge, type Printed, type YokeResult } from "./placements.js";
import { rescaleCount } from "../rules/rescale.js";

// Top-down V-neck sweaters with a yoke in three parts: the fronts and back grow
// every row, then only the sleeves do, then the V is joined and everything
// grows. Covers the Hazy Whisper Sweater. Every count after the cast-on follows
// from these few, so only they are rescaled and the rest are worked out again.
//
// Why this stays its own reader: the shared raglan reader works from an increase
// round that adds 8 a time, and this yoke grows in three parts that aren't that.
// With this reader off, every dataset run for its pattern loses stamps (570 fewer
// across 12 runs, compared at four gauges).

export interface VNeck {
    // Cast on between the neck edges, which are two stitches each.
    shoulder: number;
    back: number;
    // Rows or rounds in each part.
    first: number;
    second: number;
    third: number;
    underarm: number;
}

const EDGE = 2;
// The first part starts growing on row 3, and the V-neck on row 5, then every
// fourth row.
const PLAIN_ROWS = 2;
const FIRST_NECK_ROW = 5;
const NECK_EVERY = 4;

const neckIncreases = (rows: number) => Math.max(0, Math.floor((rows - FIRST_NECK_ROW) / NECK_EVERY) + 1);

export function vNeckCounts(y: VNeck) {
    const grown = y.first - PLAIN_ROWS;
    const backFirst = y.back + 2 * grown;
    const front = EDGE + grown + neckIncreases(y.first + y.second);
    const sleeve = y.shoulder + y.second;
    const backThird = backFirst + y.third;
    const sleeveThird = sleeve + y.third;
    return {
        castOn: 2 * EDGE + 2 * y.shoulder + y.back,
        backFirst, frontFirst: EDGE + grown + neckIncreases(y.first), front, sleeve, backThird, sleeveThird,
        // The pattern counts the two edge stitches in with the increases.
        neckStitches: EDGE + neckIncreases(y.first + y.second),
        body: 2 * (backThird + y.underarm),
        arm: sleeveThird + y.underarm,
        depth: y.first + y.second + y.third,
        // The two fronts make up the back once the V is joined.
        isJoined: 2 * front === backFirst,
    };
}

// The whole numbers near `ideal` that are odd or even like `original`.
function near(ideal: number, original: number, steps: number, smallest: number): number[] {
    const middle = original % 2 + 2 * Math.round((ideal - original % 2) / 2);
    return Array.from({ length: 2 * steps + 1 }, (_, i) => middle + 2 * (i - steps)).filter(n => n >= smallest);
}

// The counts whose sizes come out closest to the pattern's. Each stays odd or
// even, which keeps the hem even for its k1, p1 rib and the cuff odd for the
// p2tog that starts it. `fewestFirst` is how many rows the pattern writes out.
export function rescaleVNeck(old: VNeck, pattern: Gauge, knitter: Gauge, fewestFirst: number): VNeck | null {
    const sts = knitter.sts / pattern.sts;
    const rows = knitter.rows / pattern.rows;
    const was = vNeckCounts(old);
    let best: VNeck | null = null;
    let bestError = Infinity;
    for (const back of near(old.back * sts, old.back, 2, 2 * EDGE + 2)) {
        // The fronts only meet the back after this many neck increases, which
        // leaves two even numbers of rows to finish them in.
        const neckRows = FIRST_NECK_ROW + NECK_EVERY * (back / 2 - EDGE - 1);
        for (const flatRows of [neckRows + 1, neckRows + 3]) {
            for (const shoulder of near(old.shoulder * sts, old.shoulder, 1, 1)) {
                for (const first of near(old.first * rows, old.first, 5, fewestFirst)) {
                    if (flatRows - first < 2) continue;
                    for (const third of near(old.third * rows, old.third, 4, 2)) {
                        for (const underarm of near(old.underarm * sts, old.underarm, 3, 2)) {
                            const option: VNeck = { shoulder, back, first, second: flatRows - first, third, underarm };
                            const now = vNeckCounts(option);
                            if (!now.isJoined) continue;
                            const off = (count: "body" | "arm" | "backThird" | "sleeveThird") => (now[count] - was[count] * sts) ** 2;
                            // How far off each is, in stitches. The chest, upper
                            // sleeve and depth matter most, and how the rows are
                            // shared out between the parts least.
                            const error = off("body") + 2 * off("arm") + off("backThird") + off("sleeveThird")
                                + 1.5 * ((now.depth / rows - was.depth) * sts) ** 2
                                + (back - old.back * sts) ** 2 + 2 * (shoulder - old.shoulder * sts) ** 2
                                + 0.2 * (first - old.first * rows) ** 2 + 0.2 * (third - old.third * rows) ** 2;
                            if (error < bestError) [best, bestError] = [option, error];
                        }
                    }
                }
            }
        }
    }
    return best;
}

export interface VNeckSleeve {
    rounds: number;
    every: number;
    cuff: number;
}

// Rounds worked before the first decrease round, besides the ones the pattern
// says to repeat: the first decrease falls on round `every`, like the rest.
const ROUNDS_BEFORE_REPEAT = 3;
const MOST_EXTRA_ROUNDS = 3;

// A sleeve decreased by two every few rounds until it's long enough. Its length
// can give a round or two to reach a better cuff.
export function rescaleVNeckSleeve(old: VNeckSleeve, newArm: number, pattern: Gauge, knitter: Gauge): VNeckSleeve | null {
    const idealRounds = rescaleCount(pattern.rows, knitter.rows, old.rounds, 1, "sleeve", "rows");
    const idealCuff = old.cuff * knitter.sts / pattern.sts;
    let best: VNeckSleeve | null = null;
    let bestError = Infinity;
    for (let extra = -MOST_EXTRA_ROUNDS; extra <= MOST_EXTRA_ROUNDS; extra++) {
        const rounds = idealRounds + extra;
        for (let every = ROUNDS_BEFORE_REPEAT + 1; every <= rounds; every++) {
            const cuff = newArm - 2 * Math.floor(rounds / every);
            const error = Math.abs(cuff - idealCuff) + 0.3 * Math.abs(extra);
            if (cuff > 0 && error < bestError) [best, bestError] = [{ rounds, every, cuff }, error];
        }
    }
    return best;
}

// "pick up 22 (26) 30 ... 46 [page footer] (52) sts under the sleeve": the list
// can be split by a page break, so it's put back together from both ends.
function readUnderarmPickUp(context: MatchContext): Printed | null {
    // Each number needs a separator before it. With an optional one, "104" could
    // be read as several numbers, and a long list that doesn't match takes
    // minutes to give up on.
    const match = /\bpick\s+up\s+(\d+(?:[\s,()]+\d+)*)(?![\d-])([^]{0,400}?)sts\s+under\s+the\s+sleeve/di.exec(context.patternText);
    if (!match) return null;
    const numbers = (text: string, start: number) => [...text.matchAll(/\d+/g)].map(m => ({ value: Number(m[0]), offset: start + m.index }));
    const tail = /(?:\s*\(\d+\))*\s*$/.exec(match[2]!)!;
    const list = [...numbers(match[1]!, match.indices![1]![0]), ...numbers(tail[0], match.indices![2]![0] + tail.index)];
    const { position, totalSizes } = context.resolved!;
    return list.length === totalSizes ? list[position - 1]! : null;
}

// Hazy Whisper: "Sl1, k1, M1R, PM, k9 (9) 11 ..., PM, M1L, k30 (30) 30 ..., M1R".
export function readVNeckYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const only = (phrase: string) => readPhrase(context, phrase)[0];
    const marker = "(?:PM|SM)";
    const shoulders = readPhrase(context, `${marker}, [kp]#, ${marker}`);
    // The back in each row written out, then the sleeves in the second part.
    const grown = readPhrase(context, "M1(?:L|RP), [kp]#, M1(?:R|LP)");
    const castOn = only("CO#sts");
    const first = only("until#rows have been worked, counting from row 1");
    const afterFirst = only("left front – #sts, left shoulder – #sts, back – #sts, right shoulder – #sts, right front – #sts");
    const second = only("until#rows have been worked from the first row of the second yoke part");
    const neck = only("until#increases have been worked separately");
    const afterSecond = only("left front – #sts, left sleeve – #sts, back – #sts, right sleeve – #sts, right front – #sts");
    const third = readNumber(context, String.raw`repeating the last 2 rounds until (\d+) rounds have been worked`);
    const afterThird = only("yoke third part: front – #sts, left sleeve – #sts, back – #sts, right sleeve – #sts");
    const underarm = only("cast on#sts under each sleeve");
    const bodyRounds = only("until#rounds have been worked, counting from the first body round");
    const body = only(String.raw`you will now have a total of#sts on your needle\.`);
    const held = only("move#sleeve stitches");
    const pickUp = readUnderarmPickUp(context);
    const arm = only(String.raw`you will now have a total of#sts on your needles\. round 2`);
    const evenRounds = only("repeat round 2 a further#times");
    const sleeveRounds = only("until#rounds have been worked, counting from the first sleeve round");
    const every = only(String.raw`decrease round every ((?:[\s,()]*\d+th)+)`);
    const cuff = only(String.raw`previously described\. you will now have a total of#sts on your needles`);
    const rowsWritten = grown.length - 1;
    if (rowsWritten < 1 || !castOn || !first || !afterFirst || !second || !neck || !afterSecond || !third || !afterThird || !underarm
        || !bodyRounds || !body || !held || !pickUp || !arm || !evenRounds || !sleeveRounds || !every || !cuff) return null;

    const old: VNeck = {
        shoulder: grown[rowsWritten]![0]!.value, back: grown[0]![0]!.value,
        first: first[0]!.value, second: second[0]!.value, third: third.value, underarm: underarm[0]!.value,
    };
    const oldSleeve: VNeckSleeve = { rounds: sleeveRounds[0]!.value, every: every[0]!.value, cuff: cuff[0]!.value };
    const fresh = rescaleVNeck(old, pattern, knitter, PLAIN_ROWS + rowsWritten);
    const was = vNeckCounts(old);
    const now = fresh && vNeckCounts(fresh);
    const sleeve = now && rescaleVNeckSleeve(oldSleeve, now.arm, pattern, knitter);
    if (!fresh || !now || !sleeve || !was.isJoined || was.arm - 2 * Math.floor(oldSleeve.rounds / oldSleeve.every) !== oldSleeve.cuff) return null;

    const p = new Placements();
    const all = (printed: Printed[], before: number[], after: number[]) => printed.forEach((n, i) => p.add(n, before[i]!, after[i]!));
    all(castOn, [was.castOn], [now.castOn]);
    for (const found of [...shoulders, grown[rowsWritten]!]) all(found, [old.shoulder], [fresh.shoulder]);
    grown.slice(0, rowsWritten).forEach((found, row) => all(found, [old.back + 2 * row], [fresh.back + 2 * row]));
    all(first, [old.first], [fresh.first]);
    const inFirst = (y: VNeck, c: typeof was) => [c.frontFirst, y.shoulder, c.backFirst, y.shoulder, c.frontFirst];
    all(afterFirst, inFirst(old, was), inFirst(fresh, now));
    all(second, [old.second], [fresh.second]);
    all(neck, [was.neckStitches], [now.neckStitches]);
    const inSecond = (c: typeof was) => [c.front, c.sleeve, c.backFirst, c.sleeve, c.front];
    all(afterSecond, inSecond(was), inSecond(now));
    p.add(third, old.third, fresh.third);
    const inThird = (c: typeof was) => [c.backThird, c.sleeveThird, c.backThird, c.sleeveThird];
    all(afterThird, inThird(was), inThird(now));
    for (const found of [underarm, [pickUp]]) all(found, [old.underarm], [fresh.underarm]);
    p.add(bodyRounds[0], bodyRounds[0]!.value, rescaleCount(pattern.rows, knitter.rows, bodyRounds[0]!.value, 1, "body", "rows"));
    all(body, [was.body], [now.body]);
    all(held, [was.sleeveThird], [now.sleeveThird]);
    all(arm, [was.arm], [now.arm]);
    all(evenRounds, [oldSleeve.every - ROUNDS_BEFORE_REPEAT], [sleeve.every - ROUNDS_BEFORE_REPEAT]);
    all(sleeveRounds, [oldSleeve.rounds], [sleeve.rounds]);
    all(every, [oldSleeve.every], [sleeve.every]);
    all(cuff, [oldSleeve.cuff], [sleeve.cuff]);

    const plainRounds = plainRoundsToAdd(was.depth, now.depth, pattern, knitter);
    const notes = plainRounds ? [{ offset: third.offset, text: `+ ${plainRounds} plain rounds before dividing` }] : [];
    const found = result(p, [[was.castOn, now.castOn], [was.body, now.body], [was.arm, now.arm], [oldSleeve.cuff, sleeve.cuff]], notes);
    return found && {
        ...found,
        settled: [{ start: castOn[0]!.offset, end: body[0]!.offset }, { start: held[0]!.offset, end: cuff[0]!.offset }],
    };
}
