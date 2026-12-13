import assert from "node:assert/strict";
import { test } from "node:test";
import { draftStampKey, scoreStamps, staleEntries, type StampKey } from "./stampScore.js";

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
    assert.deepEqual(counts(score), { expected: 1, right: 0, wrong: 0, missing: 1, extra: 0 });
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
