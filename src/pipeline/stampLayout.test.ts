// Placing a new number over an old one. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { characterEdges, fallbackWidth, layoutStamp, placeInMargin, placeNote, spacesDrawn } from "./stampLayout.js";

// A font whose digits are 600 wide, with narrow punctuation.
const FONT = new Map<string, number>([..."0123456789"].map(d => [d, 600] as [string, number]));
for (const c of "(),") FONT.set(c, 300);
FONT.set(" ", 250);
const noFallback = (char: string): number => { throw new Error(`no width for ${JSON.stringify(char)}`); };
const widthOf = (str: string) => [...str].reduce((sum, c) => sum + FONT.get(c)!, 0) / 100;

function layout(str: string, number: string, newWidth: number) {
    const edges = characterEdges(str, widthOf(str), 10, FONT, noFallback);
    const from = str.indexOf(number);
    return { edges, from, to: from + number.length, result: layoutStamp(str, from, from + number.length, edges, 100, 500, 10, newWidth) };
}

test("edges add up to the run's real width", () => {
    const edges = characterEdges("9 (9, 11)", 60, 10, FONT, noFallback);
    assert.equal(edges.length, 10);
    assert.ok(Math.abs(edges[9]! - 60) < 1e-9);
});

test("a justified run puts its extra width in the spaces", () => {
    const edges = characterEdges("11 11", widthOf("11 11") + 5, 10, FONT, noFallback);
    assert.ok(Math.abs(edges[2]! - 12) < 1e-9);
    assert.ok(Math.abs(edges[3]! - (12 + 2.5 + 5)) < 1e-9);
});

test("a double space is put where it was drawn, not spread over the line", () => {
    // Read as "(9) 11 (9) 9", with two spaces drawn before the last 9.
    const edges = characterEdges("(9) 11 (9) 9", widthOf("(9) 11 (9)  9"), 10, FONT, noFallback, spacesDrawn(["(9) 11 (9) 9"], "13 (9) 11 (9)  9 11")[0]);
    assert.ok(Math.abs(edges[4]! - widthOf("(9) ")) < 1e-9);
    assert.ok(Math.abs(edges[11]! - widthOf("(9) 11 (9)  ")) < 1e-9);
    // A justified line is wider than its double space explains, so it's still spread.
    const justified = characterEdges("(9) 11 (9) 9", widthOf("(9) 11 (9) 9") + 15, 10, FONT, noFallback, spacesDrawn(["(9) 11 (9) 9"], "(9) 11 (9)  9")[0]);
    assert.ok(Math.abs(justified[4]! - (widthOf("(9) ") + 5)) < 1e-9);
});

test("text that's on the page twice gets the spaces of its own line", () => {
    const runs = ["5 (5) 6", "5 (5) 6", "5 (5) 6"];
    assert.deepEqual(spacesDrawn(runs, "5 (5) 6" + "5  (5) 6" + "5 (5)  6"), [[1, 1], [2, 1], [1, 2]]);
    // Drawn in another order than it's read, missing, or nothing but spaces.
    assert.deepEqual(spacesDrawn(["K 2", "P 3", "M 4", " ", "a  b"], "P   3 K  2"), [[2], [3], [], [], []]);
});

test("a character the font has no width for uses the fallback", () => {
    assert.deepEqual(characterEdges("1x", 10, 10, FONT, () => 4), [0, 6, 10]);
});

test("an emoji is measured once, and its second half takes no width or spacing", () => {
    const asked: string[] = [];
    // "🧶" is two characters in the text, so there are 5 edges for 4.
    assert.deepEqual(characterEdges("1🧶1", 20, 10, FONT, char => { asked.push(char); return 8; }), [0, 6, 14, 14, 20]);
    assert.deepEqual(asked, ["🧶"]);
    // 3 extra spread over the 3 symbols, none to the emoji's second half.
    assert.deepEqual(characterEdges("1🧶1", 23, 10, FONT, () => 8), [0, 7, 16, 16, 23]);
});

test("a symbol made of several characters takes the width of its first part", () => {
    const asked: string[] = [];
    const fallback = (char: string) => { asked.push(char); return char === "e" ? 5 : 8; };
    // A heart with its emoji style mark, two emoji joined into one, and an e
    // with a separate accent: each is one symbol after the "1".
    for (const symbol of ["\u2665\uFE0F", "👩\u200D👧", "e\u0301"]) {
        const width = 6 + (symbol.startsWith("e") ? 5 : 8);
        const edges = characterEdges(`1${symbol}`, width, 10, FONT, fallback);
        assert.equal(edges.length, 2 + symbol.length);
        assert.equal(edges[1], 6, `the 1 keeps its width beside ${JSON.stringify(symbol)}`);
        assert.ok(edges.slice(2).every(edge => edge === width));
    }
    assert.deepEqual(asked, ["\u2665", "👩", "e"]);
});

test("a symbol the page's font draws in parts takes all their widths", () => {
    const font = new Map([...FONT, ["👩", 1000], ["👧", 1000], ["\u200D", 0]]);
    const fallback = () => { throw new Error("every part has a width"); };
    // A joined emoji drawn as two glyphs, then "40": the 4 starts after both.
    const edges = characterEdges("👩\u200D👧40", 32, 10, font, fallback);
    assert.equal(edges[5], 20);
    assert.equal(edges[6], 26);
});

test("a mark split off from its symbol takes no width", () => {
    // pdfjs can start a text item with the heart's style mark.
    const fallback = () => 8;
    for (const mark of ["\uFE0F", "\u200D", "\u0301"]) {
        const edges = characterEdges(`${mark} 40`, 14.5, 10, FONT, fallback);
        assert.deepEqual(edges, [0, 0, 2.5, 8.5, 14.5], `${JSON.stringify(mark)} has no width`);
    }
});

test("a symbol the drawing font can't measure counts as wide as an M", () => {
    const measure = (text: string) => {
        if (/[^\x20-\x7E]/.test(text)) throw new Error(`WinAnsi cannot encode "${text}"`);
        return text === "M" ? 8 : 5;
    };
    assert.equal(fallbackWidth(measure)("♥"), 8);
    assert.equal(fallbackWidth(measure)("🧶"), 8);
    assert.equal(fallbackWidth(measure)("x"), 5);
    // A glyph the PDF couldn't decode is measured as a space.
    assert.equal(fallbackWidth(text => text === " " ? 3 : 5)("\uFFFD"), 3);
    // A run with a heart in it now gets its edges.
    assert.equal(characterEdges("40 sts ♥", 30, 10, FONT, fallbackWidth(measure)).length, 9);
});

test("pdf-lib's Helvetica still says it can't encode a heart, so it's measured as an M", async () => {
    // fallbackWidth tells these apart by pdf-lib's wording, so this checks the
    // real font in case an update changes it.
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const measure = fallbackWidth(text => font.widthOfTextAtSize(text, 10));
    assert.equal(measure("♥"), font.widthOfTextAtSize("M", 10));
    assert.equal(measure("🧶"), font.widthOfTextAtSize("M", 10));
    assert.equal(measure("4"), font.widthOfTextAtSize("4", 10));
});

test("any other measuring error is passed on, not counted as an M", () => {
    const broken = () => { throw new Error("font size is NaN"); };
    assert.throws(() => fallbackWidth(broken)("x"), /font size is NaN/);
});

test("the box covers the old number and nothing beside it", () => {
    const { edges, from, to, result } = layout("9 (9, 11, 13)", "11", 11);
    // It may reach a little into the space on the left, but not the comma.
    const left = 100 + edges[from]!;
    assert.ok(result.cover.x < left && result.cover.x > 100 + edges[from - 1]!);
    assert.ok(Math.abs(result.cover.x + result.cover.width - (100 + edges[to]!)) < 1e-9);
    // Shorter than a line, so the lines above and below aren't touched.
    assert.ok(result.cover.height < 10);
});

test("a narrower number is centered at full size", () => {
    const { edges, from, to, result } = layout("9 (9, 11, 13)", "11", 5);
    assert.equal(result.fontSize, 10);
    assert.ok(Math.abs(result.textX + 2.5 - (100 + (edges[from]! + edges[to]!) / 2)) < 1e-9);
});

test("a wider number uses the space beside it, then shrinks, down to a limit", () => {
    // "8" is 6 wide with a 2.5 space before it.
    const fits = layout("(7, 8, 9)", "8", 7.5).result;
    assert.equal(fits.fontSize, 10);
    assert.ok(fits.textX + 7.5 <= fits.cover.x + fits.cover.width + 1e-9);
    const shrunk = layout("(7, 8, 9)", "8", 9).result;
    assert.ok(shrunk.fontSize < 10 && shrunk.fontSize > 7.5);
    assert.equal(layout("(7,8,9)", "8", 20).result.fontSize, 7.5);
});

test("a note goes beside its line if it fits, or just below", () => {
    const line = { x: 72, y: 524, width: 200, size: 11 };
    const heading = { x: 72, y: 504.5, width: 23, size: 11 };
    const paragraph = { x: 72, y: 485, width: 450, size: 11 };
    assert.deepEqual(placeNote(line, [line, heading, paragraph], 140, 10), { x: 278, y: 524 });
    // A step-by-step sweater: the line nearly reaches the margin, over a short heading.
    const long = { ...line, width: 413 };
    const below = placeNote(long, [long, heading, paragraph], 140, 10)!;
    assert.equal(below.x, 345);
    assert.ok(below.y < 524 - 10 && below.y > 485 + 10);
});

test("a note with no clear space is left out", () => {
    const lines = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ x: 72, y: 524 - 13 * i, width: 450, size: 11 }));
    assert.equal(placeNote(lines[0]!, lines, 140, 10), null);
});

test("a note with no room by its line goes at the end of the paragraph", () => {
    // step-by-step sweater, page 5: the left column's paragraph, beside another column.
    const box = (x: number, y: number, width: number) => ({ x, y, width, size: 11 });
    const anchor = box(72, 234.8, 203);
    const column = [box(349, 254.1, 125), box(349, 240.8, 137), box(349, 227.3, 152), box(349, 213.8, 100), box(292, 194.3, 28), box(349, 194.6, 123)];
    const paragraph = [anchor, box(72, 221.3, 205), box(72, 207.8, 145)];
    const spot = placeNote(anchor, [...paragraph, ...column], 122, 9.9)!;
    assert.ok(spot.y < 207.8 - 9 && spot.y > 207.8 - 23, `y ${spot.y}`);
    assert.ok(spot.x >= 72 && spot.x + 122 <= 217.1, `x ${spot.x}`);
    // It keeps clear of a column close by on the left as well.
    assert.equal(placeNote(anchor, [...paragraph, ...column], 140, 9.9)?.x, 77);
    assert.equal(placeNote(anchor, [...paragraph, ...column, box(38, 190, 28)], 140, 9.9), null);
    // Something straight after the paragraph leaves nowhere to go.
    const below = [box(72, 194.3, 205), box(72, 180.8, 205), box(72, 167.3, 205), box(72, 153.8, 205)];
    const columnBelow = [box(349, 181.1, 149), box(349, 167.6, 149), box(349, 154.1, 149), box(349, 140.6, 149)];
    assert.equal(placeNote(anchor, [...paragraph, ...below, ...column, ...columnBelow], 122, 9.9), null);
});

test("a note that's needed goes in a margin when there's no room by its line", () => {
    const lines = Array.from({ length: 50 }, (_, i) => ({ x: 72, y: 700 - 13 * i, width: 450, size: 11 }));
    assert.equal(placeNote(lines[20]!, lines, 70, 10), null);
    const above = placeInMargin(lines, 70, 10, 0, 792)!;
    assert.ok(above.x === 72 && above.y >= 711 && above.y + 10 <= 792);
    // No room at the top, so it goes under the last line.
    const below = placeInMargin(lines, 70, 10, 0, 715)!;
    assert.ok(below.y + 10 < 63 && below.y > 0);
    assert.equal(placeInMargin(lines, 70, 10, 55, 715), null);
});
