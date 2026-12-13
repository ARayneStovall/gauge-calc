import type { MatchContext } from "./matchRules.js";
import { Placements, readNumber, result, type Gauge, type Printed, type YokeResult } from "./placements.js";
import { rescaleCount } from "./rescale.js";

// Hats worked up from the brim and closed with a square crown, like My Baker's
// Hat: the round is split into equal sections, and each one loses a stitch at
// either end every second round. The cast-on decides everything after it, down
// to how many stitches are left at the top. Only for patterns in one size; one
// that doesn't add up this way is left to the general rules.

// "k1, k2tog, ... ssk": a section loses two stitches at a time, and needs the
// five it takes to work that.
const PER_SECTION = 2;
const FEWEST_TO_DECREASE = 5;

export interface HatCrown {
    castOn: number;
    sections: number;
    // Plain stitches between the decreases of the set-up round.
    plain: number;
    // Left when no section can be decreased again.
    left: number;
}

// The crown a cast-on leads to, or null if its sections are too small for one
// decrease round after the set-up round.
export function crownFor(castOn: number, sections: number): HatCrown | null {
    const section = castOn / sections;
    if (!Number.isInteger(section) || section - PER_SECTION < FEWEST_TO_DECREASE) return null;
    // Odd sections end on 3 stitches and even ones on 4.
    const last = section % 2 ? FEWEST_TO_DECREASE - PER_SECTION : FEWEST_TO_DECREASE - 1;
    return { castOn, sections, plain: section - FEWEST_TO_DECREASE, left: sections * last };
}

const divisor = (a: number, b: number): number => b ? divisor(b, a % b) : a;

const RIB = String.raw`\b(?:knit|purl|k|p)\s*\d+(?:[\s,]*(?:knit|purl|k|p)\s*\d+)+`;
const FEW_STITCHES = 5;
// Furthest the hat may end up from the pattern's size, in inches around. Past
// this, the rib and the crown have too little in common.
const MOST_OFF = 1;

// "[k1, p1] around", "*k2, p2*", "2x2 rib": how many stitches the brim and body
// repeat over, all together. 1 for plain knitting, or null for a repeat that
// isn't a rib and can't be read.
export function readRib(text: string): number | null {
    const repeats = [...text.matchAll(/\[([^\]]*)\]|\*([^*]*)\*/g)].map(m => (m[1] ?? m[2])!.trim());
    if (repeats.some(repeat => !new RegExp(`^${RIB}$`, "i").test(repeat))) return null;
    const ribs = [
        ...[...text.matchAll(new RegExp(RIB, "gi"))].map(m => [...m[0].matchAll(/\d+/g)].reduce((sum, n) => sum + Number(n[0]), 0)),
        ...[...text.matchAll(/(\d+)\s*x\s*(\d+)\s*rib/gi)].map(m => Number(m[1]) + Number(m[2])),
    ].filter(n => n > 0);
    if (ribs.length === 0 && /\brib|\bpurl|\bp\s*\d|\*|\[/i.test(text)) return null;
    return ribs.reduce((all, n) => all * n / divisor(all, n), 1);
}

const CAST_ON = String.raw`\b(?:CO|cast\s+on)\s+(\d+)\s+(?:sts|stitches)\b`;

// "(84 sts)", "84 stitches remain", "(84)": stitch totals in part of the text.
// Not the few in "knit to 2 sts before marker", or how many a round takes off.
function readTotals(text: string, from: number, to: number): Printed[] {
    const totals: Printed[] = [];
    for (const match of text.slice(from, to).matchAll(/(?<![\d.])(\d+)\s*(?:total\s+)?(?:sts?|stitch(?:es)?)\b(?!\s+dec)|\(\s*(\d+)\s*\)/dgi)) {
        const [start, end] = (match.indices![1] ?? match.indices![2])!;
        const value = Number(text.slice(from + start, from + end));
        if (value > FEW_STITCHES) totals.push({ value, offset: from + start });
    }
    return totals;
}

export function readHatCrown(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { patternText, slots } = context;
    if (!(pattern.sts > 0 && knitter.sts > 0)) return null;
    const plain = readNumber(context, String.raw`\[k1, k2tog, k(\d+), ssk, PM\] around`);
    const secondRound = /\[SM,\s+k1,\s+k2tog,\s+knit\s+to\s+2\s+sts\s+before\s+marker,\s+ssk\]\s+around/i.exec(patternText);
    const left = readNumber(context, String.raw`\[SM, k1, k2tog, knit to 2 sts before marker, ssk\] around[\s\S]*? repeat rounds 1 (?:&|and) 2 until (\d+) sts remain`);
    if (!plain || !secondRound || !left || secondRound.index < plain.offset) return null;
    // The last cast-on before the crown, in case there's a swatch.
    const group = [...patternText.slice(0, plain.offset).matchAll(new RegExp(CAST_ON, "dgi"))].at(-1)?.indices?.[1];
    if (!group) return null;
    const castOn: Printed = { value: Number(patternText.slice(...group)), offset: group[0] };

    const old = crownFor(castOn.value, castOn.value / (plain.value + FEWEST_TO_DECREASE));
    if (!old || !Number.isInteger(old.sections)) return null;
    const decreased = [...patternText.slice(plain.offset, left.offset).matchAll(/(\d+)\s+(?:sts|stitches)\s+dec/gi)].map(m => Number(m[1]));
    if (decreased.some(n => n !== PER_SECTION * old.sections)) return null;

    // Both the rib and the crown have to fit the cast-on.
    const setUp = patternText.lastIndexOf("[", plain.offset);
    const rib = readRib(patternText.slice(group[1], setUp));
    if (rib === null) return null;
    const multiple = rib * old.sections / divisor(rib, old.sections);
    if (castOn.value % multiple !== 0) return null;
    const fresh = crownFor(rescaleCount(pattern.sts, knitter.sts, castOn.value, multiple, "hat", "stitches"), old.sections);
    if (!fresh || Math.abs(fresh.castOn - castOn.value * knitter.sts / pattern.sts) / knitter.sts * 4 > MOST_OFF) return null;

    const placements = new Placements();
    placements.add(castOn, old.castOn, fresh.castOn);
    placements.add(plain, old.plain, fresh.plain);
    placements.add(left, old.left, fresh.left);
    // Totals along the way: the cast-on up to the crown, then less a decrease
    // round each time. One that's none of those means this isn't what was read.
    const afterRounds = (crown: HatCrown, rounds: number) => crown.castOn - rounds * PER_SECTION * crown.sections;
    [[group[1], setUp], [plain.offset, secondRound.index], [secondRound.index, left.offset]].forEach(([from, to], rounds) => {
        for (const total of readTotals(patternText, from!, to!)) placements.add(total, afterRounds(old, rounds), afterRounds(fresh, rounds));
    });
    // "Thread through the remaining 12 stitches", before any other piece. The
    // first mention is the hat's, with or without the number.
    const restStart = left.offset + String(left.value).length;
    const nextCastOn = new RegExp(CAST_ON, "i").exec(patternText.slice(restStart));
    const rest = patternText.slice(restStart, nextCastOn ? restStart + nextCastOn.index : undefined);
    [...rest.matchAll(/\bremaining\s+(?:(\d+)\s+)?(?:sts|stitches)\b|(\d+)\s+remaining\s+(?:sts|stitches)\b/dgi)].forEach((mention, i) => {
        const at = mention.indices![1] ?? mention.indices![2];
        if (!at) return;
        const printed = { value: Number(rest.slice(...at)), offset: restStart + at[0] };
        if (i === 0 || printed.value === old.left) placements.add(printed, old.left, fresh.left);
    });
    if (placements.placed.some(count => slots.has(count.offset))) return null;

    const placed = result(placements, [[old.castOn, fresh.castOn], [old.left, fresh.left]]);
    // The rest of the crown stays as it is. The brim and body can have rows to
    // rescale, so those are left to the general rules.
    return placed && { ...placed, settled: [{ start: setUp, end: restStart }] };
}
