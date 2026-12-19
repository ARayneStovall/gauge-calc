// What a recalculation's record keeps, and what it leaves out. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { numbersOnly, runRow, type RunInput } from "./runs.js";
import type { PatternResults } from "../pipeline/results.js";

const results: PatternResults = {
    changes: [{ section: "Body", page: 2, was: "88", now: "96", words: "Cast on 88 sts", at: 8 }],
    notes: [{ page: 3, text: "Cast on 96 sts; the pattern's 88 is for 22 sts" }],
    missedParts: ["Sleeves"],
    missed: [{ section: "Sleeves", page: 4, was: "12", words: "Dec every 12th rnd", at: 10, suggestion: 13 }],
    manualReview: [{ section: "Body", page: 2, was: "20", words: "Work 20 rounds", at: 5, suggestion: null }]
};

const run = (rest: Partial<RunInput>): RunInput => ({
    outcome: "done", durationMs: 1234.6, pdf: Buffer.from("%PDF-1.7 test"), gaugeSts: 22, gaugeRows: 30,
    size: "M", stampDx: 0, llmProvider: "gemini", ...rest
});

test("the kept numbers leave out every sentence of the pattern", () => {
    const kept = JSON.stringify(numbersOnly(results));
    for (const words of ["Cast on", "Dec every", "the pattern's"]) assert.ok(!kept.includes(words), words);
    assert.deepEqual(numbersOnly(results), {
        changes: [{ section: "Body", page: 2, was: "88", now: "96" }],
        missed: [{ section: "Sleeves", page: 4, was: "12", suggestion: 13 }],
        missedParts: ["Sleeves"],
        notePages: [3]
    });
});

test("a finished run keeps the full results, the numbers, and counts that match them", () => {
    const row = runRow(run({ results }));
    assert.equal(row.length, 16);
    assert.deepEqual(row.slice(0, 4), ["done", null, null, 1235]);
    assert.equal(row[4], createHash("sha256").update("%PDF-1.7 test").digest("hex"));
    assert.deepEqual(row.slice(5, 14), [13, 22, 30, "M", 0, "gemini", 1, 1, 1]);
    assert.deepEqual(JSON.parse(String(row[14])), numbersOnly(results));
    assert.deepEqual(JSON.parse(String(row[15])), {
        changes: results.changes,
        notes: results.notes,
        missedParts: results.missedParts,
        missed: results.missed
    });
});

test("a run with no results stores no pattern text, and a bad gauge is kept as null", () => {
    const row = runRow(run({ outcome: "bad_gauge", message: "Enter your stitches", gaugeSts: Number.NaN, size: "" }));
    assert.deepEqual(row.slice(0, 3), ["bad_gauge", "Enter your stitches", null]);
    assert.equal(row[6], null);
    assert.equal(row[8], null);
    assert.deepEqual(row.slice(11), [null, null, null, null, null]);
});

// What Postgres refuses: NUL anywhere, and a lone surrogate inside jsonb.
const unstorable = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test("a NUL or half an emoji in the pattern's text becomes U+FFFD, so the row is still saved", () => {
    const odd: PatternResults = {
        changes: [{ section: "Bo\u0000dy", page: 1, was: "88", now: "96", words: "Cast on\u0000 88 sts", at: 9 }],
        notes: [{ page: 1, text: "Note \uD83E about 96" }],
        missedParts: [],
        missed: []
    };
    // Precondition: the test text really has what Postgres refuses.
    assert.ok(unstorable.test(JSON.parse(JSON.stringify(odd)).changes[0].words));
    const row = runRow(run({ results: odd, message: "Sizes are S\u0000, M", size: "S\u0000" }));
    for (const value of row) {
        if (typeof value === "string") assert.ok(!unstorable.test(value) && !value.includes("\\u0000") && !/\\ud[89ab]/i.test(value), value);
    }
    const kept = JSON.parse(String(row[15]));
    assert.equal(kept.changes[0].words, "Cast on\uFFFD 88 sts");
    assert.equal(kept.notes[0].text, "Note \uFFFD about 96");
    assert.equal(row[1], "Sizes are S\uFFFD, M");
    assert.equal(row[8], "S\uFFFD");
});

test("a whole emoji is kept as it is", () => {
    const row = runRow(run({ results: { ...results, notes: [{ page: 1, text: "Yoke 🧶 done" }] } }));
    assert.equal(JSON.parse(String(row[15])).notes[0].text, "Yoke 🧶 done");
});

test("the daily clearing timer doesn't keep the server running", async () => {
    const { startPurgeSchedule } = await import("./runs.js");
    const timer = startPurgeSchedule();
    try {
        assert.equal(timer.hasRef(), false);
    } finally {
        clearInterval(timer);
    }
});
