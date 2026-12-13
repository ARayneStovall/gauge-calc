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

// "[k1, p1] around": the stitches in one repeat of each rib, all together.
function readRib(text: string): number {
    const ribs = [...text.matchAll(/\[\s*[kp]\s*(\d+)\s*,\s*[kp]\s*(\d+)\s*\]\s*around/gi)].map(m => Number(m[1]) + Number(m[2]));
    return ribs.filter(n => n > 0).reduce((all, n) => all * n / divisor(all, n), 1);
}

export function readHatCrown(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const { patternText, slots } = context;
    const plain = readNumber(context, String.raw`\[k1, k2tog, k(\d+), ssk, PM\] around`);
    const left = readNumber(context, String.raw`\[SM, k1, k2tog, knit to 2 sts before marker, ssk\] around[\s\S]*? repeat rounds 1 (?:&|and) 2 until (\d+) sts remain`);
    if (!plain || !left || left.offset < plain.offset) return null;
    // The last cast-on before the crown, in case there's a swatch.
    const castOns = [...patternText.slice(0, plain.offset).matchAll(/\b(?:CO|cast\s+on)\s+(\d+)\s+(?:sts|stitches)\b/dgi)];
    const group = castOns.at(-1)?.indices?.[1];
    if (!group) return null;
    const castOn: Printed = { value: Number(patternText.slice(...group)), offset: group[0] };
    if ([castOn, plain, left].some(printed => slots.has(printed.offset))) return null;

    const old = crownFor(castOn.value, castOn.value / (plain.value + FEWEST_TO_DECREASE));
    if (!old || !Number.isInteger(old.sections)) return null;
    const crown = patternText.slice(plain.offset, left.offset);
    const decreased = [...crown.matchAll(/\((\d+)\s+sts\s+dec\)/gi)].map(m => Number(m[1]));
    if (decreased.length === 0 || decreased.some(n => n !== PER_SECTION * old.sections)) return null;

    // Both the rib and the crown have to fit the cast-on.
    const rib = readRib(patternText.slice(castOn.offset, plain.offset));
    const multiple = rib * old.sections / divisor(rib, old.sections);
    if (castOn.value % multiple !== 0) return null;
    const fresh = crownFor(rescaleCount(pattern.sts, knitter.sts, castOn.value, multiple, "hat", "stitches"), old.sections);
    if (!fresh) return null;

    const placements = new Placements();
    placements.add(castOn, old.castOn, fresh.castOn);
    placements.add(plain, old.plain, fresh.plain);
    placements.add(left, old.left, fresh.left);
    // "Thread through the remaining 12 stitches."
    const rest = patternText.slice(left.offset);
    const again = /\bremaining\s+(\d+)\s+(?:sts|stitches)\b/di.exec(rest)?.indices?.[1];
    if (again) placements.add({ value: Number(rest.slice(...again)), offset: left.offset + again[0] }, old.left, fresh.left);

    const placed = result(placements, [[old.castOn, fresh.castOn], [old.left, fresh.left]]);
    // Everything else from the cast-on to the end stays as it is.
    const end = left.offset + (again ? again[1] : String(left.value).length);
    return placed && { ...placed, settled: [{ start: castOn.offset, end }] };
}
