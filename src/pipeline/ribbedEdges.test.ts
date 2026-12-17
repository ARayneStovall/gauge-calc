// Ribbed edges bound off a round, and the flat piece left. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignRibbedEdges } from "./extractStampText.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";

// Edinburgh Seamless Dog Sweater, shortened.
const RIBBING =
    "Place markers in the first and last 8 (9) 10 (11) 13 (14) Sts. Round 1: Knit to the last 8 (9) 10 (11) 13 (14) Sts, Work ribbing (K1, P1). " +
    "Work Round 2 a total of 5 (X) 6 (X) X (7) times. Knit to the last 9 (X) 11 (X) X (15) Sts. " +
    "Work Round 2 a total of X (5) X (6) 7 (X) times. There are now a total of 38 (44) 52 (58) 64 (72) Sts. ";
const BACK = "Row 1: K2, Ssk, K to the last 6 Sts, K2tog. Work Rows 1-2 until you have 20 (24) 28 (32) 34 (38) Sts left.";
const TEXT = RIBBING + BACK;
const SIZES = [[54, 8, 5, 38, 20], [62, 9, 5, 44, 24], [72, 10, 6, 52, 28], [80, 11, 6, 58, 32], [90, 13, 7, 64, 34], [100, 14, 7, 72, 38]] as const;

function align(size: number, sts: number, rows: number, left: number = SIZES[size]![3]) {
    const [round, , , , back] = SIZES[size]!;
    const context: MatchContext = { patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: { position: size + 1, totalSizes: 6 } as any };
    const section = (stitch_count: number, repeat_multiple: number) => ({ name: "x", stitch_count, repeat_multiple });
    const ranges = new Map([[1, { start: 0, end: RIBBING.length }], [2, { start: RIBBING.length, end: TEXT.length }]]);
    const s = alignRibbedEdges([section(round, 1), section(left, 2), section(back, 1), section(back, 2)], { sts: 18, rows: 24 }, { sts, rows }, ranges, context);
    const counts = (s[1]!.fixed_counts ?? []).map(c => c[1]);
    return { edge: counts[0], last: counts[1], times: counts[2], left: s[1]!.new_stitch_count, back: s[2]!.new_stitch_count, backRib: s[3]!.new_stitch_count };
}

test("size S matches the approved table", () => {
    assert.deepEqual(align(2, 14, 19), { edge: 8, last: 9, times: 5, left: 40, back: 22, backRib: 22 });
    assert.deepEqual(align(2, 20, 28), { edge: 12, last: 13, times: 7, left: 56, back: 32, backRib: 32 });
    assert.deepEqual(align(2, 24, 32), { edge: 14, last: 15, times: 8, left: 68, back: 38, backRib: 38 });
});

test("no size changes at the pattern's own gauge", () => {
    SIZES.forEach(([, edge, times, left, back], size) => {
        assert.deepEqual(align(size, 18, 24), { edge, last: edge + 1, times, left, back, backRib: back });
    });
});

test("edges keep the rib going and the back can be reached two stitches at a time", () => {
    SIZES.forEach(([, edge], size) => {
        for (let sts = 12; sts <= 30; sts++) {
            const r = align(size, sts, 24);
            assert.equal(r.edge! % 2, edge % 2, `size ${size} at ${sts}`);
            if (r.back !== undefined) assert.equal((r.left! - r.back) % 2, 0, `size ${size} at ${sts}`);
            assert.equal(r.back, r.backRib);
        }
    });
});

test("edges that don't account for the stitches left are left alone", () => {
    assert.equal(align(2, 20, 28, 50).left, undefined);
});
