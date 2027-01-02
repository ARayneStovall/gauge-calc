import assert from "node:assert/strict";
import { test } from "node:test";
import { differencesFrom, draftStampKey, followMovedEntries, formatStampMistakes, formatStampReport, parseStampKey, scoreStampRuns, scoreStamps, staleEntries, type StampKey } from "./stampScore.js";

const TEXT = "Cast on 72 sts. Work 25 rounds. Put 52 sts on hold. K2 for the edge.";
const at = (number: string) => TEXT.indexOf(number);
const stamp = (from: number, to: number) => ({ page: 1, numberOffset: at(String(from)), originalNumber: String(from), rescaledNumber: to, text: "some text" });
const entry = (from: number, to: number, approved = true) => ({ page: 1, offset: at(String(from)), from, to, near: "", approved });
const note = { page: 1, offset: at("25"), text: "+ 8 plain rounds before dividing" };
const key: StampKey = {
    file: "a.pdf", size: "C", knitter: { sts: 20, rows: 28 },
    stamps: [entry(72, 92), entry(25, 31), entry(52, 66)],
    notes: [{ ...note, from: 25, near: "", approved: true }],
};
const counts = ({ mistakes, ...score }: ReturnType<typeof scoreStamps>) => score;

test("stamps that match the key are all right", () => {
    const score = scoreStamps(key, { stamps: [stamp(72, 92), stamp(25, 31), stamp(52, 66)], notes: [note] });
    assert.deepEqual(score, { expected: 4, right: 4, fits: 0, wrong: 0, missing: 0, extra: 0, mistakes: [] });
});

test("wrong, missing and extra stamps are told apart", () => {
    const score = scoreStamps(key, { stamps: [stamp(72, 90), stamp(25, 31), stamp(2, 3)], notes: [{ ...note, text: "+ 6 plain rounds before dividing" }] });
    assert.deepEqual(counts(score), { expected: 4, right: 1, fits: 0, wrong: 2, missing: 1, extra: 1 });
    assert.equal(score.mistakes.length, 4);
    assert.deepEqual(counts(scoreStamps({ ...key, notes: [] }, { stamps: [], notes: [note] })), { expected: 3, right: 0, fits: 0, wrong: 0, missing: 3, extra: 1 });
    assert.deepEqual(counts(scoreStamps({ ...key, stamps: [] }, { stamps: [], notes: [] })), { expected: 1, right: 0, fits: 0, wrong: 0, missing: 1, extra: 0 });
});

test("a stamp that differs from the key is accepted if the sums fit", () => {
    const stamped = { stamps: [stamp(72, 90), stamp(25, 31), stamp(52, 64)], notes: [note] };
    const score = scoreStamps(key, stamped, (offset, newValue) => offset === at("72") && newValue(offset) === 90 ? "fits" : "breaks");
    assert.deepEqual(counts(score), { expected: 4, right: 2, fits: 1, wrong: 1, missing: 0, extra: 0 });
    assert.match(score.mistakes[0]!, /^fits the sums: page 1, 72, key says 92, got 90/);
    assert.match(score.mistakes[1]!, /^wrong: .*doesn't add up/);
    // A number left alone is still missing, whatever the sums say.
    assert.equal(scoreStamps(key, { stamps: [], notes: [note] }, () => "fits").missing, 3);
});

test("stamping a number with its own value is the same as leaving it", () => {
    const score = scoreStamps({ ...key, stamps: [entry(25, 31), entry(52, 52)], notes: [] }, { stamps: [stamp(72, 72), stamp(25, 25)], notes: [] });
    assert.deepEqual(counts(score), { expected: 2, right: 1, fits: 0, wrong: 0, missing: 1, extra: 0 });
    // One that was checked and should stay is wrong if it changes.
    assert.equal(scoreStamps({ ...key, stamps: [entry(52, 52)], notes: [] }, { stamps: [stamp(52, 60)], notes: [] }).wrong, 1);
});

test("entries nobody has checked don't count either way", () => {
    const unchecked = { ...key, stamps: [entry(72, 92), entry(25, 31, false)], notes: [{ ...key.notes[0]!, approved: false }] };
    for (const stamps of [[stamp(72, 92)], [stamp(72, 92), stamp(25, 40)]]) {
        assert.deepEqual(counts(scoreStamps(unchecked, { stamps, notes: [] })), { expected: 1, right: 1, fits: 0, wrong: 0, missing: 0, extra: 0 });
    }
});

test("entries that no longer point at their number are found", () => {
    assert.deepEqual(staleEntries(key, TEXT), []);
    assert.equal(staleEntries(key, " " + TEXT).length, 4);
    // A note's number can be one that isn't stamped.
    assert.equal(staleEntries({ ...key, stamps: [] }, " " + TEXT).length, 1);
    // "2" inside "72" isn't a 2.
    assert.equal(staleEntries({ ...key, stamps: [{ ...entry(72, 92), offset: at("72") + 1, from: 2 }], notes: [] }, TEXT).length, 1);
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

test("drafting again never changes or removes what's in the key", () => {
    // Corrected but not approved yet, and one added by hand that isn't stamped.
    const mine = { ...key, stamps: [entry(72, 92, false), entry(52, 66, false)], notes: [{ ...key.notes[0]!, text: "my wording", approved: false }], lost: [entry(25, 33)] };
    const stamped = { stamps: [stamp(72, 90), stamp(25, 31)], notes: [note] };
    const redone = draftStampKey(key, stamped, TEXT, mine);
    assert.deepEqual(redone.stamps.map(s => [s.from, s.to]), [[72, 92], [25, 31], [52, 66]]);
    assert.deepEqual(redone.notes.map(n => n.text), ["my wording", note.text]);
    assert.deepEqual(redone.lost, mine.lost);
    // Where the app disagrees is shown instead.
    assert.deepEqual([...differencesFrom(redone, stamped)], [[at("72"), 90], [at("52"), 52]]);
    assert.deepEqual(draftStampKey(key, stamped, TEXT, redone), redone);
});

test("two notes about the same number are each scored", () => {
    const [stop, extra] = [{ page: 1, offset: at("25"), text: "stop after row 7" }, { page: 1, offset: at("25"), text: "every 5th wrong-side row" }];
    const both = { ...key, stamps: [], notes: [stop, extra].map(n => ({ ...key.notes[0]!, ...n })) };
    const score = (notes: typeof stop[], k: StampKey = both) => counts(scoreStamps(k, { stamps: [], notes }));
    assert.deepEqual(score([stop, extra]), { expected: 2, right: 2, fits: 0, wrong: 0, missing: 0, extra: 0 });
    assert.deepEqual(score([extra, stop]), { expected: 2, right: 2, fits: 0, wrong: 0, missing: 0, extra: 0 });
    assert.deepEqual(score([extra]), { expected: 2, right: 1, fits: 0, wrong: 0, missing: 1, extra: 0 });
    assert.deepEqual(score([stop, { ...extra, text: "every 4th wrong-side row" }]), { expected: 2, right: 1, fits: 0, wrong: 1, missing: 0, extra: 0 });
    const one = { ...both, notes: [both.notes[0]!] };
    assert.deepEqual(score([stop, extra], one), { expected: 1, right: 1, fits: 0, wrong: 0, missing: 0, extra: 1 });
    // Drafting again adds the second note without losing the first.
    assert.deepEqual(draftStampKey(key, { stamps: [], notes: [stop, extra] }, TEXT, one).notes.map(n => [n.text, n.approved]), [[stop.text, true], [extra.text, false]]);
});

test("approved entries follow their numbers when the text shifts", () => {
    const pattern = "Knit every round until the piece measures the length you want it to be. Cast on 72 sts for the body, and join to work in the round without twisting. Put 52 sts on hold for the sleeve, and carry on as before.";
    const drawn = [72, 52].map(n => ({ ...stamp(72, 92), numberOffset: pattern.indexOf(String(n)), originalNumber: String(n), rescaledNumber: n + 14 }));
    const drafted = draftStampKey(key, { stamps: drawn, notes: [] }, pattern);
    const approved = { ...drafted, stamps: drafted.stamps.map(s => ({ ...s, approved: true })) };
    assert.deepEqual(followMovedEntries(approved, pattern), approved);

    // One number only moved. The words by the other changed too, so it has to
    // be checked again.
    const shifted = pattern.replace("sts for the body", "stitches for the body");
    const reworded = "New. " + shifted;
    const followed = followMovedEntries(approved, reworded);
    assert.deepEqual(followed.lost, [approved.stamps[0]]);
    assert.deepEqual(followed.stamps.map(s => [s.from, reworded.slice(s.offset, s.offset + 2), s.approved]), [[52, "52", true]]);
    assert.deepEqual(staleEntries(followed, reworded), []);
    // Drafting from there adds the number again to check, and keeps the old one.
    const drawnAgain = { stamps: [{ ...drawn[0]!, numberOffset: reworded.indexOf("72"), rescaledNumber: 80 }], notes: [] };
    const redone = draftStampKey(key, drawnAgain, reworded, followed);
    assert.deepEqual(redone.stamps.map(s => [s.from, s.to, s.approved]), [[72, 80, false], [52, 66, true]]);
    assert.deepEqual(redone.lost, [approved.stamps[0]]);
});

test("repeated wording is matched up in order", () => {
    const line = "Remove the marker, put the next 52 stitches on scrap yarn for a sleeve, then carry on knitting to the marker after that one. ";
    const lead = "Work to the next marker as before, then stop there. ";
    const text = (start: string) => `${start}${lead}${line}${lead}${line}`;
    const numbers = (t: string) => [...t.matchAll(/52/g)].map(m => m.index);
    const original = draftStampKey(key, { stamps: numbers(text("")).map((numberOffset, i) => ({ ...stamp(52, 66 + i), numberOffset })), notes: [] }, text(""));
    assert.equal(original.stamps[0]!.near, original.stamps[1]!.near);
    const moved = followMovedEntries(original, text("New. "));
    assert.deepEqual(moved.stamps.map(s => [s.offset, s.to]), numbers(text("New. ")).map((offset, i) => [offset, 66 + i]));
    assert.equal(moved.lost, undefined);
    // A third copy could be anywhere among them.
    assert.equal(followMovedEntries(original, text("New. ") + lead + line).lost?.length, 2);
});

test("a moved number's note goes with it, and one that could be either of two places is lost", () => {
    const long = "Knit every round until the piece measures the length you want it to be. Work 25 rounds in pattern, ending with a purl round as before.";
    const offset = long.indexOf("25");
    const drafted = draftStampKey(key, { stamps: [{ ...stamp(25, 31), numberOffset: offset }], notes: [{ ...note, offset }] }, long);
    const approved = { ...drafted, stamps: [{ ...drafted.stamps[0]!, approved: true }], notes: [{ ...drafted.notes[0]!, approved: true }] };
    const moved = followMovedEntries(approved, "New. " + long);
    assert.deepEqual([moved.stamps[0]!.offset, moved.notes[0]!.offset, moved.lost], [offset + 5, offset + 5, undefined]);
    assert.equal(followMovedEntries({ ...approved, stamps: [] }, "New. " + long).notes[0]!.offset, offset + 5);
    assert.equal(followMovedEntries(approved, `New. ${long} ${long}`).lost?.length, 2);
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

test("the headline says what couldn't be scored", () => {
    const score = scoreStamps(key, { stamps: [stamp(72, 92), stamp(25, 31), stamp(52, 66)], notes: [note] });
    const good = { label: "a", runs: [{ run: 1, score }] };
    assert.doesNotMatch(formatStampReport([good]).join(), /NOT SCORED/);
    const report = formatStampReport([{ ...good, lost: 2 }, { label: "b", runs: [{ run: 1, error: "x" }] }, { label: "c", runs: [], skipped: "no PDF" }]);
    assert.match(report[0]!, /100\.0%/);
    assert.equal(report[2], "NOT SCORED: 1 run(s) failed, 1 key(s) skipped, 2 lost entries to check again");
});

test("a key that isn't complete is refused", () => {
    assert.deepEqual(parseStampKey(JSON.stringify(key)), key);
    assert.throws(() => parseStampKey("{bad"));
    assert.throws(() => parseStampKey(JSON.stringify({ ...key, notes: undefined })), /notes/);
    const withStamp = (change: object) => JSON.stringify({ ...key, stamps: [entry(72, 92), { ...entry(25, 31), near: "Work [25] rounds", ...change }] });
    assert.doesNotThrow(() => parseStampKey(withStamp({})));
    assert.throws(() => parseStampKey(withStamp({ to: "31" })), /stamps entry 2 \("Work \[25\] rounds"\) has a missing or mistyped to;/);
    assert.throws(() => parseStampKey(withStamp({ approved: "false" })), /approved/);
    assert.throws(() => parseStampKey(withStamp({ offset: undefined })), /offset/);
    assert.throws(() => parseStampKey(withStamp({ offset: at("72") })), /two entries for the same number/);
    assert.throws(() => parseStampKey(JSON.stringify({ ...key, notes: [{ ...key.notes[0]!, text: 8 }] })), /notes entry 1 has a missing or mistyped text/);
});

test("a number that should stay is marked so, and drafting again doesn't hide the mistake", () => {
    const stays = { ...key, stamps: [entry(72, 92), entry(25, 25)], notes: [{ ...key.notes[0]!, text: "" }] };
    const bad = { stamps: [stamp(72, 92), stamp(25, 31)], notes: [note] };
    for (const k of [stays, draftStampKey(key, bad, TEXT, stays)]) {
        const score = scoreStamps(k, bad);
        assert.deepEqual(counts(score), { expected: 3, right: 1, fits: 0, wrong: 2, missing: 0, extra: 0 });
        assert.match(score.mistakes[1]!, /should be no note, got/);
        assert.equal(scoreStamps(k, { stamps: [stamp(72, 92)], notes: [] }).right, 3);
    }
});

test("a stamp that may be a lost entry's isn't called extra", () => {
    const k = { ...key, stamps: [entry(72, 92)], notes: [], lost: [entry(25, 31), key.notes[0]!] };
    assert.equal(scoreStamps(k, { stamps: [stamp(72, 92), stamp(25, 31)], notes: [note] }).extra, 0);
    assert.equal(scoreStamps(k, { stamps: [stamp(72, 92), stamp(52, 66)], notes: [{ ...note, text: "other" }] }).extra, 2);
    // Only one of them can be it, and the likeliest is the one that fits.
    const several = scoreStamps(k, { stamps: [40, 31, 40].map((to, i) => ({ ...stamp(25, to), numberOffset: 100 + i })), notes: [note, note] });
    assert.equal(several.extra, 3);
    assert.ok(!several.mistakes.some(m => m.includes("got 31")));
    // Any change to a number that should stay is wrong, wherever it went.
    assert.equal(scoreStamps({ ...k, lost: [entry(25, 25)] }, { stamps: [stamp(72, 92), stamp(25, 31)], notes: [] }).extra, 1);
});

test("an entry doesn't move to another copy of its words", () => {
    const line = "Work to the next marker as before, then stop there. Remove the marker, put the next 52 stitches on scrap yarn for a sleeve. ";
    const twice = line + line;
    const first = { stamps: [{ ...stamp(52, 66), numberOffset: twice.indexOf("52") }], notes: [] };
    const one = draftStampKey(key, first, twice);
    assert.deepEqual([one.stamps[0]!.copy, one.stamps[0]!.copies], [1, 2]);
    // Both copies still there, and one of them gone.
    assert.equal(followMovedEntries(one, "New. " + twice).stamps[0]!.offset, twice.indexOf("52") + 5);
    assert.equal(followMovedEntries(one, "New. " + line).lost?.length, 1);
    // Drafting again fills in the copy for an older key, or an entry added by
    // hand. Until then it can only follow words that aren't repeated.
    const { copy, copies, ...older } = one.stamps[0]!;
    assert.equal(followMovedEntries({ ...one, stamps: [older] }, "New. " + twice).lost?.length, 1);
    assert.equal(followMovedEntries({ ...one, stamps: [older] }, "New. " + line).stamps[0]!.offset, line.indexOf("52") + 5);
    assert.equal(draftStampKey(key, first, twice, { ...one, stamps: [older] }).stamps[0]!.copies, 2);
});

test("what hasn't been approved is mentioned, even with nothing else to report", () => {
    const report = formatStampReport([{ label: "a", runs: [], skipped: "nothing in it is approved", lost: 25, unchecked: 3 }]);
    assert.equal(report[2], "NOT SCORED: 1 key(s) skipped, 25 lost entries to check again, 3 entries not approved yet");
    assert.match(report.at(-1)!, /nothing in it is approved  25 lost, to check again  3 not approved yet/);
});

test("numbers written as words are scored like any other", () => {
    const text = "Repeat Round 1 nineteen more times";
    const offset = text.indexOf("nineteen");
    const stamped = { stamps: [{ page: 1, numberOffset: offset, originalNumber: "nineteen", rescaledNumber: 11, text }], notes: [] };
    const draft = draftStampKey(key, stamped, text);
    assert.deepEqual(draft.stamps.map(s => [s.from, s.to, s.near]), [[19, 11, "Repeat Round 1 [nineteen] more times"]]);
    assert.deepEqual(staleEntries(draft, text), []);
    assert.equal(scoreStamps({ ...draft, stamps: [{ ...draft.stamps[0]!, approved: true }] }, stamped).right, 1);
});
