import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import path from "path";

// Flattens every page's text into one string (patternText) for the LLM to
// read, while recording each text item's character offset into that
// flattened string (pageTextInfoArrays). The offsets are what let a later
// matching pass scope a number match to the correct section, even though
// sections and text items are tracked completely separately. Shared by
// stampPattern and the answer key builder
// (scripts/build_eval_dataset.mjs), which doesn't stamp anything.
export async function extractPatternText(pdfBuffer: Buffer): Promise<{ patternText: string; pageTextInfoArrays: TextItemInfo[][]; pdf: PDFDocumentProxy }> {
    const require = createRequire(import.meta.url);
    const pdfjsDistPath = require.resolve("pdfjs-dist");
    const fontDataPath = path.join(path.resolve(pdfjsDistPath, "../../standard_fonts"), "/");
    const cmapPath = path.join(path.resolve(pdfjsDistPath, "../../cmaps"), "/");

    const uint8Array = new Uint8Array(pdfBuffer);
    const pdf = await getDocument({ data: uint8Array, standardFontDataUrl: fontDataPath, cMapUrl: cmapPath }).promise;

    let patternText = "";
    const pageTextInfoArrays: TextItemInfo[][] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const viewportHeight = page.getViewport({ scale: 1 }).height;
        const marginBand = viewportHeight * 0.08;

        let pageText = "";
        const pageItemInfos: TextItemInfo[] = [];
        const pageStartOffset = patternText.length;
        let prevEnd: number | null = null;
        let prevY: number | null = null;

        textContent.items.forEach((item: TextItem | TextMarkedContent) => {
            // pageItemInfos is later indexed positionally by idx against a
            // *second*, independently-fetched textContent.items array (the
            // stamping pass in stampPattern
            // re-fetches each page's text content rather than reusing this
            // one). pdfjs returns items in the same deterministic order both
            // times, so that positional lookup only stays valid if every
            // item here — including ones we don't want matched — gets a
            // pageItemInfos entry of its own. Skipping the push (as this
            // used to do) shifted every later item's info one slot out of
            // alignment for the rest of the page, silently associating text
            // items with the wrong character offset. A sentinel offset of -1
            // keeps such items permanently outside any real matching range
            // (ranges always start at 0 or above) without disturbing the
            // alignment of everything after them.
            if (!("str" in item)) {
                pageItemInfos.push({ text: "", offset: -1, y: 0 });
                return;
            }
            const str = item.str;

            // Skip an isolated page-number stamp: a text item that is
            // exactly the page's own 1-indexed number, sitting in the
            // page's top or bottom margin. pdfjs otherwise interleaves these
            // directly into the flattened body text wherever the page break
            // falls — often mid-sentence — where a stray digit can throw off
            // counting-sensitive extraction (e.g. matching a bracketed size
            // list). Requiring both the exact page-number match and the
            // margin-band position (confirmed against every sample PDF)
            // keeps this from ever touching a real stitch/row count.
            const y = item.transform?.[5];
            const isPageNumberStamp = /^\d+$/.test(str.trim()) && Number(str.trim()) === i && typeof y === "number" && (y < marginBand || y > viewportHeight - marginBand);
            if (isPageNumberStamp) {
                pageItemInfos.push({ text: str, offset: -1, y: y ?? 0 });
                return;
            }

            // Adjacent items on the same line separated by (near) zero
            // horizontal gap are typically one word pdfjs split mid-glyph —
            // most often a ligature like "ff"/"fi" rendered as its own glyph
            // run, e.g. "Cuffs" arriving as three items "Cu"/"ff"/"s".
            // Unconditionally inserting a space between every item (as this
            // used to do) mangled words like that into "Cu ff s" in the
            // LLM's own input text. Only insert a space when the gap is
            // wide enough to be a real visual space, scaled to this item's
            // own font size so it holds across differently-sized text.
            const x = item.transform?.[4];
            const fontSize = Math.abs(item.transform?.[3]) || 10;
            const gap = (typeof x === "number" && typeof prevEnd === "number" && prevY === y) ? x - prevEnd : Infinity;
            if (pageText.length > 0 && gap > fontSize * 0.15) pageText += " ";

            const offset = pageStartOffset + pageText.length;
            pageText += str;
            pageItemInfos.push({ text: str, offset, x: x ?? 0, y: y ?? 0 });

            if (typeof x === "number" && typeof item.width === "number") {
                prevEnd = x + item.width;
                prevY = y;
            } else {
                prevEnd = null;
                prevY = null;
            }
        });

        pageText += " ";
        pageTextInfoArrays.push(pageItemInfos);
        patternText += pageText;
    }

    return { patternText, pageTextInfoArrays, pdf };
}

// One piece of text in the PDF: where it starts in the pattern's text, or -1 if
// it isn't in it, its left edge and its baseline on the page.
export interface TextItemInfo {
    text: string;
    offset: number;
    // Left out for items that aren't in the text.
    x?: number;
    y: number;
}

// Some PDFs store a page's top line after the text under it, so a heading there
// sits after its own section in the pattern's text. For each such line, where
// its page's text starts, keyed by the offset of each item on the line. A line
// printed in more than one place isn't one: two columns can start level. Only
// the item at the page's left edge counts, so a heading over a second column
// doesn't, whether it starts higher than the first or level with it. A
// title printed at the same height on most pages doesn't count as the top line.
export function findPageTops(pages: TextItemInfo[][]): PageTops {
    const tops: PageTops = new Map();
    const place = (item: TextItemInfo) => `${Math.round(item.y)} ${item.text.trim()}`;
    const pagesWith = new Map<string, number>();
    for (const items of pages) {
        for (const at of new Set(items.map(place))) pagesWith.set(at, (pagesWith.get(at) ?? 0) + 1);
    }
    const isRunningTitle = (item: TextItemInfo) => pagesWith.get(place(item))! > Math.max(2, pages.length / 2);
    for (const items of pages) {
        const printed = items.filter(item => item.offset >= 0 && item.text.trim());
        const highest = Math.max(...printed.filter(item => !isRunningTitle(item)).map(item => item.y));
        const line = printed.flatMap((item, i) => !isRunningTitle(item) && item.y > highest - 0.5 ? [i] : []);
        if (!line.length || line.at(-1)! - line[0]! !== line.length - 1) continue;
        const leftEdge = Math.min(...printed.map(item => item.x!));
        for (const i of line) {
            if (printed[i]!.x! <= leftEdge + 2) tops.set(printed[i]!.offset, printed[0]!.offset);
        }
    }
    return tops;
}

export type PageTops = Map<number, number>;

// The text items a word is printed across, which can be more than one ("nine" +
// "teen"). Null unless they cover it all on one line of one page.
export function findWordItems(items: TextItemInfo[], offset: number, length: number): number[] | null {
    const found = items.flatMap((item, i) => item.offset >= 0 && item.offset < offset + length && item.offset + item.text.length > offset ? [i] : []);
    let covered = offset;
    for (const i of found) {
        const item = items[i]!;
        if (item.offset > covered || Math.abs(item.y - items[found[0]!]!.y) > 0.5) return null;
        covered = item.offset + item.text.length;
    }
    return found.length > 0 && covered >= offset + length ? found : null;
}
