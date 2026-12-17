// Works out where on the page a number sits and how its replacement fits in
// the same space. Everything is in PDF points along the text's baseline.
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist";

// Width of each character in each of a page's fonts, in thousandths of the
// font size. Read from the glyphs the page draws, so it's the PDF's own font
// rather than a stand-in: guessing from Helvetica's proportions put numbers
// far enough off to leave half a digit showing beside the new one.
export type GlyphWidths = Map<string, Map<string, number>>;

// `drawn` is everything the page draws, in order, with any double spaces.
export async function readGlyphs(page: PDFPageProxy): Promise<{ widths: GlyphWidths; drawn: string }> {
    const widths: GlyphWidths = new Map();
    let drawn = "";
    const operators = await page.getOperatorList();
    let current: Map<string, number> | undefined;
    operators.fnArray.forEach((fn: number, i: number) => {
        const args = operators.argsArray[i];
        if (fn === OPS.setFont) {
            current = widths.get(args[0]);
            if (!current) widths.set(args[0], current = new Map());
        } else if (fn === OPS.showText && current) {
            for (const glyph of args[0]) {
                // Plain numbers in the list are kerning adjustments.
                if (!glyph || typeof glyph !== "object") continue;
                drawn += glyph.unicode;
                if (!current.has(glyph.unicode)) current.set(glyph.unicode, glyph.width);
            }
        }
    });
    return { widths, drawn };
}

// How many spaces were drawn for each one in each of a page's runs. The text
// comes with double spaces made single, though a run's width still counts both.
// Runs are looked for in order, so one that's on the page twice gets its own.
export function spacesDrawn(runs: string[], drawn: string): number[][] {
    let at = 0;
    return runs.map(run => {
        // Two in a row weren't made single, and would be slow to look for.
        if (!run.trim() || run.includes("  ")) return [];
        const source = run.split(/( )/).map(part => part === " " ? "( +)" : part.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join("");
        const regex = new RegExp(source, "g");
        regex.lastIndex = at;
        const next = regex.exec(drawn);
        if (next) at = next.index + next[0].length;
        // Columns can be drawn in another order than they're read.
        const match = next ?? new RegExp(source).exec(drawn);
        return (match ?? []).slice(1).map(spaces => spaces.length);
    });
}

// Measures a character the page's own font has no width for, with the font
// the new numbers are drawn in. That font can't measure symbols like ♥ or
// emoji and throws, so they count as wide as an "M" (characterEdges spreads
// any difference over the run). U+FFFD, a glyph the PDF couldn't decode,
// counts as a space.
export function fallbackWidth(measure: (text: string) => number): (char: string) => number {
    return char => {
        try {
            return measure(char === "\uFFFD" ? " " : char);
        } catch (error) {
            // Anything else is a real failure, not a symbol it can't draw.
            if (!(error instanceof Error && /cannot encode/i.test(error.message))) throw error;
            return measure("M");
        }
    };
}

const SYMBOLS = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Marks that take no room of their own: accents, emoji style marks, joiners
// and zero-width spaces. A PDF can split one off from the symbol it belongs to.
const INVISIBLE = /^[\p{M}\u200B-\u200D\u2060\uFE00-\uFE0F]$/u;

// The x offset of every character boundary in a text run, from 0 to the run's
// true width. Whatever the glyph widths leave over is spread across the
// spaces when the run was stretched (justified text), and otherwise evenly
// across the characters (letter spacing). `fallback` measures characters the
// page's own font has no width for. `repeats` is how many spaces were drawn
// for each one (see spacesDrawn).
export function characterEdges(str: string, runWidth: number, fontSize: number, glyphs: Map<string, number> | undefined, fallback: (char: string) => number, repeats: number[] = []): number[] {
    // Some symbols are several characters in the text: an emoji's two halves,
    // a heart with its emoji style mark, emoji joined into one, a letter and a
    // separate accent. The first character takes the whole symbol's width (and
    // its share of any letter spacing), the rest none. The width adds up what
    // the page's font gives for each part; the fallback only stands in for the
    // first, as the parts it can't measure are mostly marks with no width.
    const chars = str.split("");
    const widths = Array<number>(chars.length).fill(0);
    const firsts = new Set<number>();
    for (const { segment, index } of SYMBOLS.segment(str)) {
        widths[index] = [...segment].reduce((sum, char, part) => {
            const own = glyphs?.get(char) ?? (char === " " ? glyphs?.get(" ") : undefined);
            if (own !== undefined) return sum + own * fontSize / 1000;
            return part === 0 && !INVISIBLE.test(char) ? sum + fallback(char) : sum;
        }, 0);
        firsts.add(index);
    }
    const total = widths.reduce((sum, w) => sum + w, 0);
    const spaces = chars.filter(char => char === " ").length;
    let leftover = runWidth - total;
    // A double space goes where it was drawn, if that explains the extra width.
    const spaceWidth = spaces > 0 ? widths[chars.indexOf(" ")]! : 0;
    const extra = repeats.reduce((sum, n) => sum + n - 1, 0) * spaceWidth;
    if (extra > 0 && Math.abs(leftover - extra) < spaceWidth / 2) {
        leftover -= extra;
        let space = 0;
        chars.forEach((char, i) => { if (char === " ") widths[i] = repeats[space++]! * spaceWidth; });
    }
    const intoSpaces = leftover > 0 && spaces > 0;

    const edges = [0];
    chars.forEach((char, i) => {
        const share = intoSpaces ? (char === " " ? leftover / spaces : 0) : firsts.has(i) ? leftover / firsts.size : 0;
        edges.push(edges[i]! + widths[i]! + share);
    });
    return edges;
}

export interface StampLayout {
    // The box that hides the old number.
    cover: { x: number; y: number; width: number; height: number };
    textX: number;
    fontSize: number;
}

// How far digits reach above and below the baseline, as a share of the font
// size. The reach below is for old-style figures, whose 3, 4, 5, 7 and 9 drop
// under the line. Together they come to less than one line, so the box stays
// clear of the lines above and below.
const ABOVE_BASELINE = 0.76;
const BELOW_BASELINE = 0.22;
// How far the box reaches into a space beside the number, as a share of the
// font size, to catch digits drawn slightly outside their own width.
const EDGE_PADDING = 0.06;
// Share of a neighboring space the new number may spread into.
const SPACE_USE = 0.7;
// Below this the number gets hard to read, so it overlaps a little instead.
const SMALLEST_SCALE = 0.75;

// Lays out `newWidth` points of replacement text (measured at `fontSize`) over
// the characters [from, to) of a run. The box covers those characters and at
// most a sliver of blank space, so the commas, brackets and other sizes beside them survive.
export function layoutStamp(str: string, from: number, to: number, edges: number[], runX: number, baselineY: number, fontSize: number, newWidth: number): StampLayout {
    const left = runX + edges[from]!;
    const right = runX + edges[to]!;
    const leftRoom = str[from - 1] === " " ? (edges[from]! - edges[from - 1]!) * SPACE_USE : 0;
    const rightRoom = str[to] === " " ? (edges[to + 1]! - edges[to]!) * SPACE_USE : 0;

    const leftPad = Math.min(leftRoom, EDGE_PADDING * fontSize);
    const rightPad = Math.min(rightRoom, EDGE_PADDING * fontSize);

    const available = right - left + leftRoom + rightRoom;
    const scale = Math.max(SMALLEST_SCALE, Math.min(1, available / newWidth));
    const width = newWidth * scale;
    let textX = (left + right) / 2 - width / 2;
    // Centered on the old number, unless that runs past the room on one side
    // while the other still has some.
    if (width <= available) textX = Math.min(Math.max(textX, left - leftRoom), right + rightRoom - width);

    return {
        cover: { x: left - leftPad, y: baselineY - BELOW_BASELINE * fontSize, width: right - left + leftPad + rightPad, height: (ABOVE_BASELINE + BELOW_BASELINE) * fontSize },
        textX,
        fontSize: fontSize * scale,
    };
}

// A run of text on the page: its left edge, baseline, width and font size.
export interface TextBox {
    x: number;
    y: number;
    width: number;
    size: number;
}

const NOTE_GAP = 6;

function overlaps(a: TextBox, b: TextBox): boolean {
    const bottom = (box: TextBox) => box.y - 0.25 * box.size;
    const top = (box: TextBox) => box.y + 0.8 * box.size;
    return a.x < b.x + b.width && b.x < a.x + a.width && bottom(a) < top(b) && bottom(b) < top(a);
}

// How far below a line the next one in its paragraph can be, as a share of the
// font size, and how many lines on a note can go.
const LINE_SPACING = 1.5;
const MOST_LINES_ON = 4;

// Finds room for a note by the line `anchor` is on: after the end of it, or
// just below, lined up with either end. In a tight paragraph it goes by the
// nearest line after that with room, usually the last. It stays within the
// page's own text margins and off every other run of text. Null if there's no
// room, since a note over the instructions would be worse than none.
export function placeNote(anchor: TextBox, boxes: TextBox[], width: number, size: number): { x: number; y: number } | null {
    const texts = boxes.filter(box => box.width > 0);
    const marginLeft = Math.min(...texts.map(box => box.x));
    const marginRight = Math.max(...texts.map(box => box.x + box.width));
    // Runs close together are one line; a wide gap is another column.
    const widestSpace = 2 * anchor.size;

    let start = anchor;
    for (let on = 0; on <= MOST_LINES_ON; on++) {
        const lineY = start.y;
        const line = texts.filter(box => Math.abs(box.y - lineY) < 1).sort((a, b) => a.x - b.x);
        let left = start.x;
        let right = start.x + start.width;
        for (const box of line) if (box.x >= left && box.x - right < widestSpace) right = Math.max(right, box.x + box.width);
        for (const box of [...line].reverse()) if (box.x < left && left - (box.x + box.width) < widestSpace) left = box.x;

        const spots = [{ x: right + NOTE_GAP, y: lineY }];
        for (let drop = 1; drop <= 2; drop += 0.1) {
            const y = lineY - drop * anchor.size;
            spots.push({ x: right - width, y }, { x: left, y });
        }
        // Too close to the next column, a note reads as part of it.
        const clearance = on === 0 ? 0 : 2 * NOTE_GAP;
        const spot = spots.find(({ x, y }) => {
            // Past the start of its line, what's to the left is its own column.
            const before = x - left < clearance ? clearance : 0;
            const space = { x: x - before, y, width: before + width + clearance, size };
            return x >= marginLeft && x + width <= marginRight && !texts.some(box => overlaps(space, box));
        });
        if (spot) return spot;

        const next: TextBox | undefined = texts
            .filter(box => Math.abs(box.x - left) < 1 && box.y < lineY - 1 && lineY - box.y <= LINE_SPACING * anchor.size)
            .sort((a, b) => b.y - a.y)[0];
        if (!next) return null;
        start = next;
    }
    return null;
}

// Room for a note above everything on the page, or below it, lined up with the
// text. `bottom` and `top` are the page's edges. Null if neither margin fits it.
export function placeInMargin(boxes: TextBox[], width: number, size: number, bottom: number, top: number): { x: number; y: number } | null {
    const texts = boxes.filter(box => box.width > 0);
    if (texts.length === 0) return null;
    const right = Math.max(...texts.map(box => box.x + box.width));
    const x = Math.max(0, Math.min(Math.min(...texts.map(box => box.x)), right - width));
    const above = Math.max(...texts.map(box => box.y + box.size)) + 0.5 * size;
    if (above + 1.5 * size <= top) return { x, y: above };
    const below = Math.min(...texts.map(box => box.y - 0.3 * box.size)) - 1.5 * size;
    return below - size >= bottom ? { x, y: below } : null;
}
