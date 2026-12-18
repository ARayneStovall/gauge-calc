import assert from "node:assert/strict";
import { test } from "node:test";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "./extractStampText.js";

// Stamps a small pattern whose cast-on line is printed in these pieces, each in a
// different font from the last so the PDF keeps them apart. A "\n" starts a line.
async function stampCastOn(stitchCount: number, ...pieces: string[]) {
    return stampBack({ stitch_count: stitchCount }, pieces);
}

async function stampBack(section: object, pieces: string[]) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const fonts = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
    const filler = Array(12).fill("Weave in the ends and block to the finished measurements.");
    let y = 700;
    for (const line of [["Back"], pieces, ["Next part"], ...filler.map(text => [text])]) {
        let x = 40;
        line.forEach((piece, i) => {
            if (piece.startsWith("\n")) [x, y] = [40, y - 20];
            const text = piece.replace("\n", "");
            page.drawText(text, { x, y, size: 11, font: fonts[i % 2]! });
            x += fonts[i % 2]!.widthOfTextAtSize(text, 11);
        });
        y -= 20;
    }
    const parsed = { stitches_per_4in: 32, rows_per_4in: 48, stitch_count: 0, sections: { sections: [{ name: "Back", source_quote: "Back Cast on", stitch_count: 0, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, ...section }] } };
    const { stamps, pdfBytes } = await stampPattern(Buffer.from(await doc.save()), 20, 28, 0, "S", parsed);
    const stamped = await (await getDocument({ data: new Uint8Array(pdfBytes) }).promise).getPage(1);
    const { fnArray } = await stamped.getOperatorList();
    // The only shapes on the page are the boxes over old text.
    return { stamps: stamps.map(s => `${s.originalNumber}>${s.rescaledNumber}@${Math.round(s.x)}`), boxes: fnArray.filter(fn => fn === OPS.constructPath).length };
}

test("a count split over two pieces of text is stamped as one number", async () => {
    const whole = await stampCastOn(103, "Cast on 103 sts.");
    assert.equal(whole.boxes, 1);
    assert.match(whole.stamps.join(), /^103>64@\d+$/);
    // One box over both pieces, with the new number where it is when printed whole.
    assert.deepEqual(await stampCastOn(103, "Cast on 1", "03 sts."), whole);
    assert.deepEqual(await stampCastOn(103, "Cast on 1", "0", "3 sts."), whole);
    assert.deepEqual(await stampCastOn(103, "Cast on 10", "3"), (await stampCastOn(103, "Cast on 103")));
});

test("a count's first digits aren't a number of their own, and a line break ends a number", async () => {
    assert.deepEqual(await stampCastOn(10, "Cast on 1", "03 sts."), { stamps: [], boxes: 0 });
    assert.deepEqual(await stampCastOn(103, "Cast on 1", "\n03 sts."), { stamps: [], boxes: 0 });
});

test("a shaping's count split over two pieces of text is stamped where the shaping found it", async () => {
    // 60 - 2 x 12 = 36: the decrease row written out, then 11 more.
    const section = { stitch_count: 36, new_stitch_count: 22, shaping_phases: [{ start_stitch_count: 60, stitches_per_event: 2, event_count: 12, interval_rows: 4 }] };
    const whole = await stampBack(section, ["Cast on 60 sts. Dec row: k1, ssk, k to last 3 sts, k2tog, k1. Work 3 rows even. Repeat the last 4 rows 11 more times. 36 sts."]);
    assert.ok(whole.stamps.some(s => s.startsWith("11>")), whole.stamps.join());
    const split = await stampBack(section, ["Cast on 60 sts. Dec row: k1, ssk, k to last 3 sts, k2tog, k1. Work 3 rows even. Repeat the last 4 rows 1", "1 more times. 36 sts."]);
    // The same stamps, near the same place: the second piece is in bold.
    const [numbers, xs] = [(r: typeof whole) => r.stamps.map(s => s.split("@")[0]), (r: typeof whole) => r.stamps.map(s => Number(s.split("@")[1]))];
    assert.deepEqual(numbers(split), numbers(whole));
    assert.equal(split.boxes, whole.boxes);
    xs(split).forEach((x, i) => assert.ok(Math.abs(x - xs(whole)[i]!) <= 3, `${x} vs ${xs(whole)[i]}`));
});
