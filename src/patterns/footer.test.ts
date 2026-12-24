// The page-footer shapes the readers skip. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { COPYRIGHT_LINE, SKU_LINE } from "./footer.js";

const find = (pattern: string, text: string) => text.match(new RegExp(pattern, "gi"));

test("a copyright line matches any name, not one shop's", () => {
    for (const name of ["Example Co", "A. Designer", "Studio Ünder Knits", "Yarn"]) {
        assert.deepEqual(find(COPYRIGHT_LINE, `Cast on 40 sts. © ${name} 2024 Next round`), [`© ${name} 2024`], name);
    }
});

test("a copyright line doesn't swallow instructions around it", () => {
    assert.equal(find(COPYRIGHT_LINE, "Cast on 40 sts. Work 12 rounds 2024"), null);
    assert.deepEqual(find(COPYRIGHT_LINE, "work 5 rounds © Example Co 2024 | 12 sts"), ["© Example Co 2024"]);
});

test("a sku label matches whatever shop wrote it", () => {
    for (const label of ["example-pattern-sku:1000-000-0000", "shop-sku:pattern-1000-000-0000", "sku:42"]) {
        assert.deepEqual(find(SKU_LINE, `Work 4 rounds ${label} Next`), [label], label);
    }
    assert.equal(find(SKU_LINE, "Work 4 rounds, skip 2 sts"), null);
});
