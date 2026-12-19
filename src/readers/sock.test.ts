import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyConstruction } from "./construction.js";
import { readSock } from "./sock.js";

test("sock construction routes through the sock reader", () => {
    assert.equal(classifyConstruction("Work the heel, gusset and toe."), "sock");
    assert.equal(readSock({
        patternText: "",
        slots: new Map(),
        resolved: null,
    }, { sts: 20, rows: 28 }, { sts: 20, rows: 28 }), null);
});
