// Rounds that increase or decrease evenly, worked out from what they start
// with. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findEvenRounds, settleEvenRounds } from "./evenRounds.js";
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
