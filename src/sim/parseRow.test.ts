import assert from "node:assert/strict";
import { test } from "node:test";
import { findRows } from "./findRows.js";
import { parseRow } from "./parseRow.js";

const nodes = (row: string) => {
    const result = parseRow(row);
    assert.ok(result.ok, result.ok ? "" : `blocked at "${result.blockedAt}"`);
    return result.nodes;
};

test("plain stitches and shaping", () => {
    assert.deepEqual(nodes("K2, m1l, knit to last 2 sts, ssk"), [
        { type: "stitch", op: "k", count: [2] },
        { type: "fixed", op: "m1l" },
        { type: "stitch", op: "k", until: { to: "last", count: [2] } },
        { type: "fixed", op: "ssk" },
    ]);
});

test("a size list keeps every size, with dashes", () => {
    assert.deepEqual(nodes("k 4 (6, -) [8]"), [{ type: "stitch", op: "k", count: [4, 6, null, 8] }]);
});

test("starred and bracketed repeats", () => {
    assert.deepEqual(nodes("*k2, p2; rep from * to end"), [{
        type: "group", until: { to: "end" },
        body: [{ type: "stitch", op: "k", count: [2] }, { type: "stitch", op: "p", count: [2] }],
    }]);
    assert.deepEqual(nodes("[k3, yo] 4 (5) times"), [{
        type: "group", times: [4, 5],
        body: [{ type: "stitch", op: "k", count: [3] }, { type: "fixed", op: "yo" }],
    }]);
    nodes("*k to 1 st before marker, m1r, k1, sm, repeat from * once more, turn work");
});

test("a note after the row is allowed", () => {
    nodes("k1, kfb, knit to end. (2 sts increased)");
    nodes("k1, kfb, knit to end. 1 (2) sts inc'd");
});

test("unknown wording blocks the row where it starts", () => {
    assert.deepEqual(parseRow("k2, work the chart to end"), { ok: false, blockedAt: "work the chart to end" });
});

test("rows end at the next heading, a full stop or a repeat sentence", () => {
    const found = findRows("Row 1 (RS): k2, p2. Row 2: purl to end Work rows 1-2 four times. Row 3: k to end.");
    assert.deepEqual(found.map(r => r.text), ["k2, p2", "purl to end", "k to end"]);
});

test("repeats said as more times count the first time too", () => {
    const [group] = nodes("*k2, p2; rep from * 3 (4) more times");
    assert.ok(group?.type === "group");
    assert.deepEqual(group.times, [4, 5]);
});

test("other ways of saying where to stop", () => {
    nodes("knit all sts, slipping markers as you go");
    nodes("purl across round");
    nodes("k1, k2tog, k until three stitches before the BOR marker, ssk, k1");
    nodes("*yo, k2tog* rep *-* until 5 sts remain, k5 (2 dec)");
    nodes("pm (side), k to last st of round, pm to mark the start of the round");
});

test("binding off, casting on and wrapping mid-row", () => {
    assert.deepEqual(nodes("bind off next 8 (10) sts, CO 4, w&t"), [
        { type: "bindOff", count: [8, 10] },
        { type: "castOn", count: [4] },
        { type: "turn" },
    ]);
});

test("working in pattern is assumed to keep the count", () => {
    for (const row of ["k2tog, work in pattern to 3 sts before marker, ssk", "work across in pattern", "[work as established to marker, sm] 2 times", "work 8 sts in pattern, k to end"]) {
        const result = parseRow(row);
        assert.ok(result.ok && result.assumed, row);
    }
    const plain = parseRow("k to end");
    assert.ok(plain.ok && !plain.assumed);
});

test("double stitches written out in full", () => {
    assert.deepEqual(nodes("Slip first stitch and create Double stitch, p1, turn"), [{ type: "doubleStitch" }, { type: "stitch", op: "p", count: [1] }, { type: "turn" }]);
    assert.deepEqual(nodes("K1, knit through both legs of Double stitch, sl 1, k1"), [
        { type: "stitch", op: "k", count: [1] }, { type: "doubleStitch" }, { type: "stitch", op: "sl", count: [1] }, { type: "stitch", op: "k", count: [1] },
    ]);
});
