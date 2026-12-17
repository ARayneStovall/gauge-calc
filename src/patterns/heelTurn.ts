import { rescaleCount } from "../rules/rescale.js";

// A sock heel worked flat: a heel flap over part of the round, then a heel
// turn of short rows. Its numbers all depend on each other, so rescaling them
// one at a time gives a heel that can't be knit (a 31-stitch flap that ends on
// 13 became 19 and 8, which short rows can't reach: they take the same number
// of stitches from each side). This works them out together instead.
//
// Covers the two common turns:
// - "plain": short rows end right after the decrease ("K21, ssk, turn"), as in
//   Atherley's Basic Ribbed Sock.
// - "extra": they work one more stitch after it ("K15, ssk, k1, turn"), as in
//   Petty Harbour, so each row reaches two stitches further than the last.
export interface HeelTurn {
    // Stitches in the flap, and those left on hold for the instep.
    heel_stitches: number;
    held_stitches: number;
    // Stitches worked after the slipped one in each flap row, or 0 if the
    // pattern gives no number ("sl1, purl to end").
    flap_row_stitches: number;
    // Flap rows written out before "repeat the last two rows N more times", or
    // 0 for "work rows 1-2 a total of N times".
    flap_rows_before_repeat: number;
    flap_repeat_count: number;
    // Stitches knit before the first decrease, and between the slipped stitch
    // and the decrease in the second one.
    turn_first_knit: number;
    turn_center_stitches: number;
    stitches_remaining: number;
}

export interface Gauge {
    sts: number;
    rows: number;
}

const ROWS_PER_FLAP_REPEAT = 2;

export type TurnStyle = "plain" | "extra";

// Stitches the turn takes from each side of the flap.
function sideStitches(heel: number, remaining: number): number {
    return (heel - remaining) / 2;
}

// For an "extra" turn: stitches still unworked on each side after its first
// two rows, and what the finished turn leaves. Each later row uses up two of
// them (one decreased, one worked after it), and an odd last one is simply
// decreased.
export function unworkedStitches(h: HeelTurn): number {
    return h.heel_stitches - 4 - h.turn_first_knit;
}
function remainingAfterExtraTurn(heel: number, unworked: number): number {
    return heel - 2 - 2 * Math.ceil(unworked / 2);
}

// Which turn a heel's numbers describe, or null if they don't fit together.
// Used on the pattern's own numbers first: if they don't fit, the parse misread
// something (often another size's number) or it's some other kind of heel.
export function turnStyle(h: HeelTurn): TurnStyle | null {
    const { heel_stitches: heel, stitches_remaining: remaining, turn_first_knit: first, turn_center_stitches: center } = h;
    if (!Object.values(h).every(n => Number.isInteger(n) && n >= 0)) return null;
    if (!(heel > 0 && h.held_stitches > 0 && h.flap_repeat_count > 0 && first > 0 && center > 0 && remaining > 0)) return null;
    if (h.flap_row_stitches !== 0 && h.flap_row_stitches !== heel - 1) return null;

    const side = sideStitches(heel, remaining);
    if (Number.isInteger(side) && side > 0 && first === heel - side - 1 && center === remaining - 2) return "plain";

    const unworked = unworkedStitches(h);
    if (unworked > 0 && first === unworked + center + 1 && remaining === remainingAfterExtraTurn(heel, unworked)) return "extra";
    return null;
}

// How many times an "extra" turn's last two rows are worked to finish it.
export function turnRepeats(h: HeelTurn): number {
    return Math.ceil(unworkedStitches(h) / 2);
}

// The second row's center in an "extra" turn, worked out from the other counts.
// Null if those don't fit together on their own. Lets a misread center be
// corrected, since heel, first row and remaining stitches already fix it.
export function extraTurnCenter(h: HeelTurn): number | null {
    const unworked = unworkedStitches(h);
    const center = h.turn_first_knit - unworked - 1;
    return unworked > 0 && center > 0 && h.stitches_remaining === remainingAfterExtraTurn(h.heel_stitches, unworked) ? center : null;
}

// The same for a misread heel: the flap's stitches, worked out from the turn.
export function extraTurnHeel(h: HeelTurn): number | null {
    const unworked = h.turn_first_knit - h.turn_center_stitches - 1;
    const heel = h.turn_first_knit + unworked + 4;
    return unworked > 0 && h.turn_center_stitches > 0 && h.stitches_remaining === remainingAfterExtraTurn(heel, unworked) ? heel : null;
}

export function flapRows(h: HeelTurn): number {
    return h.flap_rows_before_repeat + ROWS_PER_FLAP_REPEAT * h.flap_repeat_count;
}

// Returns the heel for the knitter's gauge, or null if it can't be worked out
// reliably. `newRound` is the already rescaled round the flap is split from,
// and `roundMultiple` its stitch multiple.
export function rescaleHeelTurn(h: HeelTurn, newRound: number, roundMultiple: number, pattern: Gauge, knitter: Gauge): HeelTurn | null {
    const style = turnStyle(h);
    if (!style || !(pattern.sts > 0 && pattern.rows > 0 && knitter.sts > 0 && knitter.rows > 0)) return null;

    // The instep keeps the rib, so it's the part held to the multiple. The
    // heel gets the rest of the round, so the two always add up to it.
    const held = h.held_stitches === h.heel_stitches && newRound % 2 === 0
        ? newRound / 2
        : rescaleCount(pattern.sts, knitter.sts, h.held_stitches, roundMultiple, "heel", "held");
    const heel = newRound - held;

    const idealRemaining = h.stitches_remaining * knitter.sts / pattern.sts;
    const turn = style === "plain" ? plainTurn(heel, idealRemaining) : extraTurn(heel, idealRemaining, unworkedStitches(h) % 2);
    if (!turn) return null;

    const idealRows = flapRows(h) * knitter.rows / pattern.rows;
    const rescaled: HeelTurn = {
        heel_stitches: heel,
        held_stitches: held,
        flap_row_stitches: h.flap_row_stitches === 0 ? 0 : heel - 1,
        flap_rows_before_repeat: h.flap_rows_before_repeat,
        flap_repeat_count: Math.round((idealRows - h.flap_rows_before_repeat) / ROWS_PER_FLAP_REPEAT),
        ...turn,
    };
    return turnStyle(rescaled) === style ? rescaled : null;
}

type Turn = Pick<HeelTurn, "turn_first_knit" | "turn_center_stitches" | "stitches_remaining">;

// Nearest count that leaves an even number to take from the two sides.
function plainTurn(heel: number, idealRemaining: number): Turn {
    const parity = heel % 2;
    const remaining = parity + 2 * Math.floor((idealRemaining - parity) / 2 + 0.5);
    return {
        turn_first_knit: heel - sideStitches(heel, remaining) - 1,
        turn_center_stitches: remaining - 2,
        stitches_remaining: remaining,
    };
}

// Unworked stitches needed on each side for rows 3-6 to all end in "k1", which
// is how patterns that finish without one write them out.
const FEWEST_ODD_UNWORKED = 5;

// Tries every split of the flap into a center and two sides, keeping the sides
// odd or even as the pattern has them: odd ones finish on a decrease with no
// stitch after it, which the pattern explains in words that can't be changed.
function extraTurn(heel: number, idealRemaining: number, parity: number): Turn | null {
    let best: Turn | null = null;
    for (let unworked = parity === 1 ? FEWEST_ODD_UNWORKED : 2; ; unworked += 2) {
        const center = heel - 5 - 2 * unworked;
        if (center < 1) break;
        const remaining = remainingAfterExtraTurn(heel, unworked);
        if (!best || Math.abs(remaining - idealRemaining) < Math.abs(best.stitches_remaining - idealRemaining)) {
            best = { turn_first_knit: unworked + center + 1, turn_center_stitches: center, stitches_remaining: remaining };
        }
    }
    return best;
}

// The gusset picked up along a heel's flap. Every number follows from the
// heel, apart from how many extra stitches are picked up to close the gaps.
export interface Gusset {
    // Picked up along each side of the flap, and how many of those come from
    // its slipped stitches rather than from closing a gap.
    pickup: number;
    pickup_slipped: number;
    heel: number;
    instep: number;
    // Heel stitches worked to reach the middle, where the round now starts,
    // and the rest of them.
    heel_to_center: number;
    heel_after_center: number;
    // Heel and both picked-up edges: everything that isn't instep.
    heel_and_pickups: number;
    round_start_to_instep: number;
    instep_to_round_end: number;
    total: number;
    // After the decreases: the sole is back to the flap's stitches and the
    // round to what it was before the heel.
    sole: number;
    round: number;
}

// `extraPickup` is how many stitches each side picks up beyond one per two
// flap rows (a slipped stitch edges every second row). Null if the flap has an
// odd number of rows.
export function gussetFromHeel(h: HeelTurn, extraPickup: number): Gusset | null {
    const slipped = flapRows(h) / 2;
    if (!Number.isInteger(slipped)) return null;
    const pickup = slipped + extraPickup;
    const toCenter = Math.ceil(h.stitches_remaining / 2);
    const afterCenter = h.stitches_remaining - toCenter;
    return {
        pickup,
        pickup_slipped: slipped,
        heel: h.stitches_remaining,
        instep: h.held_stitches,
        heel_to_center: toCenter,
        heel_after_center: afterCenter,
        heel_and_pickups: h.stitches_remaining + 2 * pickup,
        round_start_to_instep: afterCenter + pickup,
        instep_to_round_end: toCenter + pickup,
        total: h.stitches_remaining + 2 * pickup + h.held_stitches,
        sole: h.heel_stitches,
        round: h.heel_stitches + h.held_stitches,
    };
}
