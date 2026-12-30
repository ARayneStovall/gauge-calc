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
    const rows = Number(/(\d+) (?:rounds|rows) total/.exec(pieces.join(""))![1]);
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
    assert.deepEqual((await stampLine("Repeat Round 1 nineteen more times (2", "0 rounds total)")).stamps, both);
    // The word over two lines.
    assert.deepEqual((await stampLine("Repeat Round 1 twenty-", "\nnine more times (30 rounds total)")).stamps, []);
});

test("one more times loses its s", async () => {
    // Boxes over the word, the total and the "s".
    assert.deepEqual(await stampLine("Repeat Round 1 three more times (4 rounds total)"), { stamps: ["4>2", "three>1"], boxes: 3 });
    assert.equal((await stampLine("Repeat Round 1 nineteen more times (20 rounds total)")).boxes, 2);
});

test("a later mention of a repeat's total agrees with it", async () => {
    const line = (round: string, after: string) => stampLine(`Round 1: ${round}. Round 2: knit. Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total).`, `\n${after}`);
    // 35 rounds is nearest, but the repeat needs an even number.
    assert.deepEqual((await line("knit", "When 60 rounds have been worked, stop.")).stamps, ["60>36", "60>36", "twenty-nine>17"]);
    assert.deepEqual((await line("k2tog, knit", "After working 60 rounds, stop.")).stamps, []);
    for (const after of ["Continue until 60 rounds have been worked.", "Continue in this way until 60 rounds are complete.", "Work through Round 60, then stop."]) {
        assert.deepEqual((await line("knit", after)).stamps, ["60>36", "60>36", "twenty-nine>17"], after);
        assert.deepEqual((await line("k2tog, knit", after)).stamps, [], after);
    }
    // A mention in two pieces changes with the rest.
    assert.deepEqual((await stampLine("Round 2: knit. Repeat Round 1 nineteen more times (20 rounds total).", "\nWhen 2", "0 rounds have been worked, stop.")).stamps, ["20>12", "20>12", "nineteen>11"]);
    // Another 60 rounds is its own count.
    assert.deepEqual((await line("k2tog, knit", "Work 60 rounds even.")).stamps, ["60>35"]);
    // After that, 60 could mean either, so it's left to the usual rules.
    assert.deepEqual((await stampLine("Round 1: knit. Round 2: knit. Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total).", "\nWork 60 rounds even.", "\nAfter 60 rounds even, stop.")).stamps, ["60>35", "60>35", "60>36", "twenty-nine>17"]);
});

test("decreases, short rows and rows that aren't written out leave the repeat and its total alone", async () => {
    const repeat = "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total).";
    assert.deepEqual((await stampLine(`Round 1: k1, ssk, k to end. Round 2: knit. ${repeat}`)).stamps, []);
    assert.deepEqual((await stampLine(`Round 1: k to last 5 sts. Round 2: knit. ${repeat}`)).stamps, []);
    assert.deepEqual((await stampLine("Repeat Rounds 3 and 4 twenty-nine more times (60 rounds total).")).stamps, []);
});

test("flat knitting ends on the same side", async () => {
    // 9 rows is nearest, but 16 rows ends on an even one.
    assert.deepEqual((await stampLine("Row 1: knit. Repeat Row 1 fifteen more times (16 rows total).")).stamps, ["16>10", "fifteen>9"]);
});

// A whole page of lines, at the pattern's 24 stitches against `sts`.
async function stampPage(lines: string[], sts: number, knitterRows: number, sections: Array<{ name: string; source_quote: string; stitch_count: number; row_count?: number }>) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const filler = Array(12).fill("Weave in the ends and block to the finished measurements.");
    [...lines, ...filler].forEach((line, i) => page.drawText(line, { x: 20, y: 760 - 20 * i, size: 9, font }));
    const parsed = { stitches_per_4in: 24, rows_per_4in: 32, stitch_count: 0, sections: { sections: sections.map(s => ({ row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, ...s })) } };
    return stampPattern(Buffer.from(await doc.save()), sts, knitterRows, 0, "S", parsed);
}

test("a count that equals a split's total elsewhere isn't rounded to the split", async () => {
    const { changes } = await stampPage([
        "Sizes S (M, L, XL)",
        "Body",
        "Cast on 36 (40, 44, 52) sts. Set-up round: k3 (3, 4, 4), p12 (14, 14, 18), knit to end.",
        "Sleeve",
        "Cast on 36 sts and work even.",
    ], 26, 32, [{ name: "Body", source_quote: "Cast on 36 (40", stitch_count: 36 }, { name: "Sleeve", source_quote: "Cast on 36 sts and", stitch_count: 36 }]);
    assert.equal(changes.find(c => c.section === "Sleeve")?.now, "39");
});

// A sock leg that says its rounds before the repeat does.
const leg = (above: string, round: string) => stampPage([
    "Sizes S (M, L, XL)", above, "Leg", "Cast on 40 (44, 48, 52) sts. Work 60 rounds as follows.", `Round 1: ${round}. Round 2: purl.`,
    "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total).",
], 24, 20, [{ name: "Leg", source_quote: "Leg Cast on 40", stitch_count: 40, row_count: 60 }]);
const rounds = async (above: string, round: string) => (await leg(above, round)).changes.filter(c => c.was === "60" || c.was === "twenty-nine").map(c => `${c.was}>${c.now}`);

test("a gauge statement nearby doesn't make a repeat part of a swatch", async () => {
    assert.deepEqual(await rounds("Gauge: 24 sts and 32 rows = 4 inches.", "knit"), ["60>38", "twenty-nine>18", "60>38"]);
    // A swatch still is one.
    assert.ok(!(await rounds("Gauge swatch", "knit")).includes("twenty-nine>18"));
});

test("where a repeat can't change, the same count before it doesn't either", async () => {
    assert.deepEqual(await rounds("Weave as you go.", "k1, ssk, k to end"), []);
});

test("a blocked repeat leaves the repeat before it to change", async () => {
    const after = async (...between: string[]) => (await stampPage([
        "Sizes S (M, L, XL)", "Leg", "Cast on 40 (44, 48, 52) sts. Work 60 rounds as follows.", "Round 1: knit. Round 2: purl.",
        "Repeat Rounds 1 and 2 twenty-nine more times (60 rounds total).", ...between,
        "Round 3: k1, ssk, k to end. Round 4: purl.", "Repeat Rounds 3 and 4 twenty-nine more times (60 rounds total).",
    ], 24, 20, [{ name: "Leg", source_quote: "Leg Cast on 40", stitch_count: 40, row_count: 60 }])).changes.filter(c => c.was === "60" || c.was === "twenty-nine").map(c => `${c.was}>${c.now}`);
    assert.deepEqual(await after(), ["60>38", "twenty-nine>18", "60>38"]);
    // Its later mention changes with it.
    assert.deepEqual(await after("When 60 rounds have been worked, place a marker."), ["60>38", "twenty-nine>18", "60>38", "60>38"]);
});
