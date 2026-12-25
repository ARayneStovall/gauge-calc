// Converts a section's stitch/row count from the pattern's stated gauge to
// the knitter's actual gauge, preserving the physical size the section knits
// up to. ptrnCnt/knitterCnt are stitches (or rows) per 4in; numStsPtrn is the
// count as printed in the pattern for this section.
export function rescaleCount(ptrnCnt: number, knitterCnt: number, numStsPtrn: number, repeatMultiple: number, sectionName: string, type: string) {
    // A gauge the pattern or the knitter didn't give can't be converted.
    if (!(ptrnCnt > 0 && knitterCnt > 0)) return 0;
    var ptrnStsPerIn = ptrnCnt / 4;
    var knitterStsPerIn = knitterCnt / 4;
    var ptrnIn = numStsPtrn / ptrnStsPerIn;
    var numStsToKnitUnrounded = knitterStsPerIn * ptrnIn;

    // 0 means "not stated" (a row span of 0 is an unknown length), so it
    // stays 0 instead of rounding up to a real count.
    if (!(numStsToKnitUnrounded > 0)) return 0;
    return roundToValidCount(numStsToKnitUnrounded, repeatMultiple, numStsPtrn % repeatMultiple, sectionName, type);
}

// rescaleCount() for a stitch count nothing else is worked out from. An odd
// count usually has a middle stitch and an even one splits in two, so it stays
// odd or even as well as fitting its repeat. Counts that other sums are built
// on round to the repeat alone, or the sums can't be made.
export function rescaleLoneCount(ptrnCnt: number, knitterCnt: number, numStsPtrn: number, repeatMultiple: number, sectionName: string, type: string) {
    const multiple = repeatMultiple > 0 ? repeatMultiple : 1;
    const step = type !== "stitches" || multiple % 2 === 0 ? multiple : multiple * 2;
    return rescaleCount(ptrnCnt, knitterCnt, numStsPtrn, step, sectionName, type);
}

// Gauge conversion rarely lands on a whole number, and a whole number isn't
// enough on its own: most stitch patterns (ribbing, cables, lace) only work
// on counts that fit their repeat. The valid counts are
// `leftover + n * repeatMultiple`, where `leftover` is what the pattern's own
// count has beyond whole repeats (rescaleCount passes numStsPtrn %
// repeatMultiple). That keeps the stitch pattern exactly as the pattern
// wrote it: a flat 2x2 rib written for 90 sts (4 x 22 + 2 edge stitches)
// stays 4n + 2, and an odd row count stays odd, so the section still ends on
// the same side. The pattern's count is valid by definition, so this needs
// no separate "plus N" field from the parser.
//
// Of the valid counts, the one nearest the gauge conversion wins, so the
// piece comes out closest to the size the pattern intends (an exact tie goes
// to the larger count). The result is never below the smallest positive
// valid count, so a tiny section can't round away to nothing.
export function roundToValidCount(numStsToKnitUnrounded: number, repeatMultiple: number, leftover: number, sectionName: string, type: string) {
    const multiple = repeatMultiple > 0 ? repeatMultiple : 1;
    const base = ((leftover % multiple) + multiple) % multiple;
    const repeats = Math.floor((numStsToKnitUnrounded - base) / multiple + 0.5);
    const smallest = base > 0 ? base : multiple;
    const numStsToKnit = Math.max(smallest, base + repeats * multiple);

    if (process.env.DEBUG === "1") {
        console.log(sectionName, numStsToKnit, type);
    }
    return numStsToKnit;
}

// One shaping phase worked out so it adds up: the end is a whole number of
// shaping rows from the start, and the rows they're spread over come as close
// to the right length as they can.
export interface ShapingPhaseIn {
    // Already rescaled.
    newStart: number;
    // The pattern's own start and end, and the end at the knitter's gauge
    // before rounding.
    rawStart: number;
    rawEnd: number;
    idealEnd: number;
    // Set when another part of the pattern already settled the end.
    fixedEnd?: number | undefined;
    // The stitch pattern's repeat; the end keeps the leftover the pattern's has.
    multiple: number;
    stitchesPerEvent: number;
    // As printed: rows from one shaping row to the next.
    rawInterval: number;
    // The phase's rows at the knitter's gauge before rounding, and the most it
    // can take before the next part of the piece starts.
    idealRows: number;
    roomRows: number;
    // The knitter's rows in 10 cm.
    rowsPer10Cm: number;
}

export interface ShapingPhaseOut {
    newEnd: number;
    eventCount: number;
    // The spacing to print: the only one, or the one used most in a mix.
    intervalRows: number;
    // Two spacings spread evenly, when one alone would be too far off.
    mix?: { longer: { interval: number; times: number }; shorter: { interval: number; times: number } };
}

// Every row or every other row is how a piece is made (toes, crowns, raglan
// lines), not a way of spreading shaping over a length, so it stays.
export const LONGEST_KEPT_INTERVAL = 2;
// One spacing further off the length than this gets a mix of two instead.
export const MOST_CM_OFF = 2.5;
// Far enough for any count a gauge change gives.
const MOST_EVENTS = 1000;

export function fitShaping(phase: ShapingPhaseIn): ShapingPhaseOut | null {
    const { newStart, rawStart, rawEnd, idealEnd, fixedEnd, stitchesPerEvent, rawInterval } = phase;
    const perEvent = Math.abs(stitchesPerEvent);
    // Decreasing or increasing, as the pattern does.
    const direction = Math.sign(rawEnd - rawStart);
    if (!(perEvent > 0 && newStart > 0 && direction !== 0)) return null;
    const multiple = phase.multiple > 0 ? phase.multiple : 1;
    const fits = (count: number) => ((count - rawEnd) % multiple + multiple) % multiple === 0;

    // A. The end the shaping reaches that fits the stitch pattern and is
    // nearest the right size; a tie goes to the larger count.
    let best: { newEnd: number; eventCount: number } | null = null;
    for (let eventCount = 1; eventCount <= MOST_EVENTS; eventCount++) {
        const newEnd = newStart + direction * eventCount * perEvent;
        if (newEnd <= 0) break;
        if (fixedEnd !== undefined ? newEnd !== fixedEnd : !fits(newEnd)) continue;
        const error = Math.abs(newEnd - idealEnd);
        const bestError = best ? Math.abs(best.newEnd - idealEnd) : Infinity;
        if (error < bestError || (error === bestError && newEnd > best!.newEnd)) best = { newEnd, eventCount };
    }
    if (!best) return null;
    const { newEnd, eventCount } = best;

    // B. Every row or every other row stays.
    if (rawInterval <= LONGEST_KEPT_INTERVAL || !(phase.idealRows > 0)) {
        return { newEnd, eventCount, intervalRows: rawInterval };
    }

    // C. The one spacing nearest the length that still fits in the room.
    const room = Math.max(eventCount, Math.floor(phase.roomRows));
    let intervalRows = 1;
    for (let interval = 1; eventCount * interval <= room; interval++) {
        if (Math.abs(eventCount * interval - phase.idealRows) < Math.abs(eventCount * intervalRows - phase.idealRows)) intervalRows = interval;
    }
    const cmOff = Math.abs(eventCount * intervalRows - phase.idealRows) * 10 / phase.rowsPer10Cm;
    if (cmOff <= MOST_CM_OFF || eventCount < 2) return { newEnd, eventCount, intervalRows };

    // Two spacings a row apart, which together make the length exactly.
    const rows = Math.min(Math.round(phase.idealRows), room);
    const shorter = Math.floor(rows / eventCount);
    const longerTimes = rows - shorter * eventCount;
    if (shorter < 1 || longerTimes === 0) return { newEnd, eventCount, intervalRows: Math.max(1, shorter) };
    const mix = { longer: { interval: shorter + 1, times: longerTimes }, shorter: { interval: shorter, times: eventCount - longerTimes } };
    return { newEnd, eventCount, intervalRows: mix.longer.times >= mix.shorter.times ? mix.longer.interval : mix.shorter.interval, mix };
}

// "1st", "2nd", "3rd", "4th", "11th", "22nd".
export function ordinal(n: number): string {
    const teen = n % 100 >= 11 && n % 100 <= 13;
    const suffix = teen ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
    return `${n}${suffix}`;
}
