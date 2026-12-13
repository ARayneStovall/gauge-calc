import assert from "node:assert/strict";
import { test } from "node:test";
import { draftStampKey, followMovedEntries, formatStampMistakes, formatStampReport, parseStampKey, scoreStampRuns, scoreStamps, staleEntries, type StampKey } from "./stampScore.js";

const TEXT = "Cast on 72 sts. Work 25 rounds. Put 52 sts on hold. K2 for the edge.";
const at = (number: string) => TEXT.indexOf(number);
const stamp = (from: number, to: number) => ({ page: 1, numberOffset: at(String(from)), originalNumber: String(from), rescaledNumber: to, text: "some text" });
const entry = (from: number, to: number, approved = true) => ({ page: 1, offset: at(String(from)), from, to, near: "", approved });
const note = { page: 1, offset: at("25"), text: "+ 8 plain rounds before dividing" };
const key: StampKey = {
    file: "a.pdf", size: "C", knitter: { sts: 20, rows: 28 },
    stamps: [entry(72, 92), entry(25, 31), entry(52, 66)],
    notes: [{ ...note, approved: true }],
};
const counts = ({ mistakes, ...score }: ReturnType<typeof scoreStamps>) => score;

test("stamps that match the key are all right", () => {
    const score = scoreStamps(key, { stamps: [stamp(72, 92), stamp(25, 31), stamp(52, 66)], notes: [note] });
    assert.deepEqual(score, { expected: 4, right: 4, wrong: 0, missing: 0, extra: 0, mistakes: [] });
});

test("wrong, missing and extra stamps are told apart", () => {
    const score = scoreStamps(key, { stamps: [stamp(72, 90), stamp(25, 31), stamp(2, 3)], notes: [{ ...note, text: "+ 6 plain rounds before dividing" }] });
    assert.deepEqual(counts(score), { expected: 4, right: 1, wrong: 2, missing: 1, extra: 1 });
    assert.equal(score.mistakes.length, 4);
    assert.deepEqual(counts(scoreStamps({ ...key, notes: [] }, { stamps: [], notes: [note] })), { expected: 3, right: 0, wrong: 0, missing: 3, extra: 1 });
    assert.deepEqual(counts(scoreStamps({ ...key, stamps: [] }, { stamps: [], notes: [] })), { expected: 1, right: 0, wrong: 0, missing: 1, extra: 0 });
});

test("stamping a number with its own value is the same as leaving it", () => {
    const score = scoreStamps({ ...key, stamps: [entry(25, 31), entry(52, 52)], notes: [] }, { stamps: [stamp(72, 72), stamp(25, 25)], notes: [] });
    assert.deepEqual(counts(score), { expected: 2, right: 1, wrong: 0, missing: 1, extra: 0 });
    // One that was checked and should stay is wrong if it changes.
    assert.equal(scoreStamps({ ...key, stamps: [entry(52, 52)], notes: [] }, { stamps: [stamp(52, 60)], notes: [] }).wrong, 1);
});

test("entries nobody has checked don't count either way", () => {
    const unchecked = { ...key, stamps: [entry(72, 92), entry(25, 31, false)], notes: [{ ...note, approved: false }] };
    for (const stamps of [[stamp(72, 92)], [stamp(72, 92), stamp(25, 40)]]) {
        assert.deepEqual(counts(scoreStamps(unchecked, { stamps, notes: [] })), { expected: 1, right: 1, wrong: 0, missing: 0, extra: 0 });
    }
});

test("entries that no longer point at their number are found", () => {
    assert.deepEqual(staleEntries(key, TEXT), []);
    assert.equal(staleEntries(key, " " + TEXT).length, 3);
    // "2" inside "72" isn't a 2.
    assert.equal(staleEntries({ ...key, stamps: [{ ...entry(72, 92), offset: at("72") + 1, from: 2 }] }, TEXT).length, 1);
});

test("a draft lists the changes, unchecked, and keeps what was approved", () => {
    const stamped = { stamps: [stamp(72, 90), stamp(25, 31), stamp(52, 52)], notes: [note] };
    const draft = draftStampKey(key, stamped, TEXT);
    assert.deepEqual(draft.stamps.map(s => [s.from, s.to, s.approved]), [[72, 90, false], [25, 31, false]]);
    assert.deepEqual(draft.notes.map(n => n.approved), [false]);
    assert.equal(draft.stamps[0]!.near, "Cast on [72] sts. Work 25 rounds. Put 52 s");
    const redone = draftStampKey(key, stamped, TEXT, { ...key, stamps: [entry(72, 92)] });
    assert.deepEqual(redone.stamps.map(s => [s.from, s.to, s.approved]), [[72, 92, true], [25, 31, false]]);
    assert.deepEqual(redone.notes.map(n => n.approved), [true]);
});

test("two notes about the same number are each scored", () => {
    const [stop, extra] = [{ page: 1, offset: 5, text: "stop after row 7" }, { page: 1, offset: 5, text: "every 5th wrong-side row" }];
    const both = { ...key, stamps: [], notes: [{ ...stop, approved: true }, { ...extra, approved: true }] };
    const score = (notes: typeof stop[], k: StampKey = both) => counts(scoreStamps(k, { stamps: [], notes }));
    assert.deepEqual(score([stop, extra]), { expected: 2, right: 2, wrong: 0, missing: 0, extra: 0 });
    assert.deepEqual(score([extra, stop]), { expected: 2, right: 2, wrong: 0, missing: 0, extra: 0 });
    assert.deepEqual(score([extra]), { expected: 2, right: 1, wrong: 0, missing: 1, extra: 0 });
    assert.deepEqual(score([stop, { ...extra, text: "every 4th wrong-side row" }]), { expected: 2, right: 1, wrong: 1, missing: 0, extra: 0 });
    const one = { ...both, notes: [both.notes[0]!] };
    assert.deepEqual(score([stop, extra], one), { expected: 1, right: 1, wrong: 0, missing: 0, extra: 1 });
    // Drafting again adds the second note without losing the first.
    assert.deepEqual(draftStampKey(key, { stamps: [], notes: [stop, extra] }, TEXT, one).notes.map(n => [n.text, n.approved]), [[stop.text, true], [extra.text, false]]);
});

test("approved entries follow their numbers when the text shifts", () => {
    const pattern = "Knit every round until the piece measures the length you want it to be. Cast on 72 sts for the body, and join to work in the round without twisting. Put 52 sts on hold for the sleeve, and carry on as before.";
    const drawn = [72, 52].map(n => ({ ...stamp(72, 92), numberOffset: pattern.indexOf(String(n)), originalNumber: String(n), rescaledNumber: n + 14 }));
    const drafted = draftStampKey(key, { stamps: drawn, notes: [] }, pattern);
    const approved = { ...drafted, stamps: drafted.stamps.map(s => ({ ...s, approved: true })) };
    assert.deepEqual(followMovedEntries(approved, pattern), { key: approved, lost: [] });

    // One number only moved. The words by the other changed too, so it has to
    // be checked again.
    const shifted = pattern.replace("sts for the body", "stitches for the body");
    const reworded = "New. " + shifted;
    const { key: followed, lost } = followMovedEntries(approved, reworded);
    assert.deepEqual(lost.map(e => "from" in e && e.from), [72]);
    assert.deepEqual(followed.stamps.map(s => [s.from, reworded.slice(s.offset, s.offset + 2), s.approved]), [[52, "52", true]]);
    assert.deepEqual(staleEntries(followed, reworded), []);
});

test("a moved number's note goes with it, and one that could be either of two places is lost", () => {
    const long = "Knit every round until the piece measures the length you want it to be. Work 25 rounds in pattern, ending with a purl round as before.";
    const offset = long.indexOf("25");
    const drafted = draftStampKey(key, { stamps: [{ ...stamp(25, 31), numberOffset: offset }], notes: [{ ...note, offset }] }, long);
    const approved = { ...drafted, stamps: [{ ...drafted.stamps[0]!, approved: true }], notes: [{ ...drafted.notes[0]!, approved: true }] };
    const moved = followMovedEntries(approved, "New. " + long);
    assert.deepEqual([moved.key.stamps[0]!.offset, moved.key.notes[0]!.offset, moved.lost.length], [offset + 5, offset + 5, 0]);
    assert.equal(followMovedEntries(approved, `New. ${long} ${long}`).lost.length, 2);
});

test("a run that fails is reported with its number and reason, and the rest are scored", async () => {
    const stamped = { stamps: [stamp(72, 92), stamp(25, 31)], notes: [note] };
    const runs = await scoreStampRuns(key, [{ run: 1, error: "429 quota" }, { run: 2, parse: "bad" }, { run: 3, parse: "good" }], async parse => {
        if (parse === "bad") throw new Error("can't draw that");
        return stamped;
    });
    const result = { label: "a, C at 20x28", runs };
    const mistakes = formatStampMistakes(result);
    assert.deepEqual(mistakes.slice(0, 3), ["  stamps, a, C at 20x28, run 1: FAILED (429 quota)", "  stamps, a, C at 20x28, run 2: FAILED (can't draw that)", "  stamps, a, C at 20x28, run 3: 3/4"]);
    assert.match(mistakes[3]!, /missing: page 1, 52 should be 66/);
    assert.match(formatStampReport([result]).at(-1)!, /75\.0%  2 run\(s\) failed/);
});

test("nothing to score isn't reported as 0%", () => {
    const skipped = formatStampReport([{ label: "a", runs: [], skipped: "no saved parses" }]);
    assert.match(skipped[0]!, /not scored/);
    assert.doesNotMatch(skipped.join(), /0\.0%/);
    assert.match(skipped.at(-1)!, /skipped: no saved parses/);
    const failed = formatStampReport([{ label: "a", runs: [{ run: 1, error: "x" }] }]);
    assert.match(failed.at(-1)!, /not scored  1 run\(s\) failed/);
});

test("a key that isn't complete is refused", () => {
    assert.deepEqual(parseStampKey(JSON.stringify(key)), key);
    assert.throws(() => parseStampKey("{bad"));
    assert.throws(() => parseStampKey(JSON.stringify({ ...key, notes: undefined })), /notes/);
});
