// Raglan yokes that add up after rescaling. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { plainRoundsToAdd, type Gauge } from "./placements.js";
import { findYoke, plainRoundsToSkip, rescaleCardigan, rescaleDeepCardigan, rescaleSleeve, rescaleYoke, type Cardigan, type Yoke } from "./yoke.js";

// A step-by-step sweater, shortened: sizes A (B, C, D) (E, F, G).
const gap = "place marker, k2, place marker,";
const STEP =
    `Cast on 64 (68, 72, 80) (84, 88, 88) stitches. k 11 (13, 15, 17) (18, 19, 19), ${gap} k 6 (4, 2, 2) (2, 2, 2), ${gap} k 22 (26, 30, 34) (36, 38, 38), ${gap} k 6 (4, 2, 2) (2, 2, 2), ${gap} k 11 (13, 15, 17) (18, 19, 19) to end of round. ` +
    "Work rounds 1 and 2 a total of 21 (23, 25, 27) (29, 32, 35) times, so you have worked 42 (46, 50, 54) (58, 64, 70) rows in total. Work rows 3-4 a total of 1 (2, 2, 2) (2, 2, 2) times. Work rounds 1 and 2 a total of 19 (20, 22, 24) (26, 29, 32) times. " +
    "When finished you should have 232 (252, 272, 296) (316, 344, 368) stitches. put the next 48 (50, 52, 56) (60, 66, 72) stitches onto scrap yarn, cast on 4 (6, 6, 6) (8, 8, 10) underarm stitches. You should now have 144 (164, 180, 196) (212, 228, 244) stitches. " +
    "Transfer the 48 (50, 52, 56) (60, 66, 72) stitches. Pick up 4 (6, 6, 6) (8, 8, 10) stitches from the underarm. knitting a decrease round once every 23 (15, 16, 12) (8, 6, 4) rounds until you have knitted a total of 2 (3, 3, 4) (6, 8, 11) decrease rounds.";
// A panel yoke, shortened to four of its sizes: 8-10 yrs, XS, S and L.
const PANEL =
    "cast on 78 (80, 82, 90) sts, place BOR marker. Knit increasing 26 (24, 26, 34) sts evenly spaced. [104 (104, 108, 124) sts] [k2, p12 (12, 12, 14), k2, PM, k36 (36, 38, 44), PM] twice. " +
    "Work rounds 1-2 a total of 13 (14, 15, 20) times. This is 26 (28, 30, 40) rounds. [208 (216, 228, 284) total sts, 42 (44, 46, 58) sts at each sleeve, 62 (64, 68, 84) sts at each front and back] " +
    "3 times, k31 (32, 34, 42), place CB marker. k44 (46, 49, 62), turn work. p44 (46, 49, 62), turn work. Work short rows 3-4 a total of 4 (5, 5, 6), this is 8 (10, 10, 12) rows. " +
    "place the 42 (44, 46, 58) sts to the next marker on hold, cast on 6 (8, 8, 10) sts using backwards loop method, knit 62 (64, 68, 84) sts to the next marker [136 (144, 152, 188) body sts. " +
    "Place 42 (44, 46, 58) held sts back. pick up and knit 3 (4, 4, 5) sts, pick up and knit a further 3 (4, 4, 5) sts at underarm [48 (52, 54, 68) sts] Throughout the sleeve. " +
    "Work 6 (6, 6, 5) rounds even. Work these 7 (7, 7, 6) rounds a total of 6 (7, 8, 13) times. [36 (38, 38, 42) sts]";

const KNITTER = { sts: 20, rows: 28 };
const STEP_GAUGE = { sts: 16, rows: 20 };
const PANEL_GAUGE = { sts: 18, rows: 24 };

function find(text: string, position: number | null, totalSizes: number, pattern: Gauge, knitter: Gauge, counts: number[] = []) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: position === null ? null : { position, totalSizes, labels: [], matchedLabel: null } };
    return findYoke(context, counts, pattern, knitter);
}
const values = (found: ReturnType<typeof find>) => found!.placed.sort((a, b) => a.offset - b.offset).map(p => p.to);

test("A step-by-step sweater size C matches the approved table", () => {
    assert.deepEqual(values(find(STEP, 3, 7, STEP_GAUGE, KNITTER)), [92, 19, 4, 38, 4, 19, 31, 62, 28, 340, 66, 8, 224, 66, 8, 17, 4]);
});

test("A step-by-step sweater's short rows stay as they are, as long as they make up the missing rounds", () => {
    const list = STEP.indexOf("1 (2, 2, 2) (2, 2, 2) times");
    const kept = (text: string, size: number) => find(text, size, 7, STEP_GAUGE, KNITTER)!.settled;
    assert.deepEqual(kept(STEP, 1), [{ start: list, end: list + 1 }]);
    assert.deepEqual(kept(STEP, 3), [{ start: list + 6, end: list + 7 }]);
    assert.deepEqual(kept(STEP.replace("rows 3-4 a total of 1 (2, 2, 2)", "rows 3-4 a total of 1 (2, 3, 2)"), 3), undefined);
});

test("panel yoke size S matches the approved table", () => {
    assert.deepEqual(values(find(PANEL, 3, 4, PANEL_GAUGE, KNITTER)), [92, 28, 120, 14, 42, 17, 34, 256, 52, 76, 38, 54, 54, 6, 12, 52, 8, 76, 168, 52, 4, 4, 60, 6, 7, 9, 42]);
});

test("no size changes at the pattern's own gauge", () => {
    for (const [text, sizes, gauge] of [[STEP, 7, STEP_GAUGE], [PANEL, 4, PANEL_GAUGE]] as const) {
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
    assert.equal(find(PANEL.replace("62 (64, 68, 84) sts at each", "62 (64, 92, 84) sts at each"), 3, 4, PANEL_GAUGE, KNITTER), null);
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

test("no note at the pattern's own gauge, for the panel yoke, or when the yoke is deep enough", () => {
    assert.deepEqual(find(STEP, 3, 7, STEP_GAUGE, STEP_GAUGE)!.notes, []);
    assert.deepEqual(find(PANEL, 3, 4, PANEL_GAUGE, KNITTER)!.notes, []);
    assert.equal(plainRoundsToAdd(50, 62, STEP_GAUGE, { sts: 20, rows: 24 }), 0);
    assert.equal(plainRoundsToAdd(50, 59, STEP_GAUGE, { sts: 20, rows: 24 }), 0);
});

// An open cardigan, as its text comes out of the PDF.
const CARDIGAN =
    "Cast On:  34 sts - all sizes Rows 1-3  Neck ribbing:  (K1, P1)* across 4  (k1, P1)* across, then pick up and knit 3 sts from side of work (37 sts) The 3 extra sts become the front band " +
    "5  K3, P2, pm, P7, pm, P17, pm, P7, pm, P1, pick up and knit 3 sts from side of work (40 sts) 6  Increase Row A: K across (8 sts added) 7  K3, P to the last 3 sts, K3 " +
    "8  Increase Row B: K2, Kfb in next st, until the last 4 sts, Kfb, K3 (10 sts added) 9  K3, P to last 3 sts, K3 Repeat rows 6-9 until 148(166, 184) sts Remove all markers " +
    "Boy:  K1, K2 tog, YO, K19(22, 25), place 32(36, 40) on holder, K40(44, 48), place 32(36, 40)sts on holder, K22(25, 28) " +
    "Girl:  K22(25, 28), place 32(36, 40) on holder, K40(44, 48), place 32(36, 40) on holder, K19(22,25), YO, K2 tog, K1 84(94,104) sts Wrong side:  K3, P to the last 3 sts, K3 " +
    "making a two more buttonholes every 8 th  (10 th , 12 th)  row. SLEEVES distribute the 32(36, 40) sleeve sts and pick up 2 sts from the body - place marker at the center of the underarm 34(38, 42) " +
    "Rows: 1  Knit, decreasing 2 sts at underarm (K2 tog before the marker and ssk after the marker) 34(38, 42) 2-4  K around Repeat: rows 1-4 until 24(26, 28). K 3 rows";
const CARDIGAN_GAUGE = { sts: 19, rows: 27 };
const CARDIGANS: Cardigan[] = [[148, 6, 22, 32, 40, 84, 24], [166, 7, 25, 36, 44, 94, 26], [184, 8, 28, 40, 48, 104, 28]]
    .map(([total, repeats, front, sleeve, back, body, cuff]) => ({ castOn: 34, setup: [2, 7, 17, 7, 1], total, repeats, front, sleeve, back, body, cuff }) as Cardigan);

test("open cardigan 12 month matches the approved table", () => {
    const found = find(CARDIGAN, 3, 3, CARDIGAN_GAUGE, { sts: 22, rows: 31 })!;
    assert.deepEqual(values(found), [
        40, 43, 2, 8, 20, 8, 2, 46, 216,
        29, 48, 56, 48, 32, 32, 48, 56, 48, 29, 120,
        14, 48, 50, 50, 32,
    ]);
    assert.deepEqual(found.notes.map(n => n.text), ["stop after row 7"]);
});

test("the cardigan doesn't change at its own gauge, or if its parts don't add up", () => {
    for (const size of [1, 2, 3]) {
        const found = find(CARDIGAN, size, 3, CARDIGAN_GAUGE, CARDIGAN_GAUGE)!;
        for (const { from, to } of found.placed) assert.equal(to, from);
        assert.deepEqual(found.notes, []);
    }
    assert.equal(find(CARDIGAN.replaceAll("(44, 48)", "(44, 50)"), 3, 3, CARDIGAN_GAUGE, KNITTER), null);
    assert.equal(find(CARDIGAN.replace("P17", "P19"), 3, 3, CARDIGAN_GAUGE, KNITTER), null);
});

test("every part of the cardigan adds up at any gauge", () => {
    for (const old of CARDIGANS) {
        for (let sts = 12; sts <= 32; sts++) {
            const c = rescaleCardigan(old, CARDIGAN_GAUGE, { sts, rows: 28 })!;
            const label = `${old.total} at ${sts}`;
            const ideal = (count: number) => count * sts / 19;
            assert.equal(2 * c.front + 2 * c.sleeve + c.back, c.total, label);
            assert.equal(2 * c.front + c.back, c.body, label);
            assert.equal(c.setup.reduce((a, b) => a + b, 0), c.castOn, label);
            assert.equal(c.castOn + 6 + 18 * Math.floor(c.repeats) + (c.repeats % 1 ? 8 : 0), c.total, label);
            for (const n of [c.castOn, c.sleeve, c.body, c.cuff]) assert.equal(n % 2, 0, label);
            assert.ok(Math.abs(c.total - ideal(old.total)) <= 5, `${label}: yoke ${c.total}`);
            assert.ok(Math.abs(c.body - ideal(old.body)) <= 4, `${label}: body ${c.body}`);
            // Where the sleeves are split off, against the raglan lines.
            assert.ok(Math.abs(c.setup[1] + 4 * c.repeats - c.sleeve) <= 4, `${label}: sleeve ${c.sleeve}`);
        }
    }
});

test("a cardigan yoke that finishes too shallow says how many plain rows to add", () => {
    const found = find(CARDIGAN, 3, 3, CARDIGAN_GAUGE, { sts: 22, rows: 37 })!;
    // 32 rows at 27 are 44 at 37, and the increases take 38.
    assert.deepEqual(found.notes.map(n => n.text), ["stop after row 7, + 6 plain rows before dividing"]);
});

test("every size's buttonhole spacing is off limits to the general rules", () => {
    const { settled } = find(CARDIGAN, 3, 3, CARDIGAN_GAUGE, { sts: 22, rows: 31 })!;
    for (const number of ["8 th", "10 th", "12 th"]) {
        const offset = CARDIGAN.indexOf(number);
        assert.ok(settled!.some(({ start, end }) => offset >= start && offset < end), number);
    }
});

const printedAfter = (found: NonNullable<ReturnType<typeof find>>, offset: number) =>
    found.placed.filter(p => p.offset > offset).sort((a, b) => a.offset - b.offset)[0]!;

test("a yoke that comes out too deep says how often to skip the plain round", () => {
    const found = find(STEP, 3, 7, STEP_GAUGE, { sts: 20, rows: 22 })!;
    // The table the note's wording was approved with: 31 and 28 times, 55 rows.
    const after = (phrase: string, from = 0) => printedAfter(found, STEP.indexOf(phrase, from)).to;
    const second = STEP.lastIndexOf("Work rounds 1 and 2 a total of");
    assert.deepEqual([after("Work rounds 1 and 2 a total of"), after("so you have worked"), after("Work rounds 1 and 2 a total of", second), after("you should have")], [31, 55, 28, 340]);
    assert.deepEqual(found.notes.map(n => n.text), Array(2).fill("skip round 2 every 4th time"));
    assert.deepEqual(found.notes.map(n => STEP.slice(n.offset, n.offset + 2)), ["25", "22"]);
});

test("skipping plain rounds brings the yoke back to its depth", () => {
    const spacing = (rows: number, newRows: number, repeats: number[], sts: number, knitterRows: number) => plainRoundsToSkip(rows, newRows, repeats, STEP_GAUGE, { sts, rows: knitterRows });
    assert.deepEqual(spacing(42, 48, [24, 22], 18, 20), { every: 4, skipped: [6, 5] });
    assert.deepEqual(spacing(50, 50, [25, 22], 16, 18), { every: 5, skipped: [5, 4] });
    assert.deepEqual(spacing(70, 70, [35, 32], 16, 17), { every: 3, skipped: [11, 10] });
    // One round too many isn't worth a note, and neither is a yoke that's too shallow.
    assert.equal(spacing(50, 51, [25, 22], 16, 20), null);
    assert.equal(spacing(50, 62, [31, 28], 20, 28), null);

    for (let size = 1; size <= 7; size++) {
        for (let sts = 12; sts <= 26; sts++) {
            for (let rows = Math.ceil(sts * 1.1); rows <= sts * 1.6; rows++) {
                const found = find(STEP, size, 7, STEP_GAUGE, { sts, rows })!;
                if (!found.notes[0]?.text.startsWith("skip")) continue;
                const { from, to } = printedAfter(found, STEP.indexOf("so you have worked"));
                assert.ok(Math.abs(to / rows - from / 20) * 4 < 0.401, `size ${size} at ${sts}x${rows}: ${to} rows for ${from}`);
            }
        }
    }
});

test("a cardigan yoke that comes out too deep increases on some wrong-side rows", () => {
    const found = find(CARDIGAN, 3, 3, CARDIGAN_GAUGE, { sts: 22, rows: 27 })!;
    // The approved table: 214, then 33 + 46 + 56 + 46 + 33, body 122, sleeve 48 to 32.
    assert.deepEqual(values(found), [
        40, 43, 2, 8, 20, 8, 2, 46, 214,
        30, 46, 56, 46, 33, 33, 46, 56, 46, 30, 122,
        12, 46, 48, 48, 32,
    ]);
    assert.deepEqual(found.notes.map(n => n.text), ["every 5th wrong-side row (row 7 is 1st): Pfb (purl front and back) before and after each marker"]);
});

test("wrong-side increases add up and keep the cardigan's shape at any gauge", () => {
    let deep = 0;
    for (const old of CARDIGANS) {
        for (let sts = 14; sts <= 30; sts++) {
            for (let rows = Math.ceil(sts * 1.1); rows <= sts * 1.6; rows++) {
                const knitter = { sts, rows };
                const c = rescaleDeepCardigan(old, rescaleCardigan(old, CARDIGAN_GAUGE, knitter)!, CARDIGAN_GAUGE, knitter);
                if (!c) continue;
                deep++;
                const label = `${old.total} at ${sts}x${rows}`;
                assert.equal(plainRoundsToAdd(4 * old.repeats, 4 * c.repeats, CARDIGAN_GAUGE, knitter), 0, label);
                const pairs = 2 * c.repeats;
                const extra = Math.floor(pairs / c.wrongSideEvery!);
                assert.ok(extra >= 1, label);
                assert.notEqual(pairs % c.wrongSideEvery!, 0, `${label}: the last wrong-side row takes the markers out`);
                assert.equal(c.castOn + 6 + 18 * Math.floor(pairs / 2) + 8 * (pairs % 2) + 8 * extra, c.total, label);
                assert.equal(2 * c.front + 2 * c.sleeve + c.back, c.total, label);
                assert.equal(c.sleeve % 2 + c.body % 2, 0, label);
                // Where the sleeves are split off, against the raglan lines.
                assert.ok(Math.abs(c.setup[1] + 2 * (pairs + extra) - c.sleeve) <= 2, `${label}: sleeve ${c.sleeve}`);
                const off = (now: number, was: number) => Math.abs(now / sts - was / 19) * 4;
                assert.ok(Math.abs(2 * pairs / rows - 4 * old.repeats / 27) * 4 <= 0.5, `${label}: ${2 * pairs} rows`);
                assert.ok(off(c.body, old.body) <= 0.65, `${label}: body ${c.body}`);
                assert.ok(off(c.sleeve, old.sleeve) <= 0.55, `${label}: sleeve ${c.sleeve}`);
            }
        }
    }
    assert.equal(deep, 307);
});

test("a cardigan yoke that's slightly too deep is left alone if wrong-side increases fit no better", () => {
    // Newborn at 19x25: 0.28 in too deep, but the body and sleeves are exact.
    const knitter = { sts: 19, rows: 25 };
    const usual = rescaleCardigan(CARDIGANS[0]!, CARDIGAN_GAUGE, knitter)!;
    assert.equal(rescaleDeepCardigan(CARDIGANS[0]!, usual, CARDIGAN_GAUGE, knitter), null);
    assert.ok(rescaleDeepCardigan(CARDIGANS[0]!, usual, CARDIGAN_GAUGE, { sts: 19, rows: 23 }));
});
