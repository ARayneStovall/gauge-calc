import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";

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
