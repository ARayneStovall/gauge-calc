// The recheck of a stamped page's totals. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageLinks, unbalancedTotals } from "./pageCheck.js";
import type { SplitLink, StepsLink } from "../rules/links.js";
import { alignSections } from "./alignSections.js";
import { buildMatchContext } from "./parse.js";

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

test("a split another rule set part of is still checked on the page", () => {
    const text = "Sizes S (M, L, XL)\nBody Cast on 80 (88, 96, 104) sts. Next round: k20 (22, 24, 26) sts (front), pm, k40 (44, 48, 52) sts (back), pm, k20 (22, 24, 26) sts (front).";
    const section = { name: "Body", source_quote: "Cast on 80", stitch_count: 80, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1 };
    const parse = { stitches_per_4in: 24, rows_per_4in: 32, stitch_count: 0, sections: { sections: [section] } };
    const aligned = alignSections(parse, 30, 32, new Map([[0, { start: 0, end: text.length }]]), buildMatchContext(text, "S"), []);
    // The part list settles these parts, so the split doesn't, but it's still checked.
    assert.equal(aligned.splits.length, 0);
    assert.equal(aligned.foundSplits.length, 1);
});
