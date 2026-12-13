import type { MatchContext } from "./matchRules.js";
import { Placements, readPhrase, result, type Gauge, type Printed, type YokeResult } from "./placements.js";
import { rescaleCount } from "./rescale.js";

// Tops worked in the round from the hem and split in half under the arms, like
// the Maddy Top. The two halves have to make up the body, each one has to fit
// the stitch pattern, and the edging is picked up from the same stitches, so
// they're all worked out from one half. Read from the text in every size; a
// pattern that doesn't add up this way is left to the general rules.

// A part's length: the rows written out before the ones it repeats, how many are
// repeated, and how many times in all.
export interface RepeatedRows {
    before: number;
    repeated: number;
    times: number;
}

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

// Only the repeats can change, so they make up the rest of the length.
export function rescaleTimes({ before, repeated, times }: RepeatedRows, pattern: Gauge, knitter: Gauge): number {
    const rows = (before + repeated * times) * knitter.rows / pattern.rows;
    return Math.max(1, Math.round((rows - before) / repeated));
}

// The number for every size in the list a number is from.
function everySize(context: MatchContext, printed: Printed): number[] {
    const slot = context.slots.get(printed.offset)!;
    return [...context.patternText.slice(slot.listStart, slot.listEnd).matchAll(/\d+/g)].map(m => Number(m[0]));
}

const isSame = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

// "Place a marker after the 56th, 60th, 68th ... and 108th sts", which prints a
// stitch for each size without brackets.
function readMarker(context: MatchContext, halves: number[]): Printed | null {
    for (const match of context.patternText.matchAll(/\bafter\s+the\s+((?:\d+(?:st|nd|rd|th)[\s,]+(?:and\s+)?)+)(?:sts?|stitch(?:es)?)\b/gi)) {
        const start = match.index + match[0].indexOf(match[1]!);
        const numbers = [...match[1]!.matchAll(/\d+/g)].map(m => ({ value: Number(m[0]), offset: start + m.index }));
        if (isSame(numbers.map(n => n.value), halves)) return numbers[context.resolved!.position - 1]!;
    }
    return null;
}

// "Repeat from round 5 to round 8 a total of 16 (16) 17 ... times", with rounds
// numbered from the start of the part.
function readRepeats(context: MatchContext, from: number, to: number): { rows: RepeatedRows; printed: Printed } | null {
    const part = context.patternText.slice(from, to);
    const match = /\brepeat\s+from\s+(?:round|row)\s+(\d+)\s+to\s+(?:round|row)\s+(\d+)\s+a\s+total\s+of\s+(?=\d)/i.exec(part);
    if (!match) return null;
    const listStart = from + match.index + match[0].length;
    const { position, totalSizes } = context.resolved!;
    const offset = [...context.slots].find(([, slot]) => slot.listStart === listStart && slot.length === totalSizes && slot.slot === position)?.[0];
    const before = Number(match[1]) - 1;
    const repeated = Number(match[2]) - before;
    if (offset === undefined || !(repeated > 0)) return null;
    const times = Number(/^\d+/.exec(context.patternText.slice(offset))![0]);
    return { rows: { before, repeated, times }, printed: { value: times, offset } };
}

export function readSplitBody(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const [castOn] = readPhrase(context, "cast on #sts")[0] ?? [];
    const [half] = readPhrase(context, "place the #back sts")[0] ?? [];
    if (!castOn || !half || half.offset < castOn.offset) return null;
    const halves = everySize(context, half);
    if (halves.length !== context.resolved!.totalSizes || !isSame(everySize(context, castOn), halves.map(n => 2 * n))) return null;

    const marker = readMarker(context, halves);
    const front = readPhrase(context, "there are now #sts").map(([p]) => p!).find(p => p.offset > half.offset);
    const pickUp = readPhrase(context, "pick up and knit #sts").map(([p]) => p!).find(p => p.offset > half.offset);
    // The edging's own repeat: "*P 6 (7) 7 ..., k1*".
    const [ribs] = readPhrase(context, String.raw`\*\s*p #, k1\*`)[0] ?? [];
    if (!marker || !front || !pickUp || !ribs) return null;
    if (!isSame(everySize(context, pickUp), everySize(context, castOn))) return null;
    // The decreases are written out, so there are as many for every size.
    const decreased = half.value - front.value;
    if (!(decreased >= 0) || !isSame(everySize(context, front), halves.map(n => n - decreased))) return null;

    const bodyRows = readRepeats(context, castOn.offset, half.offset);
    const frontRows = readRepeats(context, front.offset, pickUp.offset);
    if (!bodyRows || !frontRows) return null;

    // What every size's half is a multiple of is what the stitch pattern needs.
    const newHalf = rescaleCount(pattern.sts, knitter.sts, half.value, halves.reduce(gcd), "half", "stitches");
    const body = 2 * newHalf;
    // Picked-up stitches can be a few more or less than there are to pick up from.
    const edging = ribs.value + 1;
    const newPickUp = edging * Math.round(body / edging);

    const placements = new Placements();
    placements.add(castOn, castOn.value, body);
    placements.add(bodyRows.printed, bodyRows.rows.times, rescaleTimes(bodyRows.rows, pattern, knitter));
    placements.add(marker, half.value, newHalf);
    placements.add(half, half.value, newHalf);
    placements.add(front, front.value, newHalf - decreased);
    placements.add(frontRows.printed, frontRows.rows.times, rescaleTimes(frontRows.rows, pattern, knitter));
    placements.add(pickUp, castOn.value, newPickUp);
    return result(placements, [[castOn.value, body], [half.value, newHalf], [front.value, newHalf - decreased]]);
}
