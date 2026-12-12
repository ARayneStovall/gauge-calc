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

    // 0 means "not stated" (e.g. rescaleShaping reads a 0 row span as an
    // unknown length), so it stays 0 instead of rounding up to a real count.
    if (!(numStsToKnitUnrounded > 0)) return 0;
    return roundToValidCount(numStsToKnitUnrounded, repeatMultiple, numStsPtrn % repeatMultiple, sectionName, type);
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

// Recomputes one shaping phase's cadence (how many times a decrease/increase
// round is worked, and how many rows/rounds apart each one falls) to match
// its own already-rescaled endpoint stitch counts and row span — rather than
// just rescaling the flat totals and leaving the shaping instructions printed
// in the pattern text disconnected from them. Callers pass in values that
// have already been through rescaleCount(): newStartStitches (from rescaling
// that phase's own start_stitch_count with the section's repeat_multiple),
// newEndStitches (the next phase's rescaled start_stitch_count, or the
// section's own rescaled stitch_count for the last phase), and newTotalRows
// (that phase's own rescaled row span — see buildShapingTargets() in
// extractStampText.ts for how a single-phase section's row span collapses to
// just the section's row_count, and a multi-phase one doesn't).
// stitchesPerEvent is never rescaled — it's a fixed technique constant (e.g.
// a k2tog+ssk pair always removes exactly 2 sts) independent of gauge.
// Called once per phase — a section with more than one distinct shaping rate
// (e.g. a sock toe that decreases at one rate then a faster rate near the
// end) calls this once per rate, chaining phase boundaries together; see
// buildShapingTargets().
//
// Because newStartStitches/newEndStitches/newTotalRows were each already
// independently rounded to their own repeat_multiple, eventCount *
// stitchesPerEvent won't always land exactly on the total stitch change —
// that's an accepted approximation, the same rounding trade-off the rest of
// this file already makes, not a new source of error.
export function rescaleShaping(newStartStitches: number, newEndStitches: number, stitchesPerEvent: number, newTotalRows: number): { eventCount: number; intervalRows: number } {
    if (stitchesPerEvent === 0) return { eventCount: 0, intervalRows: 0 };

    const totalChange = Math.abs(newStartStitches - newEndStitches);
    // Extraction noise (rescaled start ≈ rescaled end) shouldn't be read as
    // "one shaping event" — treat it the same as no shaping at all.
    if (totalChange === 0) return { eventCount: 0, intervalRows: 0 };

    const eventCount = Math.max(1, Math.round(totalChange / stitchesPerEvent));
    // A row count of 0 means the section's total rows were never stated in
    // the pattern (measurement-driven length) — defaulting the interval to 1
    // ("every row") would be worse than leaving it unknown.
    const intervalRows = newTotalRows > 0 ? Math.max(1, Math.round(newTotalRows / eventCount)) : 0;

    return { eventCount, intervalRows };
}