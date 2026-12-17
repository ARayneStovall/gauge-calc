// Openings worked into a round and cast back on ("Knit 4, CO 12, Knit 40, CO
// 12, Knit 4"), as in the Edinburgh Seamless Dog Sweater: two arm holes with
// the start of the round between them, then one harness hole in the middle of
// the back. Every part has to add up to the round, so they're worked out from
// it together.
export interface ArmHoles {
    round: number;
    // Stitches from each end of the round to the nearer hole.
    side: number;
    // Bound off and cast on again for each arm.
    hole: number;
    // Between the two holes, across the back.
    back: number;
}

export function addsUp(h: ArmHoles): boolean {
    return Object.values(h).every(n => Number.isInteger(n) && n > 0) && 2 * h.side + 2 * h.hole + h.back === h.round;
}

// Sides and holes go to the nearest stitch and the back takes the rest. Null if
// that leaves no back, or no stitch to knit before the increase at each hole.
export function rescaleArmHoles(h: ArmHoles, newRound: number, patternSts: number, knitterSts: number): ArmHoles | null {
    if (!addsUp(h) || !(patternSts > 0 && knitterSts > 0)) return null;
    const side = Math.round(h.side * knitterSts / patternSts);
    const hole = Math.round(h.hole * knitterSts / patternSts);
    const rescaled = { round: newRound, side, hole, back: newRound - 2 * side - 2 * hole };
    return side > 1 && addsUp(rescaled) ? rescaled : null;
}

// The round that binds the holes off starts with one stitch fewer, since the
// increase before each hole makes the last one.
export function knitBeforeFirstHole(h: ArmHoles): number {
    return h.side - 1;
}

// "Knit to the last 17 sts": the second hole, the stitches after it, and the
// two that the increase and decrease beside it use up.
export function lastStitchesBeforeSecondHole(h: ArmHoles): number {
    return h.hole + knitBeforeFirstHole(h) + 2;
}

// Stitches to a hole of a fixed width in the middle of the back.
export function knitToCenterHole(round: number, width: number): number {
    return Math.floor((round - width) / 2);
}
