// Which PDFs the website refuses (patternCheck.ts). Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { checkPreferredSize, InsufficientPatternTextError, readPatternSizes } from "./parse.js";
import { CrochetPatternError, isCrochetPattern } from "./patternCheck.js";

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

test("crochet written with counts, endings and post stitches is refused", () => {
    const rounds = Array.from({ length: 5 }, (_, i) =>
        `Rnd ${i + 2}: ch3, *sc2tog, FPdc around next st, BLsc in next 2 sts, dc3tog; rep from * around, SLST to top of ch3.`).join(" ");
    assert.equal(isCrochetPattern(rounds), true);
});

test("crochet in UK terms is refused", () => {
    const rounds = Array.from({ length: 5 }, (_, i) =>
        `Round ${i + 2}: ch3 (counts as first tr), 2 tr in next st, *htr in next 2 sts, dtr in next st; rep from * to end, slst to join.`).join(" ");
    assert.equal(isCrochetPattern(rounds), true);
});

test("a knitting pattern written in k, kfb, m1 and yo keeps its crochet finish", () => {
    const rows = Array.from({ length: 4 }, (_, i) =>
        `Row ${i + 1}: K to end. Inc row: kfb, m1l, k to last st, m1r, yo, k1tbl. Next row: P to end.`).join(" ");
    const finish = "Finishing: with a crochet hook, work around the neck: ch 1, sc in each st around, sl st to first sc. " +
        "Picot rnd: ch 1, *sc in next 2 sts, ch 3, sl st in first ch; rep from * around, sl st to first sc. " +
        "Ties (make 2): ch 50, sc in 2nd ch from hook and in each ch to end. Fasten off. Sew one tie to each side, dc to join. " +
        "Armholes: ch 1, sc in each st around, sl st to first sc; ch 1, sc in each sc around, sl st to join.";
    assert.ok((finish.match(/\b(?:sc|dc|ch|sl st)\b/gi)?.length ?? 0) >= 20, "the finish has enough crochet words to count");
    assert.equal(isCrochetPattern(rows + " " + finish), false);
});

test("Tunisian crochet is refused", () => {
    const rows = "Ch 30. Row 1: Tunisian simple stitch (Tss) in each st, return pass. Row 2: Tunisian knit stitch (Tks) in each st. " +
        "Row 3: Tks in each st, return pass. Rows 4-40: work in Tunisian knit stitch. Bind off in Tunisian knit stitch.";
    assert.equal(isCrochetPattern(rows), true);
});

test("a colorwork pattern with DC for dark color is kept", () => {
    const rounds = "Abbreviations: DC = dark color, LC = light color. " + Array.from({ length: 25 }, (_, i) =>
        `Rnd ${i + 1}: *k2 DC, k1 LC; rep from * around.`).join(" ");
    assert.equal(isCrochetPattern(rounds), false);
});

// The website reads sizes as soon as a file is chosen, then checks the size
// before recalculating. Both refuse, from text they've already read.
test("reading sizes and checking the size refuse a crochet PDF", async () => {
    const pdf = await pdfWith(CROCHET_ROUNDS);
    await assert.rejects(readPatternSizes(pdf), CrochetPatternError);
    await assert.rejects(checkPreferredSize(pdf, "M"), CrochetPatternError);
});

test("reading sizes and checking the size refuse a PDF with no text, like a scan", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const pdf = Buffer.from(await doc.save());
    await assert.rejects(readPatternSizes(pdf), InsufficientPatternTextError);
    await assert.rejects(checkPreferredSize(pdf, "M"), InsufficientPatternTextError);
});

test("a knitting PDF with a crochet edging gets through both", async () => {
    const pdf = await pdfWith(KNITTING_ROWS + " " + EDGING);
    assert.equal(await readPatternSizes(pdf), null);
    await checkPreferredSize(pdf, "");
});
