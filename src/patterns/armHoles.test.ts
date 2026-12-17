// Arm holes that add up to their round. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addsUp, rescaleArmHoles } from "./armHoles.js";
import { buildArmHoleTargets } from "../pipeline/extractStampText.js";
import { findSizeListSlots, isAcceptableMatch, type MatchContext } from "../rules/matchRules.js";

// Edinburgh Seamless Dog Sweater.
const TEXT =
    "Round 1: Knit 2 (2) 3 (3) 4 (4), Kfb, BO 10 (11) 12 (14) 15 (17) Sts, K2tog, Knit to the last 14 (15) 17 (19) 21 (23) Sts in the round, Kfb, BO 10 (11) 12 (14) 15 (17) Sts, K2tog, Knit 2 (2) 3 (3) 4 (4) " +
    "Round 2: Knit 3 (3) 4 (4) 5 (5), CO 10 (11) 12 (14) 15 (17) Sts, Knit 28 (34) 40 (44) 50 (56), CO 10 (11) 12 (14) 15 (17) Sts, Knit 3 (3) 4 (4) 5 (5) Round 3: K entire round " +
    "Round 4: Knit 24 (28) 33 (37) 42 (47), Kfb, BO 4 Sts, K2tog, Knit to end of the round. Round 5: Knit 25 (29) 34 (38) 43 (48), CO 4, Knit to end of the round.";
const ROUNDS = [54, 62, 72, 80, 90, 100];

function targets(size: number, sts: number, text = TEXT, newRound = Math.round(ROUNDS[size]! * sts / 36) * 2) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: size + 1, totalSizes: 6 } as any };
    const section = { name: "Arm Holes", stitch_count: ROUNDS[size], repeat_multiple: 1, new_stitch_count: newRound };
    const found = buildArmHoleTargets([section], 0, 18, sts, new Map([[0, { start: 0, end: text.length }]]), context);
    return new Map<number, number>(found.map(t => [t.numStsPtrn, t.precomputedRescaled!]));
}

test("size S matches the approved table", () => {
    const printed = [3, 12, 17, 4, 40, 33, 34];
    const at = (sts: number) => printed.map(n => targets(2, sts).get(n));
    assert.deepEqual(at(14), [2, 9, 13, 3, 32, 25, 26]);
    assert.deepEqual(at(20), [3, 13, 18, 4, 46, 37, 38]);
    assert.deepEqual(at(24), [4, 16, 22, 5, 54, 45, 46]);
});

test("no size changes at the pattern's own gauge, and all seven numbers are found", () => {
    ROUNDS.forEach((_, size) => {
        const found = targets(size, 18);
        assert.equal(found.size, 7);
        for (const [from, to] of found) assert.equal(to, from);
    });
});

test("the parts always add up to the new round", () => {
    for (let sts = 12; sts <= 30; sts++) {
        const round = Math.round(72 * sts / 36) * 2;
        const h = rescaleArmHoles({ round: 72, side: 4, hole: 12, back: 40 }, round, 18, sts)!;
        assert.ok(addsUp(h), `${sts}`);
        assert.ok(Math.abs(h.back - 40 * sts / 18) <= 3, `${sts} gave a back of ${h.back}`);
    }
});

test("numbers that don't add up to the round are left alone", () => {
    assert.equal(targets(2, 20, TEXT.replace("28 (34) 40", "28 (34) 41")).size, 0);
});

test("a single round's label isn't a count, but the end of a range can be", () => {
    const text = "Round 5: Knit. Round 6- Work. Rounds 2-12: Repeat round 1. Work 5 rounds.";
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: null };
    const ok = (number: string, at: number) => isAcceptableMatch(context, at, number, "rows");
    assert.equal(ok("5", text.indexOf("5:")), false);
    assert.equal(ok("6", text.indexOf("6-")), false);
    assert.equal(ok("12", text.indexOf("12:")), true);
    assert.equal(ok("5", text.indexOf("5 rounds")), true);
});

test("a range that's only mentioned isn't a count", () => {
    const ok = (text: string, number: string, type = "rows") => isAcceptableMatch({ patternText: text, slots: findSizeListSlots(text), resolved: null }, text.lastIndexOf(number), number, type);
    for (const text of ["Work Rounds 1-12 a total of 8 times", "Repeat rounds 1 and 12 until long enough", "Repeat Rows 1 to 12", "rows 3, 4 and 12 of the chart", "Rnds 1–12 once more", "Work Rounds 12-14 again", "Rounds 12 and 13: knit",
        "Work rows 3, 4, and 12 of the chart", "Work rows 12, 14, and 16", "Rounds 1-4 and 9-12 again", "Work rows 3, 12 and 14", "Rows 3, 5 and 12: knit", "Repeat Rnd 1-12 twice", "Repeat Row 1 to 12", "from rows 9 to row 12"]) {
        assert.equal(ok(text, "12"), false, text);
    }
    for (const text of ["Rounds 2-12: knit", "Rows 2-12 (RS): knit", "until you have completed Rounds 1-12", "Work 12 rounds", "Work 2 rounds and 12 rows", "Work Rounds 1-2, 12 times", "Work Rounds 1 and 2, 12 more times", "Row 2-12: knit"]) {
        assert.equal(ok(text, "12"), true, text);
    }
    // Stitches after a range aren't part of it.
    for (const text of ["Work rounds 2 and 12 sts remain", "After rounds 1-4, 12 sts remain", "Row 1 - 12 sts", "round 1 and 12 st sc of round 2"]) {
        assert.equal(ok(text, "12", "stitches"), true, text);
    }
});
