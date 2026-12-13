import assert from "node:assert/strict";
import { test } from "node:test";
import { findWordItems } from "./extractStampText.js";

const item = (text: string, offset: number, y = 100) => ({ text, offset, y });

test("a word is found across the pieces it's printed in", () => {
    // Broken Record prints "nineteen" as "nine" and "teen".
    assert.deepEqual(findWordItems([item("Round 1 ", 0), item("nine", 8), item("teen", 12), item(" more", 16)], 8, 8), [1, 2]);
    assert.deepEqual(findWordItems([item("and 2 twenty-nine", 4)], 10, 11), [0]);
});

test("a word split over two lines, or only partly there, isn't", () => {
    assert.equal(findWordItems([item("1 and 2 twenty-", 0), item("nine more", 16, 86)], 8, 12), null);
    assert.equal(findWordItems([item("twenty-", 0), item("nine", 7, 86)], 0, 11), null);
    assert.equal(findWordItems([item("twenty-", 0)], 0, 11), null);
    assert.equal(findWordItems([item("Round 1", -1)], 0, 4), null);
});
