import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyConstruction, constructionReaderEnabled } from "./construction.js";

test("construction phrases identify common garment families", () => {
    assert.equal(classifyConstruction("Knit from the neck down, placing markers for the raglan yoke."), "top-down-yoke");
    assert.equal(classifyConstruction("Knit from the hem and split for the body and sleeves."), "bottom-up-body");
    assert.equal(classifyConstruction("The Left Front and Right Front are worked flat."), "flat-pieces");
    assert.equal(classifyConstruction("Work the heel, gusset and toe."), "sock");
});

test("sleeve cuffs and underarm gussets do not make a sweater a sock", () => {
    assert.equal(classifyConstruction("Knit from the neck down. Work the sleeve cuff in rib; add an underarm gusset."), "top-down-yoke");
});

test("uncertain text falls through to manual or existing readers", () => {
    assert.equal(classifyConstruction("Cast on and work the main pattern."), "unknown");
});

test("the construction readers are on by default and CONSTRUCTION_READERS=0 turns them off", () => {
    const previous = process.env.CONSTRUCTION_READERS;
    delete process.env.CONSTRUCTION_READERS;
    assert.equal(constructionReaderEnabled(), true);
    process.env.CONSTRUCTION_READERS = "0";
    assert.equal(constructionReaderEnabled(), false);
    if (previous === undefined) delete process.env.CONSTRUCTION_READERS;
    else process.env.CONSTRUCTION_READERS = previous;
});
