// What the results page is sent. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeResults } from "./extractStampText.js";

const missed = (sectionName: string) => ({ offset: 0, original: "6", kind: "stitches" as const, text: "", textIndex: 0, suggestion: null, page: 1, sectionName });

test("missed numbers are named by part, once each, without the numbers", () => {
    const results = describeResults({ changes: [], notes: [], missed: [missed("Yoke"), missed("Body"), missed("Yoke"), missed("")] });
    assert.deepEqual(results.missedParts, ["Yoke", "Body", "Other parts"]);
});

test("notes keep their page and text only", () => {
    const results = describeResults({ changes: [], notes: [{ page: 5, text: "Skip rows 5-8", offset: 120 }], missed: null });
    assert.deepEqual(results.notes, [{ page: 5, text: "Skip rows 5-8" }]);
    assert.deepEqual(results.missedParts, []);
});
