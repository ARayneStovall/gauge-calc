// Shaping that starts from the section before it. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignShaping, buildShapingTargets } from "./extractStampText.js";
import { findSizeListSlots, type MatchContext } from "./matchRules.js";

// Edinburgh Seamless Dog Sweater: neck, then two more stitches every second
// round up to the chest, which the arm holes are then worked on.
const SIZES = [
    { neck: 38, times: 8, chest: 54 }, { neck: 42, times: 10, chest: 62 }, { neck: 48, times: 12, chest: 72 },
    { neck: 52, times: 14, chest: 80 }, { neck: 58, times: 16, chest: 90 },
];
function sweater(neck: number, times: number, chest: number, first = neck + 2, perEvent = 2) {
    const section = (name: string, stitch_count: number, repeat_multiple: number, shaping_phases: object[] = []) => ({ name, stitch_count, repeat_multiple, row_count: 0, shaping_phases });
    return [
        section("Neck", neck, 2),
        section("Chest", chest, 1, [{ start_stitch_count: first, stitches_per_event: perEvent, event_count: times, interval_rows: 2 }]),
        section("Arm Holes", chest, 1),
    ];
}
// A chest section that prints the count after its first increase round.
function align(sections: any[], sts: number, printed: number, text = `You should now have ${printed} (999) on your needles.`) {
    const context: MatchContext = { patternText: text, slots: findSizeListSlots(text), resolved: { position: 1, totalSizes: 2 } as any };
    return alignShaping(sections, 18, sts, new Map([[1, { start: 0, end: text.length }]]), context);
}
function rescaled(neck: number, times: number, chest: number, sts: number, first = neck + 2, perEvent = 2) {
    const sections = align(sweater(neck, times, chest, first, perEvent), sts, neck + 2);
    const targets = buildShapingTargets(sections[1], 1, 18, sts, 24, 24);
    return {
        first: targets.find(t => t.type === "listed")?.precomputedRescaled,
        times: targets.find(t => t.type === "shaping_event_count")?.precomputedRescaled,
        chest: sections[1].new_stitch_count,
        armHoles: sections[2].new_stitch_count,
    };
}

test("the neck, first increase, repeats and chest match the approved table", () => {
    assert.deepEqual(rescaled(48, 12, 72, 14), { first: 40, times: 9, chest: 56, armHoles: 56 });
    assert.deepEqual(rescaled(48, 12, 72, 17), { first: 48, times: 11, chest: 68, armHoles: 68 });
    assert.deepEqual(rescaled(48, 12, 72, 20), { first: 56, times: 13, chest: 80, armHoles: 80 });
});

test("the increases always land on the chest, within a stitch of its ideal size", () => {
    for (const { neck, times, chest } of SIZES) {
        assert.deepEqual(rescaled(neck, times, chest, 18), { first: neck + 2, times, chest, armHoles: chest });
        for (let sts = 12; sts <= 30; sts++) {
            const r = rescaled(neck, times, chest, sts);
            assert.equal(r.first! - 2 + 2 * r.times!, r.chest);
            assert.ok(Math.abs(r.chest - chest * sts / 18) <= 1.5, `${chest} at ${sts} gave ${r.chest}`);
        }
    }
});

test("shaping that doesn't count from the section before it is left alone", () => {
    for (const sections of [sweater(48, 11, 72), sweater(48, 12, 72, 60)]) {
        assert.equal(align(sections, 17, 50)[1].new_stitch_count, undefined);
    }
    // Step by Step: the only 50 is a needle length.
    assert.equal(align(sweater(48, 12, 72), 17, 50, "Switch to your 50 or 100cm needles.")[1].new_stitch_count, undefined);
    // No count printed for the first round.
    assert.equal(align(sweater(48, 12, 72), 17, 99)[1].new_stitch_count, undefined);
});

test("either start count, and an increase given as -2, come out the same", () => {
    const expected = rescaled(64, 18, 100, 20);
    assert.deepEqual(expected, { first: 74, times: 20, chest: 112, armHoles: 112 });
    assert.deepEqual(rescaled(64, 18, 100, 20, 64), expected);
    assert.deepEqual(rescaled(64, 18, 100, 20, 66, -2), expected);
});

test("a decrease given as -2 isn't turned into a single event", () => {
    const section = { name: "Sleeve", stitch_count: 40, repeat_multiple: 1, row_count: 0, shaping_phases: [{ start_stitch_count: 100, stitches_per_event: -2, event_count: 30, interval_rows: 5 }] };
    assert.equal(buildShapingTargets(section, 0, 18, 18, 24, 24).find(t => t.type === "shaping_event_count")!.precomputedRescaled, 30);
});

test("a k1, p1 rib after the increases gets an even count, even from a neck read as any count", () => {
    for (const { neck, times, chest } of SIZES) {
        for (let sts = 12; sts <= 30; sts++) {
            const sections = sweater(neck, times, chest);
            sections[0]!.repeat_multiple = 1;
            sections[2]!.repeat_multiple = 2;
            const r = align(sections, sts, neck + 2);
            const newNeck = r[0].new_stitch_count ?? r[1].new_start_count;
            assert.equal(r[2].new_stitch_count % 2, 0, `${chest} at ${sts}`);
            assert.equal(r[1].new_start_count, newNeck);
            assert.equal((r[2].new_stitch_count - newNeck) % 2, 0);
            assert.ok(Math.abs(newNeck - neck * sts / 18) <= 1.5, `${neck} at ${sts} gave ${newNeck}`);
            assert.ok(Math.abs(r[2].new_stitch_count - chest * sts / 18) <= 1.5, `${chest} at ${sts} gave ${r[2].new_stitch_count}`);
        }
    }
});

test("a neck another part of the pattern settled isn't moved", () => {
    const sections = sweater(48, 12, 72);
    sections[2]!.repeat_multiple = 2;
    (sections[0] as any).new_stitch_count = 53;
    const r = align(sections, 20, 50);
    assert.equal(r[0].new_stitch_count, 53);
    assert.equal(r[2].new_stitch_count, undefined);
});
