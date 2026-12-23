// Tops split in half under the arms. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";
import type { Gauge } from "./placements.js";
import { readSplitBody, rescaleTimes } from "./splitBody.js";
import { findYoke } from "./yoke.js";

// A split-body top, shortened, with the page break after its first list of repeats.
const BODY = "112 (120) 136 (152) 168 (184) 200 (216)";
const TEXT =
    "SWATCH cast on 25 sts using the long tail co. Repeat from row 1 to row 4 until your swatch measures 10 cm. " +
    `BODY With your 4 mm [US6 / UK8] (80 cm) circular needles, cast on ${BODY} sts using the long cast on method. Round 1: knit all the sts. ` +
    "Round 6: *yo, k4* rep *_* to end of round. Round 8: knit all the sts. Repeat from round 5 to round 8 a total of 16 (16) 17 (17) 18 (18) 19 (19) Example Pattern - Top | No. 1000-000-0000 | (www.tcpdf.org) " +
    "Your work should measure approx. 24 (24) 25.5 (25.5) 27 (27) 28.5 (28.5) cm. " +
    "FRONT & BACK Place a marker after the 56th, 60th, 68th, 76th, 84nd, 92th, 100th, and 108th sts without knitting. " +
    "FRONT Row 1 (RS): SSK, k until 2 sts before the marker, K2TOG. Note: place the 56 (60) 68 (76) 84 (92) 100 (108) back sts on a stitch wire. " +
    "Row 8 (WS): purl all the sts. There are now 50 (54) 62 (70) 78 (86) 94 (102) sts on your 4 mm circular needles. " +
    "Row 12 (WS): purl all the sts. Repeat from row 9 to row 12 a total of 11 (11) 12 (12) 13 (13) 14 (14) times. " +
    `RUFFLED EDGE pick up and knit ${BODY} sts along the lower edge of the top. ` +
    "Round 1: *P 6 (7) 7 (7) 7 (7) 7 (7), k1* rep *_* to end of round. Repeat row 9 a total of 3 times.";
const PATTERN = { sts: 21.5, rows: 26 };

function find(position: number, knitter: Gauge, text = TEXT) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position, totalSizes: 8, labels: [], matchedLabel: null } };
    const found = findYoke(context, [], PATTERN, knitter);
    return found && found.placed.sort((a, b) => a.offset - b.offset).map(p => {
        assert.ok(text.slice(p.offset).startsWith(String(p.from)));
        return p.to;
    });
}

test("size S matches the approved tables", () => {
    // Cast on, repeats, marker, back, front, repeats, pick up, edging repeats.
    assert.deepEqual(find(2, { sts: 20, rows: 28 }), [112, 17, 56, 56, 50, 12, 112, 4]);
    for (const [sts, body] of [[18, 104], [19, 104], [20, 112], [21, 120], [22, 120], [23, 128], [24, 136]] as const) {
        assert.deepEqual(find(2, { sts, rows: 26 }), [body, 16, body / 2, body / 2, body / 2 - 6, 11, body, 3], `${sts}`);
    }
    for (const [rows, body, front, edging] of [[24, 15, 10, 2], [26, 16, 11, 3], [28, 17, 12, 4], [30, 19, 13, 5], [32, 20, 14, 6], [36, 23, 16, 7]] as const) {
        assert.deepEqual(find(2, { sts: 21.5, rows }), [120, body, 60, 60, 54, front, 120, edging], `${rows}`);
    }
});

test("nothing changes at the pattern's gauge, in any size", () => {
    const body = [112, 120, 136, 152, 168, 184, 200, 216], times = [16, 16, 17, 17, 18, 18, 19, 19], front = [11, 11, 12, 12, 13, 13, 14, 14];
    body.forEach((b, i) => assert.deepEqual(find(i + 1, PATTERN), [b, times[i], b / 2, b / 2, b / 2 - 6, front[i], b, 3]));
});

test("the parts fit together at any gauge", () => {
    for (let position = 1; position <= 8; position++) {
        for (let sts = 12; sts <= 34; sts++) {
            const [body, , marker, back, front, , pickUp] = find(position, { sts, rows: 28 }) as [number, number, number, number, number, number, number];
            assert.equal(marker + back, body);
            assert.equal(back % 4, 0);
            assert.equal(front, back - 6);
            // Only XS has a 7-stitch edging, which can't always match.
            const edging = position === 1 ? 7 : 8;
            assert.equal(pickUp % edging, 0);
            assert.ok(Math.abs(pickUp - body) <= (position === 1 ? 3 : 0));
        }
    }
});

test("only the repeats make up the length", () => {
    assert.equal(rescaleTimes({ before: 4, repeated: 4, times: 16 }, PATTERN, { sts: 20, rows: 28 }), 17);
    assert.equal(rescaleTimes({ before: 8, repeated: 4, times: 1 }, PATTERN, { sts: 20, rows: 10 }), 1);
});

test("numbers that don't add up in every size are left to the general rules", () => {
    for (const [from, to] of [["(120) 136", "(120) 138"], ["84nd", "86th"], ["(60) 68", "(60) 70"], ["(54) 62", "(54) 64"], ["pick up and knit 112", "pick up and knit 116"], ["row 9 to row 12", "row 9 until row 12"], ["*yo, k4*", "*yo, k3*"], ["*yo, k4*", "knit"], ["*P 6 (7)", "*P 6 (8)"]] as const) {
        assert.ok(TEXT.includes(from));
        assert.equal(find(2, { sts: 20, rows: 28 }, TEXT.replace(from, to)), null, to);
    }
    assert.equal(find(2, { sts: 20, rows: 0 }), null);
});

test("the stitch repeat is read, not guessed from what the sizes share", () => {
    // Halves of 60 and 80 share 20, but only have to be multiples of 4.
    const body = "120 (160)";
    const text = `cast on ${body} sts. Panel: *P 6 (7), k1*. Round 6: *k4, yo* rep. Repeat from round 5 to round 8 a total of 16 (17) times. ` +
        "Place a marker after the 60th, and 80th sts. Place the 60 (80) back sts on hold. There are now 54 (74) sts. Repeat from row 9 to row 12 a total of 11 (12) times. ";
    const read = (edging: string, knitter: Gauge) => {
        const patternText = text + edging;
        return readSplitBody({ patternText, slots: findSizeListSlots(patternText), resolved: { position: 1, totalSizes: 2, labels: [], matchedLabel: null } }, PATTERN, knitter)?.placed.map(p => p.to) ?? null;
    };
    const edging = `Pick up and knit ${body} sts. Round 1: *P 4 (4), k1* rep.`;
    // The panel in the body isn't the edging. 112 isn't a multiple of 5, so 110.
    assert.deepEqual(read(edging, { sts: 20, rows: 28 }), [112, 17, 56, 56, 50, 12, 110]);
    assert.deepEqual(read(edging, PATTERN), [120, 16, 60, 60, 54, 11, 120]);
    assert.equal(read(`Pick up and knit ${body} sts. Knit 5 rounds.`, PATTERN), null);
});

test("an edging that can't match the body doesn't share its count", () => {
    const context = (position: number): MatchContext => ({ patternText: TEXT, slots: findSizeListSlots(TEXT), resolved: { position, totalSizes: 8, labels: [], matchedLabel: null } });
    const knitter = { sts: 20, rows: 28 };
    // XS casts on 104 and picks up 105.
    assert.equal(readSplitBody(context(1), PATTERN, knitter)!.counts.get(112), undefined);
    assert.equal(readSplitBody(context(2), PATTERN, knitter)!.counts.get(120), 112);
});
