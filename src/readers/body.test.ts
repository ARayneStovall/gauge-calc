import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyConstruction } from "./construction.js";
import { readBottomUpBody } from "./body.js";

test("bottom-up construction routes through the body reader entry point", () => {
    assert.equal(classifyConstruction("Worked bottom up from the hem and split for the body and sleeves."), "bottom-up-body");
    assert.equal(readBottomUpBody({
        patternText: "",
        slots: new Map(),
        resolved: null,
    }, { sts: 20, rows: 28 }, { sts: 20, rows: 28 }), null);
});
