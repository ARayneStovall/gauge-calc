// A wedge toe: each decrease round takes one stitch from each end of the sole
// and of the instep ("k1, ssk, k to 3 sts before the end, k2tog, k1"), so 4 in
// all. Rescaling its last count on its own gives ones that can't be reached,
// like 5 from a round of 40.
const STITCHES_PER_TOE_ROUND = 4;

// Each half needs 6 stitches for that round to fit (k1, ssk, k2tog, k1) and
// has 4 left after it, so no toe can go below 8.
const SMALLEST_TOE = 8;

// The stitches left at the end of the toe, for a toe that takes `start` down
// to `end` in the pattern and starts at `newStart` for the knitter. The
// nearest count to the same finished width that the decreases can land on.
// Null if it isn't this kind of toe or the new round can't be split in half.
export function rescaleToeEnd(start: number, end: number, newStart: number, patternSts: number, knitterSts: number): number | null {
    if (!(patternSts > 0 && knitterSts > 0)) return null;
    if (!(end >= SMALLEST_TOE && start > end) || (start - end) % STITCHES_PER_TOE_ROUND !== 0 || start % 2 !== 0) return null;
    if (newStart % 2 !== 0 || newStart < SMALLEST_TOE + STITCHES_PER_TOE_ROUND) return null;

    const ideal = end * knitterSts / patternSts;
    // Whole decrease rounds worked, rounding a tie to the larger toe.
    const most = Math.floor((newStart - SMALLEST_TOE) / STITCHES_PER_TOE_ROUND);
    const rounds = Math.ceil((newStart - ideal) / STITCHES_PER_TOE_ROUND - 0.5);
    return newStart - STITCHES_PER_TOE_ROUND * Math.min(most, Math.max(1, rounds));
}

// Decrease rounds it takes to get from `start` stitches down to `end`.
export function toeRounds(start: number, end: number): number {
    return (start - end) / STITCHES_PER_TOE_ROUND;
}
