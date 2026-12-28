// The recheck of a stamped page's totals. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageLinks, unbalancedTotals } from "./pageCheck.js";
import type { SplitLink, StepsLink } from "../rules/links.js";

const count = (offset: number, value: number) => ({ offset, value, all: [value] });

// Cast on 40, add 8 a time 5 times, to 80.
const steps: StepsLink[] = [{ kind: "steps", start: count(10, 40), times: count(20, 5), perTime: 8, end: count(30, 80), fixed: 0 }];
// 80 split as two fronts of 20 and a back of 40.
const splits: SplitLink[] = [{
    kind: "split", total: count(30, 80), copies: 1, mentions: [],
    parts: [{ offset: 40, value: 20, parts: ["front"], weight: 2, fixed: false }, { offset: 50, value: 40, parts: ["back"], weight: 1, fixed: false }],
}];
const links = pageLinks(steps, splits, [], () => 0);

test("totals that still add up aren't listed", () => {
    assert.deepEqual(unbalancedTotals(links, new Map([[10, 48], [30, 88], [40, 22], [50, 44]])), []);
});

test("a total its parts no longer make is listed once, with what they make", () => {
    assert.deepEqual(unbalancedTotals(links, new Map([[30, 96]])), [{ offset: 30, was: 80, now: 96, parts: 80 }]);
});

test("a link that isn't true of the pattern as printed is ignored", () => {
    assert.deepEqual(pageLinks([{ ...steps[0]!, fixed: 2 }], [], [], () => 0), []);
});
