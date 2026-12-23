// Raglans whose yoke is knit to a length. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import { raglanCounts, readMeasuredRaglan, rescaleMeasuredRaglan, shortRowNote } from "./measuredRaglan.js";
import type { Gauge } from "./placements.js";
import { findYoke } from "./yoke.js";

// A measured raglan, shortened.
const TEXT =
    "One unique, 4 for raglan increases and 7 for sleeve decreases Gauge- 14 stitches x 22 rows on 6.5 mm needles. Or do decrease every (7) rows instead of (6) to gain an extra 1.25” in the sleeve. " +
    "Collar- Using the long tail cast on method C/O 80 stitches on 4.5 mm needles. Knit in 1x1 rib until the ribbing measures 2.5”. K13, place M1, K14, place M2, K26, place M3, K14, place M4, K13 to return to the BOR. " +
    "Neckline shaping- Round 1- K to 2 stitches before M1, M1R, K2 slip marker, K2 M1L, K2 Turn Round 2- P to 2 stitches before M4 M1LP, P2, slip marker, P2 M1RP, P2 turn Round 3- Work this round as you did in round 1 then K2 turn. " +
    "Round 4- Work this round as you did in round 2 then P2 turn. Round 5- Work this round as you did round 3 Round 6- Work this round as you did round 4 After the last turn K to the BOR. " +
    "Yoke- Round 1- K to 2 stitches before M1, M1R, K2 slip marker, K2 M1L. Repeat raglan increases at each marker the same way. Round 2- K all stitches slipping markers as you work them. Repeat rounds 1 and 2 until the yoke measures 12” along the raglan seam. " +
    "Next Round- K to M1, remove marker, K2 turn and P to M4 remove marker, P2. Work flat across the back in stockinette for 4 rows total. " +
    "Splitting for sleeves- place sleeve stitches on scrap yarn stopping 2 stitches before M2. Using backwards loop method C/O 12 underarm stitches, K the front section to M3, remove marker K2. Place sleeve stitches on scrap yarn stopping 2 stitches before M4. " +
    "Using backwards loop method C/O 12 underarm stitches, K to the BOR. You should have about 65 stitches resting on your scrap yarn at this point. " +
    "Body- You should have about 196 stitches on the needles for the body at this point. Work until the work measures 20”. Switch to size 6mm. Work 1x1 rib for 3” " +
    "Sleeves- there should be about 65 stitches depending on the depth of your yoke. Then pick up the 12 stitches from the underarm cast on, as well as 3 of the 4 stitches along the back where you knit the 4 extra rows for a total of 15 picked up stitches. " +
    "Work decreases every 6 th  round. Decrease round- K2 k2tog, K until 4 stitches before BOR marker, SSK, K2 Continue until you have knit (7) decrease rounds, the sleeves should measure 9”. Work in rib for 3”.";
const PATTERN = { sts: 14, rows: 22 };
const OLD = { halfBack: 13, sleeve: 14, increases: 28, underarm: 12, backRows: 4, pickedUp: 3, decreases: 7, every: 6, shortRows: 6 };

function find(knitter: Gauge, patternText = TEXT) {
    const context: MatchContext = { patternText, slots: findSizeListSlots(patternText), resolved: null };
    const found = findYoke(context, [80, 196, 65], PATTERN, knitter);
    if (!found) return null;
    const placed = found.placed.sort((a, b) => a.offset - b.offset);
    for (const p of placed) assert.ok(patternText.slice(p.offset).startsWith(String(p.from)));
    return { to: placed.map(p => p.to), from: placed.map(p => p.from), notes: found.notes };
}

test("matches the approved stamps at 20x28", () => {
    const { to, notes } = find({ sts: 20, rows: 28 })!;
    assert.deepEqual(to, [11, 6, 5, 114, 19, 19, 38, 19, 19, 6, 22, 22, 89, 276, 89, 22, 5, 6, 6, 27, 5, 11]);
    assert.deepEqual(notes, [{ offset: TEXT.indexOf("6- Work"), text: "work rounds 5 and 6 once more", needed: true }]);
});

test("matches the approved gauge table", () => {
    // Cast on, half back, sleeve, front, back rows, underarm, on hold, body,
    // picked up, in all, decreases, every, short rows.
    for (const [sts, rows, ...expected] of [
        [14, 22, 80, 13, 14, 26, 4, 12, 66, 196, 3, 15, 7, 6, 6],
        [12, 18, 68, 11, 12, 22, 4, 12, 54, 168, 3, 15, 6, 6, 4],
        [16, 22, 92, 15, 16, 30, 4, 18, 70, 220, 3, 21, 7, 6, 6],
        [16, 24, 92, 15, 16, 30, 4, 16, 74, 224, 3, 19, 8, 6, 6],
        [18, 24, 104, 17, 18, 34, 4, 20, 78, 244, 3, 23, 8, 6, 6],
        [18, 26, 104, 17, 18, 34, 4, 20, 82, 252, 3, 23, 10, 5, 8],
        [20, 28, 114, 19, 19, 38, 6, 22, 89, 276, 5, 27, 11, 5, 8],
        [22, 30, 126, 20, 23, 40, 6, 24, 99, 296, 5, 29, 12, 5, 8],
        [24, 32, 136, 22, 24, 44, 6, 26, 106, 320, 5, 31, 11, 6, 8],
    ] as Array<[number, number, ...number[]]>) {
        const r = rescaleMeasuredRaglan(OLD, PATTERN, { sts, rows })!;
        const c = raglanCounts(r);
        assert.deepEqual([c.castOn, r.halfBack, r.sleeve, c.front, r.backRows, r.underarm, c.held, c.body, r.pickedUp, c.total, r.decreases, r.every, r.shortRows], expected, `${sts}x${rows}`);
    }
});

test("nothing changes at the pattern's gauge, not even 'about 65'", () => {
    const { from, to, notes } = find(PATTERN)!;
    assert.equal(to.length, 22);
    assert.deepEqual(to, from);
    assert.deepEqual(notes, []);
});

test("the sweater adds up and stays roomy at any gauge", () => {
    for (let sts = 10; sts <= 26; sts++) {
        for (let rows = Math.round(sts * 1.25); rows <= Math.round(sts * 1.7); rows++) {
            const at = `${sts}x${rows}`;
            const [, , , castOn, half, sleeve, front, sleeve2, half2, backRows, underarm, , held, body, , , pickedUp, , , total, every, decreases] = find({ sts, rows })!.to as number[] as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
            assert.equal(half + sleeve + front + sleeve2 + half2, castOn, at);
            assert.equal(castOn % 2, 0, at);
            // The stitches after the increases are split between body and sleeves.
            // "About 65" is really 66, and stays as printed when it doesn't change.
            const onHold = held === 65 && sleeve % 2 === 0 ? 66 : held;
            const increases = (onHold - sleeve + 4) / 2;
            assert.equal(body + 2 * onHold, castOn + 8 * increases + 2 * underarm, at);
            assert.equal(underarm + pickedUp, total, at);
            assert.equal(backRows % 2, 0, at);
            assert.ok(pickedUp < backRows, at);
            const inches = (count: number, printed: number) => (count / sts - printed / 14) * 4;
            assert.ok(Math.abs(inches(castOn, 80)) < 0.5, `${at} cast on`);
            assert.ok(inches(underarm, 12) < 1.11, `${at} underarm ${underarm}`);
            assert.ok(Math.abs(inches(body, 196)) < 4.5, `${at} body ${body}`);
            // The yoke is still 12" along the seam, to the nearest round.
            assert.ok(Math.abs(increases * Math.hypot(8 / rows, 4 / sts) - 28 * Math.hypot(8 / 22, 4 / 14)) < 0.5, `${at} yoke`);
            // The decreases fit in the 9" the pattern gives them.
            assert.ok(decreases * every / rows * 4 <= 9, `${at} sleeve`);
        }
    }
});

test("the short rows' note says which to repeat or leave out", () => {
    assert.equal(shortRowNote(6, 6), null);
    assert.equal(shortRowNote(6, 8), "work rounds 5 and 6 once more");
    assert.equal(shortRowNote(6, 10), "work rounds 5 and 6 twice more");
    assert.equal(shortRowNote(6, 12), "work rounds 5 and 6 3 times more");
    assert.equal(shortRowNote(6, 4), "skip rounds 5 and 6");
    assert.equal(shortRowNote(6, 2), "skip rounds 3-6");
    assert.deepEqual(find({ sts: 12, rows: 18 })!.notes.map(n => n.text), ["skip rounds 5 and 6"]);
    assert.deepEqual(find({ sts: 16, rows: 22 })!.notes, []);
});

test("the notes before the pattern can be missing", () => {
    const text = TEXT.slice(TEXT.indexOf("Collar-"));
    assert.equal(find({ sts: 20, rows: 28 }, text)!.to.length, 19);
});

test("numbers that don't add up, or weren't expected, are left to the general rules", () => {
    for (const [from, to] of [
        ["C/O 80", "C/O 84"], ["K26", "K28"], ["K13, place", "K12, place"], ["about 196", "about 198"], ["about 65 stitches resting", "about 60 stitches resting"], ["total of 15", "total of 16"],
        ["for 4 rows", "for 5 rows"], ["the 4 extra", "the 6 extra"], ["(7) decrease rounds", "(8) decrease rounds"], ["7 for sleeve", "8 for sleeve"], ["(7) rows", "(9) rows"],
        ["Work until the work measures 20”.", "Work 60 rounds."], ["Knit in 1x1 rib", "Knit 6 rounds in 1x1 rib"], ["at each marker the same way", "at M1 and M3 only"],
    ] as const) {
        assert.ok(TEXT.includes(from), from);
        assert.equal(find({ sts: 20, rows: 28 }, TEXT.replace(from, to)), null, to);
    }
});

test("a missing or mistyped gauge is left to the general rules", () => {
    for (const knitter of [{ sts: 20, rows: 0 }, { sts: 0, rows: 28 }, { sts: 20, rows: 2800 }, { sts: 2000, rows: 28 }]) assert.equal(find(knitter), null);
});

test("a gauge the sweater can't be fitted to is left to the general rules", () => {
    // Swapped, and so tall that the underarm all but disappears.
    for (const knitter of [{ sts: 22, rows: 14 }, { sts: 28, rows: 20 }, { sts: 14, rows: 32 }]) assert.equal(find(knitter), null, `${knitter.sts}x${knitter.rows}`);
    // Unusual, but believable.
    for (const knitter of [{ sts: 20, rows: 24 }, { sts: 18, rows: 22 }, { sts: 16, rows: 30 }]) assert.ok(find(knitter), `${knitter.sts}x${knitter.rows}`);
    // Whatever is worked out, the body and cuff are near the pattern's.
    for (let sts = 8; sts <= 40; sts++) {
        for (let rows = 8; rows <= 60; rows++) {
            const fresh = rescaleMeasuredRaglan(OLD, PATTERN, { sts, rows });
            if (!fresh) continue;
            const { body, cuff } = raglanCounts(fresh);
            assert.ok(Math.abs(body / sts * 4 - 56) <= 5, `${sts}x${rows} body ${body}`);
            assert.ok(Math.abs(cuff / sts * 4 - 66 / 14 * 4) <= 1, `${sts}x${rows} cuff ${cuff}`);
        }
    }
});

test("the general rules leave the whole sweater alone", () => {
    const { settled } = readMeasuredRaglan({ patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: null }, PATTERN, { sts: 20, rows: 28 })!;
    const [{ start, end }] = settled as [{ start: number; end: number }];
    assert.ok(TEXT.slice(start).startsWith("80 stitches"));
    assert.ok(TEXT.slice(end).startsWith(") decrease rounds"));
});

test("a second piece in the same PDF keeps its own counts", () => {
    const text = TEXT + " Cowl- C/O 80 stitches. Work 12 rounds.";
    const found = readMeasuredRaglan({ patternText: text, slots: findSizeListSlots(text), resolved: null }, PATTERN, { sts: 20, rows: 28 })!;
    const cowl = text.indexOf("Cowl-");
    assert.equal(found.placed.length, 22);
    assert.ok(found.placed.every(p => p.offset < cowl));
    assert.ok(found.settled!.every(s => s.end < cowl));
    assert.ok(found.countsWithin!.end < cowl);
});
