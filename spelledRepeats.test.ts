import assert from "node:assert/strict";
import { test } from "node:test";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "./extractStampText.js";

// Stamps a small pattern whose repeat line is printed in these pieces, each in a
// different font from the last so the PDF keeps them apart. A "\n" starts a line.
async function stampLine(...pieces: string[]) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const fonts = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
    const filler = Array(12).fill("Weave in the ends and block to the finished measurements.");
    let y = 700;
    for (const line of [["Leg"], ["Round 1: k2, p1."], pieces, ["Next part"], ...filler.map(text => [text])]) {
        let x = 40;
        line.forEach((piece, i) => {
            if (piece.startsWith("\n")) [x, y] = [40, y - 20];
            const text = piece.trimStart() === piece ? piece : piece.replace("\n", "");
            page.drawText(text, { x, y, size: 11, font: fonts[i % 2]! });
            x += fonts[i % 2]!.widthOfTextAtSize(text, 11);
        });
        y -= 20;
    }
    const rows = Number(/(\d+) rounds total/.exec(pieces.join(""))![1]);
    const parsed = { stitches_per_4in: 32, rows_per_4in: 48, stitch_count: 0, sections: { sections: [{ name: "Leg", source_quote: "Leg Round 1: k2", stitch_count: 0, row_count: rows, repeat_multiple: 1, row_repeat_multiple: 1 }] } };
    const { stamps, pdfBytes } = await stampPattern(Buffer.from(await doc.save()), 20, 28, 0, "S", parsed);
    const stamped = await (await getDocument({ data: new Uint8Array(pdfBytes) }).promise).getPage(1);
    const { fnArray } = await stamped.getOperatorList();
    // The only shapes on the page are the boxes over old text.
    return { stamps: stamps.map(s => `${s.originalNumber}>${s.rescaledNumber}`).sort(), boxes: fnArray.filter(fn => fn === OPS.constructPath).length };
}

test("a spelled-out repeat and its total are stamped together or not at all", async () => {
    const both = ["20>12", "nineteen>11"];
    assert.deepEqual((await stampLine("Repeat Round 1 nineteen more times (20 rounds total)")).stamps, both);
    assert.deepEqual((await stampLine("Repeat Round 1 nine", "teen more times (20 rounds total)")).stamps, both);
    // The total in two pieces, and the word over two lines.
    assert.deepEqual((await stampLine("Repeat Round 1 nineteen more times (2", "0 rounds total)")).stamps, []);
    assert.deepEqual((await stampLine("Repeat Round 1 twenty-", "\nnine more times (30 rounds total)")).stamps, []);
});

test("one more times loses its s", async () => {
    // Boxes over the word, the total and the "s".
    assert.deepEqual(await stampLine("Repeat Round 1 three more times (4 rounds total)"), { stamps: ["4>2", "three>1"], boxes: 3 });
    assert.equal((await stampLine("Repeat Round 1 nineteen more times (20 rounds total)")).boxes, 2);
});
