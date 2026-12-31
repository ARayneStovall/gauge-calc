// Rounds that increase or decrease evenly, worked out from what they start
// with. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "./extractStampText.js";
import { findEvenRounds, settleEvenRounds } from "./evenRounds.js";
import { alignSections } from "./alignSections.js";
import { findSizeListSlots, type MatchContext } from "../rules/matchRules.js";

// The knitter's size is the second of four.
const context = (text: string): MatchContext => ({
    patternText: text, slots: findSizeListSlots(text),
    resolved: { position: 2, totalSizes: 4, labels: ["S", "M", "L", "XL"], matchedLabel: "M" },
});

// Works out `text` with the knitter's cast-on stamped as `castOn`, giving each
// new number with the one printed there.
function work(text: string, printedCastOn: string, castOn: number) {
    const read = context(text);
    const { fixes, notes } = settleEvenRounds(read, findEvenRounds(read), new Map([[text.indexOf(printedCastOn), castOn]]));
    return { fixes: [...fixes].sort(([a], [b]) => a - b).map(([offset, to]) => `${/^\d+/.exec(text.slice(offset))![0]}>${to}`), notes: notes.map(n => n.text) };
}

const paragraphs = (name: string, rows: Array<[number, number, string?]>, knits: number) => `${name}: ` + ["S", "M", "L", "XL"].map((size, i) => {
    const [increased, total, end = "to end"] = rows[i]!;
    return `Size ${size}: *[K${knits}, LL1]; rep from * ${end} - ${increased} sts increased, ${total} sts`;
}).join(" ");

const YOKE = "Cast on 90 (108, 120, 132) sts. "
    + paragraphs("Increase round 1", [[30, 120], [36, 144], [40, 160], [44, 176]], 3) + " Knit 4 rnds. "
    + paragraphs("Increase round 2", [[60, 180], [72, 216], [80, 240], [88, 264]], 2) + " Knit 4 rnds.";

test("each round starts from the one before, in the knitter's own paragraph", () => {
    assert.deepEqual(work(YOKE, "108,", 120), { fixes: ["36>40", "144>160", "72>80", "216>240"], notes: [] });
});

test("stitches left after the last repeat are noted", () => {
    assert.deepEqual(work(YOKE, "108,", 121).notes, ["40 reps, then k1", "80 reps, then k1"]);
});

test("a printed knit at the end of the round is changed with the rest", () => {
    const text = "Cast on 90 (108, 120, 132) sts. " + paragraphs("Increase", [[11, 101, "to last 2 sts, k2"], [13, 121, "to last 4 sts, k4"], [14, 134, "to last 8 sts, k8"], [16, 148, "to last 4 sts, k4"]], 8);
    assert.deepEqual(work(text, "108,", 123), { fixes: ["4>3", "4>3", "13>15", "121>138"], notes: [] });
});

test("a printed knit at the end that comes to nothing is noted", () => {
    const text = "Cast on 94 (112, 124, 136) sts. Next round: *K3, m1; rep from * to last 4 sts, k4. 124 (148, 164, 180) sts.";
    assert.deepEqual(work(text, "112,", 120), { fixes: ["4>0", "4>0", "148>160"], notes: ["rep to end"] });
    // Two numbers that disagree are a misprint, left as printed.
    assert.deepEqual(work(text.replace("k4.", "k2."), "112,", 120).fixes, []);
});

test("a total in a size list is worked out too", () => {
    const text = "Cast on 90 (108, 120, 132) sts. Next round: *K2, m1; rep from * to the end of the round. 135 (162, 180, 198) sts.";
    assert.deepEqual(work(text, "108,", 120), { fixes: ["162>180"], notes: [] });
});

test("the last round is matched to the body and sleeves it splits into", () => {
    // 108 (126, 144, 162) is twice each of 24 + 30, 28 + 35 and so on.
    const text = "Cast on 96 (112, 128, 144) sts. Next round: *K8, m1; rep from * to end. 108 (126, 144, 162) sts. Place 24 (28, 32, 36) sleeve sts on hold, knit 30 (35, 40, 45) sts.";
    const read = context(text);
    const settle = (sleeve: number, body: number) => settleEvenRounds(read, findEvenRounds(read),
        new Map([[text.indexOf("112,"), 120], [text.indexOf("(28,") + 1, sleeve], [text.indexOf("35,"), body]]));
    assert.equal(settle(30, 37).fixes.get(text.indexOf("126,")), 134);
    assert.deepEqual(settle(30, 37).notes.map(n => n.text), ["14 reps, then k8"]);
    // Parts far from what the round can make are left out of it.
    assert.equal(settle(30, 30).fixes.get(text.indexOf("126,")), 135);
});

test("a list with a size that can't be read is not taken for the sleeves", () => {
    // Read as no stitches, "-" would make twice 0 + 54 the first size's 108.
    const text = "Cast on 96 (112, 128, 144) sts. Next round: *K8, m1; rep from * to end. 108 (126, 144, 162) sts. Place - (28, 32, 36) sleeve sts on hold, knit 54 (35, 40, 45) sts.";
    const read = context(text);
    const { fixes } = settleEvenRounds(read, findEvenRounds(read),
        new Map([[text.indexOf("112,"), 120], [text.indexOf("(28,") + 1, 30], [text.indexOf("35,"), 37]]));
    assert.equal(fixes.get(text.indexOf("126,")), 135);
});

test("nothing changes unless the numbers add up in every size", () => {
    // The third size's total is a misprint.
    const misprint = YOKE.replace("40 sts increased, 160", "40 sts increased, 162");
    assert.deepEqual(work(misprint, "108,", 120).fixes, []);
    // A cast-on that doesn't lead to the first round.
    assert.deepEqual(work(YOKE.replace("120, 132)", "124, 132)"), "108,", 120).fixes, []);
});

test("nothing changes without a new number to start from", () => {
    const read = context(YOKE);
    assert.equal(settleEvenRounds(read, findEvenRounds(read), new Map()).fixes.size, 0);
});

// The yoke's rounds make its total, and the body is that less the sleeves,
// plus the underarms: worked from 216 scaled on its own it would be 2 out.
test("the body at the underarms is worked out from the yoke the rounds make", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([900, 800]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const round = (name: string, rows: Array<[number, number]>, knits: number) => [name, ...["S", "M", "L", "XL"].map((size, i) =>
        `Size ${size}: *[K${knits}, LL1]; rep from * to end - ${rows[i]![0]} sts increased, ${rows[i]![1]} sts`)];
    const lines = [
        "Sizes: S (M, L, XL)",
        "Neckband",
        "Cast on 90 (108, 120, 132) sts.",
        "Yoke",
        ...round("Increase round 1", [[30, 120], [36, 144], [40, 160], [44, 176]], 3),
        ...round("Increase round 2", [[60, 180], [72, 216], [80, 240], [88, 264]], 2),
        "Separate body and sleeves: Place 40 (48, 54, 58) sleeve sts onto waste yarn, CO 8 (8, 8, 8) sts for underarm,",
        "place new BOR marker, CO another 8 (8, 8, 8) sts for underarm, knit 50 (60, 66, 74) sts, place next",
        "40 (48, 54, 58) sleeve sts onto waste yarn, CO 16 (16, 16, 16) sts for underarm, knit to end - 132 (152, 164, 180) body sts.",
        "Body",
        "Knit until the body measures 8 inches.",
    ];
    lines.forEach((line, i) => page.drawText(line, { x: 30, y: 760 - 18 * i, size: 10, font }));
    const section = (name: string, source_quote: string, stitch_count: number) =>
        ({ name, source_quote, stitch_count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, shaping_phases: [] });
    const parsed = { stitches_per_4in: 19, rows_per_4in: 28, stitch_count: 0, sizes: ["S", "M", "L", "XL"], sections: { sections: [
        section("Neckband", "Neckband Cast on", 108), section("Yoke", "Yoke Increase round", 216), section("Body", "Body Knit until", 152),
    ] } };
    const { stamps } = await stampPattern(Buffer.from(await doc.save()), 21, 28, 0, "M", parsed as any);
    const drawn = stamps.map(s => `${s.originalNumber}>${s.rescaledNumber}`);
    // 119 cast on makes 158, then 237; 216 scaled on its own would be 239.
    const value = (was: number) => Number(drawn.find(d => d.startsWith(`${was}>`))!.split(">")[1]);
    assert.equal(value(216), 237, `${drawn}`);
    assert.equal(value(152), 237 - 2 * value(48) + 2 * value(8) + value(16), `${drawn}`);
});

test("a section that reaches a count twice ends on the last total worked out for it", () => {
    const text = "Yoke 216 sts. Yoke 216 sts.";
    const parsed = { stitches_per_4in: 19, rows_per_4in: 28, sections: { sections: [
        { name: "Yoke", stitch_count: 216, row_count: 0, shaping_phases: [] },
    ] } };
    const { sectionList } = alignSections(parsed as any, 21, 28, new Map([[0, { start: 0, end: text.length }]]), context(text), [], [
        { offset: 5, was: 216, now: 237 }, { offset: 19, was: 216, now: 238 },
    ]);
    assert.equal((sectionList[0] as { new_stitch_count?: number }).new_stitch_count, 238);
});
