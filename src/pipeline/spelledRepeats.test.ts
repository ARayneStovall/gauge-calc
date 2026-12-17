import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    assert.deepEqual((await stampLine("Repeat Round 1 nineteen more times (2", "0 rounds total)")).stamps, both);
    // The word over two lines.
    assert.deepEqual((await stampLine("Repeat Round 1 twenty-", "\nnine more times (30 rounds total)")).stamps, []);
});

test("one more times loses its s", async () => {
    // Boxes over the word, the total and the "s".
    assert.deepEqual(await stampLine("Repeat Round 1 three more times (4 rounds total)"), { stamps: ["4>2", "three>1"], boxes: 3 });
    assert.equal((await stampLine("Repeat Round 1 nineteen more times (20 rounds total)")).boxes, 2);
});

test("the output inspector finds a number stamped as a word", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inspect-"));
    const save = async (folder: string, name: string, text: string) => {
        const doc = await PDFDocument.create();
        doc.addPage([400, 400]).drawText(text, { x: 40, y: 300, size: 11 });
        fs.mkdirSync(path.join(dir, folder), { recursive: true });
        fs.writeFileSync(path.join(dir, folder, name), await doc.save());
    };
    try {
        await save("samplePatterns", "a.pdf", "nineteen");
        await save("output", "a-stamped.pdf", "eleven");
        fs.mkdirSync(path.join(dir, "diagnostics"));
        const inspect = (rescaledNumber: number) => {
            fs.writeFileSync(path.join(dir, "diagnostics", "a-diagnostics.json"), JSON.stringify({ diagnostics: [{ page: 1, rescaledNumber }] }));
            return execFileSync(process.execPath, [path.resolve("scripts/inspect_output.mjs")], { cwd: dir, encoding: "utf8", env: { ...process.env, SAMPLE_PATTERNS_DIR: path.join(dir, "samplePatterns") } });
        };
        assert.match(inspect(11), /expected rescaled values: 11/);
        assert.doesNotMatch(inspect(11), /MISSING/);
        assert.match(inspect(12), /MISSING .*12/);
        await save("output", "a-stamped.pdf", "one");
        assert.match(inspect(1), /expected rescaled values: 1/);
        assert.doesNotMatch(inspect(1), /MISSING/);
    } finally {
        fs.rmSync(dir, { recursive: true });
    }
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
