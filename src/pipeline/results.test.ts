// What the results page is sent. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeResults } from "./results.js";

const missed = (sectionName: string) => ({ offset: 0, original: "6", kind: "stitches" as const, text: "", textIndex: 0, suggestion: null, page: 1, sectionName });

test("missed numbers are named by part, once each", () => {
    const results = describeResults({ changes: [], notes: [], missed: [missed("Yoke"), missed("Body"), missed("Yoke"), missed("")], manualReview: [] });
    assert.deepEqual(results.missedParts, ["Yoke", "Body", "Other parts"]);
});

test("missed numbers are listed in the pattern's order, with their words and any suggestion", () => {
    const later = { ...missed("Body"), offset: 900, original: "60", text: "cast on 60 sts", textIndex: 8, suggestion: 72, page: 3 };
    const earlier = { ...missed("Yoke"), offset: 100, original: "4", text: "Repeat 4 times", textIndex: 7, kind: "times" as const };
    const results = describeResults({ changes: [], notes: [], missed: [later, earlier], manualReview: [] });
    assert.deepEqual(results.missed, [
        { section: "Yoke", page: 1, was: "4", words: "Repeat 4 times", at: 7, suggestion: null },
        { section: "Body", page: 3, was: "60", words: "cast on 60 sts", at: 8, suggestion: 72 },
    ]);
    assert.deepEqual(results.missedParts, ["Yoke", "Body"]);
});

test("notes keep their page and text only", () => {
    const results = describeResults({ changes: [], notes: [{ page: 5, text: "Skip rows 5-8", offset: 120 }], missed: null, manualReview: [] });
    assert.deepEqual(results.notes, [{ page: 5, text: "Skip rows 5-8" }]);
    assert.deepEqual(results.missedParts, []);
    assert.deepEqual(results.missed, []);
});

test("manual review suggestions are returned separately from size-list misses", () => {
    const suggestion = { ...missed("Body"), offset: 80, original: "20", text: "Work 20 rounds", textIndex: 5, page: 2 };
    const results = describeResults({ changes: [], notes: [], missed: null, manualReview: [suggestion] });
    assert.deepEqual(results.missed, []);
    assert.deepEqual(results.manualReview, [{ section: "Body", page: 2, was: "20", words: "Work 20 rounds", at: 5, suggestion: null }]);
});
