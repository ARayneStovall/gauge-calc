import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyConstruction } from "./construction.js";
import { readTopDownYoke } from "./yoke.js";

test("top-down construction routes through the yoke reader entry point", () => {
    assert.equal(classifyConstruction("Top down raglan worked from the neck."), "top-down-yoke");
    assert.equal(readTopDownYoke({
        patternText: "",
        slots: new Map(),
        resolved: null,
    }, { sts: 20, rows: 28 }, { sts: 20, rows: 28 }), null);
});
