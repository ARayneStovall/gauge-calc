// Which PDFs the website refuses (patternCheck.ts). Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { InsufficientPatternTextError } from "./parse.js";
import { checkKnittingPattern, CrochetPatternError, isCrochetPattern } from "./patternCheck.js";

const CROCHET_ROUNDS = Array.from({ length: 6 }, (_, i) =>
    `Rnd ${i + 2}: ch 1, sc in first st, *dc in next 2 sts, hdc in next st, sc in next st; rep from * around, sl st to first sc.`).join(" ");

const KNITTING_ROWS = Array.from({ length: 12 }, (_, i) =>
    `Row ${i + 1}: K2, *p2, k2; rep from * to end. Dec row: k1, k2tog, knit to last 3 sts, ssk, k1. Purl 1 row.`).join(" ");

const EDGING = "Edging: with a crochet hook, join yarn at the side seam. Rnd 1: ch 1, sc evenly around, sl st to first sc. " +
    "Rnd 2: ch 1, *sc in next st, ch 3, sl st in same st; rep from * around. Fasten off. Make the straps: ch 60, turn, sc in each ch. " +
    "Rnd 3: ch 1, sc in each sc around, sl st to join. Armhole edging: work as for the neck edging, Rnds 1-3: ch 1, sc evenly around, " +
    "sl st to first sc; ch 1, *sc in next st, ch 3, sl st in same st; rep from *; ch 1, sc in each sc, sl st to join.";

const ABBREVIATIONS = "Abbreviations: ch = chain, sc = single crochet, dc = double crochet, hdc = half double crochet, sl st = slip stitch, " +
    "k = knit, p = purl, k2tog = knit 2 together, ssk = slip, slip, knit.";

test("a crochet pattern is refused", () => {
    assert.equal(isCrochetPattern(CROCHET_ROUNDS), true);
});

test("a knitting pattern is kept", () => {
    assert.equal(isCrochetPattern(KNITTING_ROWS), false);
});

test("a knitting pattern with a crochet edging and straps is kept", () => {
    assert.ok((EDGING.match(/\b(?:sc|ch|sl st)\b/gi)?.length ?? 0) >= 20, "the edging alone has enough crochet words to count");
    assert.equal(isCrochetPattern(KNITTING_ROWS + " " + EDGING), false);
});

test("crochet abbreviations in a knitting pattern's list are kept", () => {
    assert.equal(isCrochetPattern(ABBREVIATIONS + " " + KNITTING_ROWS), false);
});

test("a few crochet words with no knitting words aren't enough to refuse", () => {
    assert.equal(isCrochetPattern("Finishing: ch 1, sc evenly along the edge, sl st to join. Weave in ends."), false);
});

test("crochet words are only counted as whole words", () => {
    assert.equal(isCrochetPattern("Chest Schematic scheme dcx each change ".repeat(30)), false);
});

async function pdfWith(text: string): Promise<Buffer> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const words = text.split(" ");
    let page = doc.addPage([612, 792]);
    let y = 760;
    for (let i = 0; i < words.length; i += 12) {
        if (y < 40) { page = doc.addPage([612, 792]); y = 760; }
        page.drawText(words.slice(i, i + 12).join(" "), { x: 30, y, size: 9, font });
        y -= 14;
    }
    return Buffer.from(await doc.save());
}

test("checkKnittingPattern refuses a crochet PDF", async () => {
    await assert.rejects(checkKnittingPattern(await pdfWith(CROCHET_ROUNDS)), CrochetPatternError);
});

test("checkKnittingPattern refuses a PDF with no text, like a scan", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    await assert.rejects(checkKnittingPattern(Buffer.from(await doc.save())), InsufficientPatternTextError);
});

test("checkKnittingPattern passes a knitting PDF with a crochet edging", async () => {
    await checkKnittingPattern(await pdfWith(KNITTING_ROWS + " " + EDGING));
});
