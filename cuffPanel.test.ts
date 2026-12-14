// A panel in the middle of the top of a sock. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { findCuffPanel, rescalePanel } from "./cuffPanel.js";
import { stampPattern } from "./extractStampText.js";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";

// RYE, shortened.
const ROUNDS = [36, 40, 44, 52, 60, 64, 72];
const NAMES = ["Newborn", "Baby", "Toddler", "Child", "S", "M", "L"];
const PANEL = "k3 (3, 4, 4, 6, 7, 8), p12 (14, 14, 18, 18, 18, 20), knit to end";
const TEXT =
    "cuff: Using smaller needles cast on 36 (40, 44, 52, 60, 64, 72) sts, PM and join for working in the round. Work in 1x1 rib (k1, p1) for 1 inch. " +
    `Set-up round: ${PANEL} Round 1: knit Round 2: ${PANEL} Work rounds 1-2 until cuff measures 2 inches. ` +
    "heel flap: Set-up: k18 (20, 22, 26, 30, 32, 36), place these stitches on hold. You will work back and forth in rows over the next 18 (20, 22, 26, 30, 32, 36) sts.";

function find(size: number, newRound: number | undefined, text = TEXT) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: size, totalSizes: 7, labels: NAMES, matchedLabel: null } };
    const placed = findCuffPanel(context, castOn => castOn.value === ROUNDS[size - 1] ? newRound : undefined);
    for (const { offset, from } of placed) assert.ok(text.slice(offset).startsWith(String(from)));
    return placed.map(p => p.to);
}

test("the panel matches the approved table, in both rounds", () => {
    // Half the new cast-on, then the side and the panel.
    const approved: Array<Array<[number, number, number]>> = [
        [[11, 2, 7], [13, 2, 9], [14, 3, 8], [16, 2, 12], [19, 4, 11], [20, 4, 12], [23, 5, 13]],
        [[16, 3, 10], [18, 3, 12], [19, 3, 13], [23, 4, 15], [26, 5, 16], [28, 6, 16], [32, 7, 18]],
        [[23, 4, 15], [25, 4, 17], [28, 5, 18], [33, 5, 23], [38, 8, 22], [40, 9, 22], [45, 10, 25]],
    ];
    for (const sizes of approved) sizes.forEach(([half, side, panel], i) => {
        assert.deepEqual(find(i + 1, 2 * half), [2 * half, side, panel, side, panel], `${NAMES[i]} ${half}`);
    });
});

test("nothing changes at the pattern's gauge", () => {
    ROUNDS.forEach((round, i) => {
        const [castOn, side, panel] = find(i + 1, round) as [number, number, number];
        assert.equal(castOn, round);
        assert.equal(2 * side + panel, round / 2);
        assert.deepEqual([side, panel], [[3, 12], [3, 14], [4, 14], [4, 18], [6, 18], [7, 18], [8, 20]][i]);
    });
});

test("the panel is always in the middle and within a stitch of its width", () => {
    for (const [side, panel] of [[3, 12], [3, 14], [4, 14], [4, 18], [6, 18], [7, 18], [8, 20]] as const) {
        const half = 2 * side + panel;
        for (let newHalf = 5; newHalf <= 80; newHalf++) {
            const fresh = rescalePanel(side, panel, 2 * newHalf)!;
            assert.equal(2 * fresh.side + fresh.panel, newHalf);
            if (newHalf * side / half >= 0.5) assert.ok(Math.abs(fresh.panel - panel * newHalf / half) <= 1, `${side} ${panel} ${newHalf}`);
        }
    }
});

test("a round that can't be halved, or has no room, is left alone", () => {
    assert.equal(rescalePanel(6, 18, 37), null);
    assert.equal(rescalePanel(6, 18, 4), null);
    assert.equal(rescalePanel(6, 18, 0), null);
    assert.deepEqual(find(5, undefined), []);
});

test("a panel that isn't in the middle of half the round in every size is left alone", () => {
    assert.deepEqual(find(5, 38, TEXT.replaceAll("p12 (14, 14, 18, 18, 18, 20)", "p12 (14, 14, 18, 18, 18, 22)")), []);
    assert.deepEqual(find(5, 38, TEXT.replace("cast on", "you have")), []);
    assert.deepEqual(find(5, 38, TEXT.replaceAll("knit to end", "knit to marker")), []);
});

test("the cast-on can say stitches", () => {
    assert.deepEqual(find(5, 38, TEXT.replace("72) sts, PM", "72) stitches, PM")), [38, 4, 11, 4, 11]);
});

const section = (name: string, source_quote: string, stitch_count: number, repeat_multiple: number) => ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple, row_repeat_multiple: 1 });
const CUFF = section("cuff", "cuff: Using smaller", 60, 2);
const HEEL = section("heel flap", "heel flap: Set-up", 30, 1);
const FOOT = section("foot", "foot: Work in pattern", 60, 2);

// Size S at 20x28, with whatever sections the parse found.
async function stamp(sections: object[]) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([900, 800]);
    ["sizing: Newborn (Baby, Toddler, Child, Adult S, M, L).", ...`${TEXT} foot: Work in pattern over 36 (40, 44, 52, 60, 64, 72) sts.`.split(/(?<=\.) |(?=Round \d:)/)].forEach((line, i) => page.drawText(line, { x: 40, y: 700 - 20 * i, size: 8, font }));
    const parsed = { stitches_per_4in: 32, rows_per_4in: 46, stitch_count: 60, sections: { sections } };
    const { stamps } = await stampPattern(Buffer.from(await doc.save()), 20, 28, 0, "S", parsed);
    return stamps.sort((a, b) => a.numberOffset - b.numberOffset).map(s => [s.originalNumber, s.rescaledNumber]);
}
const PANEL_STAMPS = [["6", 4], ["18", 11], ["6", 4], ["18", 11]];

test("the new numbers are drawn on the page", async () => {
    assert.deepEqual(await stamp([CUFF, HEEL, FOOT]), [["60", 38], ...PANEL_STAMPS, ["30", 19], ["30", 19], ["60", 38]]);
});

test("the panel never changes without its cast-on", async () => {
    // The parse misses the cuff, or its count, and only the foot has the round.
    for (const sections of [[HEEL, FOOT], [{ ...CUFF, stitch_count: 0 }, HEEL, FOOT]]) {
        assert.deepEqual((await stamp(sections)).slice(0, 5), [["60", 38], ...PANEL_STAMPS]);
    }
    // With no section on the round, there's no new count for either.
    assert.deepEqual((await stamp([HEEL])).filter(([from]) => from !== "30"), []);
});

test("the cast-on goes by its own section's multiple", async () => {
    // A multiple of 8 would give 36 for both.
    assert.deepEqual((await stamp([{ ...FOOT, repeat_multiple: 8 }, CUFF, HEEL])).slice(0, 5), [["60", 38], ...PANEL_STAMPS]);
});
