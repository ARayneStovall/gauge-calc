import assert from "node:assert/strict";
import { test } from "node:test";
import { allNumbers, numberAt, readNumber, toNumberWord, toNumberWordLike } from "./numberWords.js";

test("every number from two to ninety-nine is read back from its word", () => {
    for (let n = 2; n < 100; n++) {
        const word = toNumberWord(n);
        assert.equal(readNumber(word), n, word);
        assert.equal(numberAt(`Repeat ${word} more`, 7), word);
    }
    assert.equal(toNumberWord(100), "100");
    assert.equal(readNumber("twenty nine"), 29);
    assert.equal(readNumber("60"), 60);
    for (const text of ["", "knit", "twenty-zero", "twenty-ten", "nine teen", "4th"]) assert.ok(Number.isNaN(readNumber(text)), text);
});

test("numbers are found whole, not inside other words or numbers", () => {
    assert.deepEqual(allNumbers("Work 12 rounds, then sixteen of two often, height").map(n => n.text), ["12", "sixteen", "two"]);
    assert.equal(numberAt("172 sts", 1), undefined);
    assert.equal(numberAt("often", 2), undefined);
});

test("a replacement word keeps the printed one's capitals", () => {
    assert.equal(numberAt("REPEAT ROUND 1 NINETEEN MORE", 15), "NINETEEN");
    assert.deepEqual(["nineteen", "Nineteen", "NINETEEN"].map(printed => toNumberWordLike(21, printed)), ["twenty-one", "Twenty-one", "TWENTY-ONE"]);
});
