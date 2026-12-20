import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyConstruction } from "./construction.js";
import { readFlatPieces } from "./flat.js";

test("flat construction routes through the flat-pieces reader", () => {
    assert.equal(classifyConstruction("The Left Front and Right Front are worked flat and joined at the shoulder."), "flat-pieces");
    assert.equal(readFlatPieces({
        patternText: "",
        slots: new Map(),
        resolved: null,
    }, { sts: 20, rows: 28 }, { sts: 20, rows: 28 }), null);
});
