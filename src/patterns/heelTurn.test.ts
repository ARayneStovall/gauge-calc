// Working out a sock heel's numbers together. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gussetFromHeel, rescaleHeelTurn, turnStyle, type HeelTurn } from "./heelTurn.js";
import { rescaleCount } from "../rules/rescale.js";

// Atherley Basic Ribbed Sock, all six sizes as printed.
const ROUND = [56, 60, 64, 68, 72, 76];
const COLUMNS = {
    heel_stitches: [27, 27, 31, 35, 35, 39],
    held_stitches: [29, 33, 33, 33, 37, 37],
    flap_row_stitches: [26, 26, 30, 34, 34, 38],
    flap_repeat_count: [12, 13, 14, 15, 16, 17],
    turn_first_knit: [18, 18, 21, 23, 23, 26],
    turn_center_stitches: [9, 9, 11, 11, 11, 13],
    stitches_remaining: [11, 11, 13, 13, 13, 15],
};
const heelFor = (i: number): HeelTurn => ({
    flap_rows_before_repeat: 4,
    ...Object.fromEntries(Object.entries(COLUMNS).map(([k, v]) => [k, v[i]])),
} as HeelTurn);
const GAUGE = { sts: 32, rows: 44 };

test("the heel relationships hold for every size the pattern prints", () => {
    ROUND.forEach((_, i) => assert.equal(turnStyle(heelFor(i)), "plain", `size ${i + 1}`));
});

test("size S at 20 x 28 gives the heel worked out by hand", () => {
    assert.deepEqual(rescaleHeelTurn(heelFor(2), 40, 4, GAUGE, { sts: 20, rows: 28 }), {
        heel_stitches: 19, held_stitches: 21, flap_row_stitches: 18, flap_rows_before_repeat: 4, flap_repeat_count: 8,
        turn_first_knit: 13, turn_center_stitches: 7, stitches_remaining: 9,
    });
});

test("at the pattern's own gauge nothing changes", () => {
    ROUND.forEach((round, i) => assert.deepEqual(rescaleHeelTurn(heelFor(i), round, 4, GAUGE, GAUGE), heelFor(i)));
});

test("every size at any gauge gives a heel that adds up and keeps the instep rib", () => {
    for (let sts = 16; sts <= 44; sts++) {
        ROUND.forEach((round, i) => {
            const newRound = rescaleCount(32, sts, round, 4, "", "stitches");
            const heel = rescaleHeelTurn(heelFor(i), newRound, 4, GAUGE, { sts, rows: sts * 1.4 });
            assert.ok(heel, `size ${i + 1} at ${sts} sts`);
            assert.equal(turnStyle(heel), "plain");
            assert.equal(heel.heel_stitches + heel.held_stitches, newRound);
            assert.equal(heel.held_stitches % 4, 1);
        });
    }
});

test("numbers that don't fit together are refused", () => {
    // The flap's 31 read with the next size's 23 for the first knit.
    assert.equal(rescaleHeelTurn({ ...heelFor(2), turn_first_knit: 23 }, 40, 4, GAUGE, { sts: 20, rows: 28 }), null);
    assert.equal(rescaleHeelTurn({ ...heelFor(2), flap_repeat_count: 0 }, 40, 4, GAUGE, { sts: 20, rows: 28 }), null);
});

test("the gusset works out to the numbers every size prints", () => {
    const printed = {
        pickup: [16, 17, 18, 19, 20, 21],
        heel_to_center: [6, 6, 7, 7, 7, 8],
        heel_after_center: [5, 5, 6, 6, 6, 7],
        round_start_to_instep: [21, 22, 24, 25, 26, 28],
        instep_to_round_end: [22, 23, 25, 26, 27, 29],
        // The pattern prints 86 and 90 for the last two, which its own parts
        // don't add up to.
        total: [72, 78, 82, 84, 90, 94],
        sole: COLUMNS.heel_stitches,
        round: ROUND,
    };
    ROUND.forEach((_, i) => {
        const gusset = gussetFromHeel(heelFor(i), 2)!;
        for (const [key, column] of Object.entries(printed)) assert.equal(gusset[key as keyof typeof gusset], column[i], `${key}, size ${i + 1}`);
    });
});

test("size S at 20 x 28 gives the gusset worked out by hand", () => {
    const heel = rescaleHeelTurn(heelFor(2), 40, 4, GAUGE, { sts: 20, rows: 28 })!;
    assert.deepEqual(gussetFromHeel(heel, 2), {
        pickup: 12, pickup_slipped: 10, heel: 9, instep: 21, heel_to_center: 5, heel_after_center: 4, heel_and_pickups: 33, round_start_to_instep: 16, instep_to_round_end: 17,
        total: 54, sole: 19, round: 40,
    });
});

// Petty Harbour, all three sizes as printed: "ssk, k1, turn" short rows.
const PETTY = [
    { round: 56, pickup: 16, total: 76, heel: { heel_stitches: 28, held_stitches: 28, flap_row_stitches: 27, flap_rows_before_repeat: 2, flap_repeat_count: 14, turn_first_knit: 15, turn_center_stitches: 5, stitches_remaining: 16 } },
    { round: 64, pickup: 18, total: 86, heel: { heel_stitches: 32, held_stitches: 32, flap_row_stitches: 31, flap_rows_before_repeat: 2, flap_repeat_count: 16, turn_first_knit: 17, turn_center_stitches: 5, stitches_remaining: 18 } },
    { round: 72, pickup: 19, total: 94, heel: { heel_stitches: 36, held_stitches: 36, flap_row_stitches: 35, flap_rows_before_repeat: 2, flap_repeat_count: 17, turn_first_knit: 19, turn_center_stitches: 5, stitches_remaining: 20 } },
];
const PETTY_GAUGE = { sts: 32, rows: 48 };

test("the other style of turn holds for Petty Harbour, Broken Record and RYE", () => {
    for (const { heel, pickup, total } of PETTY) {
        assert.equal(turnStyle(heel), "extra");
        const gusset = gussetFromHeel(heel, 1)!;
        assert.equal(gusset.pickup, pickup);
        assert.equal(gusset.total, total);
    }
    const broken = { heel_stitches: 28, held_stitches: 28, flap_row_stitches: 0, flap_rows_before_repeat: 2, flap_repeat_count: 13, turn_first_knit: 16, turn_center_stitches: 7, stitches_remaining: 18 };
    assert.equal(turnStyle(broken), "extra");
    assert.equal(gussetFromHeel(broken, 1)!.total, 76);
    const rye = { heel_stitches: 30, held_stitches: 30, flap_row_stitches: 0, flap_rows_before_repeat: 0, flap_repeat_count: 14, turn_first_knit: 16, turn_center_stitches: 5, stitches_remaining: 18 };
    assert.equal(turnStyle(rye), "extra");
    assert.equal(gussetFromHeel(rye, 2)!.total, 80);
});

test("Petty Harbour size S at 20 x 28 gives the heel and gusset worked out by hand", () => {
    const heel = rescaleHeelTurn(PETTY[0]!.heel, 36, 4, PETTY_GAUGE, { sts: 20, rows: 28 })!;
    assert.deepEqual(heel, {
        heel_stitches: 18, held_stitches: 18, flap_row_stitches: 17, flap_rows_before_repeat: 2, flap_repeat_count: 8,
        turn_first_knit: 9, turn_center_stitches: 3, stitches_remaining: 10,
    });
    const gusset = gussetFromHeel(heel, 1)!;
    assert.deepEqual([gusset.pickup, gusset.total, gusset.round], [10, 48, 36]);
});

test("Petty Harbour at its own gauge doesn't change", () => {
    for (const { heel, round } of PETTY) assert.deepEqual(rescaleHeelTurn(heel, round, 4, PETTY_GAUGE, PETTY_GAUGE), heel);
});

// Works an "extra" turn row by row, as a knitter would.
function knitTurn(heel: number, firstKnit: number, center: number): number {
    let left = heel - (1 + firstKnit + 2 + 1);
    let worked = 1 + firstKnit + 1 + 1;
    let right = worked - (1 + center + 2 + 1);
    worked = 1 + center + 1 + 1;
    assert.equal(left, right);
    for (let rs = true; left + right > 0; rs = !rs) {
        const used = Math.min(2, rs ? left : right);
        if (rs) left -= used; else right -= used;
        worked += used - 1;
    }
    return worked;
}

test("every rescaled turn really leaves the stitches it says", () => {
    for (const { heel, round } of PETTY) {
        assert.equal(knitTurn(heel.heel_stitches, heel.turn_first_knit, heel.turn_center_stitches), heel.stitches_remaining);
        for (let sts = 18; sts <= 44; sts++) {
            const r = rescaleHeelTurn(heel, rescaleCount(32, sts, round, 4, "", "stitches"), 4, PETTY_GAUGE, { sts, rows: sts * 1.5 });
            assert.ok(r, `${round} at ${sts}`);
            assert.equal(knitTurn(r.heel_stitches, r.turn_first_knit, r.turn_center_stitches), r.stitches_remaining);
        }
    }
});
