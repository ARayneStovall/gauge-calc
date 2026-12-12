// Raglan yokes that add up after rescaling. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";
import { findYoke, plainRoundsToAdd, rescaleSleeve, rescaleYoke, type Gauge, type Yoke } from "./yoke.js";

// Step by Step Sweater, shortened: sizes A (B, C, D) (E, F, G).
const gap = "place marker, k2, place marker,";
const STEP =
    `Cast on 64 (68, 72, 80) (84, 88, 88) stitches. k 11 (13, 15, 17) (18, 19, 19), ${gap} k 6 (4, 2, 2) (2, 2, 2), ${gap} k 22 (26, 30, 34) (36, 38, 38), ${gap} k 6 (4, 2, 2) (2, 2, 2), ${gap} k 11 (13, 15, 17) (18, 19, 19) to end of round. ` +
    "Work rounds 1 and 2 a total of 21 (23, 25, 27) (29, 32, 35) times, so you have worked 42 (46, 50, 54) (58, 64, 70) rows in total. Work rows 3-4 a total of 1 (2, 2, 2) (2, 2, 2) times. Work rounds 1 and 2 a total of 19 (20, 22, 24) (26, 29, 32) times. " +
    "When finished you should have 232 (252, 272, 296) (316, 344, 368) stitches. put the next 48 (50, 52, 56) (60, 66, 72) stitches onto scrap yarn, cast on 4 (6, 6, 6) (8, 8, 10) underarm stitches. You should now have 144 (164, 180, 196) (212, 228, 244) stitches. " +
    "Transfer the 48 (50, 52, 56) (60, 66, 72) stitches. Pick up 4 (6, 6, 6) (8, 8, 10) stitches from the underarm. knitting a decrease round once every 23 (15, 16, 12) (8, 6, 4) rounds until you have knitted a total of 2 (3, 3, 4) (6, 8, 11) decrease rounds.";
// FLAX, shortened to four of its sizes: 8-10 yrs, XS, S and L.
const FLAX =
    "cast on 78 (80, 82, 90) sts, place BOR marker. Knit increasing 26 (24, 26, 34) sts evenly spaced. [104 (104, 108, 124) sts] [k2, p12 (12, 12, 14), k2, PM, k36 (36, 38, 44), PM] twice. " +
    "Work rounds 1-2 a total of 13 (14, 15, 20) times. This is 26 (28, 30, 40) rounds. [208 (216, 228, 284) total sts, 42 (44, 46, 58) sts at each sleeve, 62 (64, 68, 84) sts at each front and back] " +
    "3 times, k31 (32, 34, 42), place CB marker. k44 (46, 49, 62), turn work. p44 (46, 49, 62), turn work. Work short rows 3-4 a total of 4 (5, 5, 6), this is 8 (10, 10, 12) rows. " +
    "place the 42 (44, 46, 58) sts to the next marker on hold, cast on 6 (8, 8, 10) sts using backwards loop method, knit 62 (64, 68, 84) sts to the next marker [136 (144, 152, 188) body sts. " +
    "Place 42 (44, 46, 58) held sts back. pick up and knit 3 (4, 4, 5) sts, pick up and knit a further 3 (4, 4, 5) sts at underarm [48 (52, 54, 68) sts] Throughout the sleeve. " +
    "Work 6 (6, 6, 5) rounds even. Work these 7 (7, 7, 6) rounds a total of 6 (7, 8, 13) times. [36 (38, 38, 42) sts]";

const KNITTER = { sts: 20, rows: 28 };
const STEP_GAUGE = { sts: 16, rows: 20 };
const FLAX_GAUGE = { sts: 18, rows: 24 };

function find(text: string, position: number | null, totalSizes: number, pattern: Gauge, knitter: Gauge, counts: number[] = []) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: position === null ? null : { position, totalSizes, labels: [], matchedLabel: null } };
    return findYoke(context, counts, pattern, knitter);
}
const values = (found: ReturnType<typeof find>) => found!.placed.sort((a, b) => a.offset - b.offset).map(p => p.to);

test("Step by Step size C matches the approved table", () => {
    assert.deepEqual(values(find(STEP, 3, 7, STEP_GAUGE, KNITTER)), [92, 19, 4, 38, 4, 19, 31, 62, 28, 340, 66, 8, 224, 66, 8, 17, 4]);
});

test("FLAX size S matches the approved table", () => {
    assert.deepEqual(values(find(FLAX, 3, 4, FLAX_GAUGE, KNITTER)), [92, 28, 120, 14, 42, 17, 34, 256, 52, 76, 38, 54, 54, 6, 12, 52, 8, 76, 168, 52, 4, 4, 60, 6, 7, 9, 42]);
});

test("no size changes at the pattern's own gauge", () => {
    for (const [text, sizes, gauge] of [[STEP, 7, STEP_GAUGE], [FLAX, 4, FLAX_GAUGE]] as const) {
        for (let size = 1; size <= sizes; size++) {
            for (const { from, to } of find(text, size, sizes, gauge, gauge)!.placed) assert.equal(to, from);
        }
    }
});

test("a size the pattern doesn't name is read off the counts", () => {
    const named = find(STEP, 3, 7, STEP_GAUGE, KNITTER);
    assert.deepEqual(find(STEP, null, 7, STEP_GAUGE, KNITTER, [72, 272, 180, 52]), named);
    assert.equal(find(STEP, null, 7, STEP_GAUGE, KNITTER, [72]), null);
});

test("a yoke whose numbers don't add up is left alone", () => {
    assert.equal(find(STEP.replace("252, 272", "252, 274"), 3, 7, STEP_GAUGE, KNITTER), null);
    assert.equal(find(FLAX.replace("62 (64, 68, 84) sts at each", "62 (64, 92, 84) sts at each"), 3, 4, FLAX_GAUGE, KNITTER), null);
});

test("every part adds up and stays close to its ideal size at any gauge", () => {
    const step: Yoke = { start: 72, rounds: 25, seam: 8, sleeveStart: 2, frontStart: 30, sleeve: 52, front: 80, total: 272, underarm: 6, body: 180, arm: 58 };
    for (let sts = 11; sts <= 26; sts++) {
        const y = rescaleYoke(step, STEP_GAUGE, { sts, rows: 28 })!;
        assert.equal(y.start + 8 * y.rounds, y.total);
        assert.equal(2 * y.sleeve + 2 * y.front + 8, y.total);
        assert.equal(2 * y.front + 8 + 2 * y.underarm, y.body);
        for (const n of [y.sleeve, y.front, y.frontStart, y.underarm]) assert.equal(n % 2, 0);
        assert.ok(Math.abs(y.total - 272 * sts / 16) <= 4, `${sts}: yoke ${y.total}`);
        // Rounds add eight at a time, so the whole yoke can be four off, and
        // the front can take all of it.
        assert.ok(Math.abs(y.front - 80 * sts / 16) <= 4, `${sts}: front ${y.front}`);
        const sleeve = rescaleSleeve(58, y.arm, 3, 16, STEP_GAUGE, { sts, rows: 28 });
        assert.equal(sleeve.cuff % 2, 0);
    }
});

test("a yoke that finishes too shallow says how many plain rounds to add", () => {
    const found = find(STEP, 3, 7, STEP_GAUGE, KNITTER)!;
    assert.deepEqual(found.notes.map(n => n.text), ["+ 8 plain rounds before dividing"]);
    assert.equal(STEP.slice(found.notes[0]!.offset, found.notes[0]!.offset + 3), "272");
    // Depth: 50 rounds at 20 to 4 inches is 10 inches, and so is 62 + 8 at 28.
    assert.equal((62 + 8) / 28 * 4, 50 / 20 * 4);
});

test("no note at the pattern's own gauge, for FLAX, or when the yoke is deep enough", () => {
    assert.deepEqual(find(STEP, 3, 7, STEP_GAUGE, STEP_GAUGE)!.notes, []);
    assert.deepEqual(find(FLAX, 3, 4, FLAX_GAUGE, KNITTER)!.notes, []);
    assert.equal(plainRoundsToAdd(50, 62, STEP_GAUGE, { sts: 20, rows: 24 }), 0);
    assert.equal(plainRoundsToAdd(50, 59, STEP_GAUGE, { sts: 20, rows: 24 }), 0);
});
