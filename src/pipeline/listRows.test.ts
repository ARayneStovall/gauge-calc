// Rows written out before a part list, through the whole pipeline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { stampPattern } from "./extractStampText.js";

// Invented, size L of 4.
const ROWS = [
    "Sizes: S (M, L, XL)",
    "Yoke",
    "Cast on 54 (58, 62, 66) sts.",
    "Row 1: Sl1, k1, M1R, PM, k10 (11, 12, 13), PM, M1L, k30 (32, 34, 36), M1R, PM,",
    "k10 (11, 12, 13), PM, M1L, k1, p1.",
    "Row 2: Sl1, p2, M1LP, SM, p10 (11, 12, 13), SM, M1RP, p32 (34, 36, 38), M1LP, SM,",
    "p10 (11, 12, 13), SM, M1RP, p3.",
    "Row 3: Sl1, k3, M1R, SM, k10 (11, 12, 13), SM, M1L, k34 (36, 38, 40), M1R, SM,",
    "k10 (11, 12, 13), SM, M1L, k4.",
    "Continue until 10 (11, 12, 13) rows have been worked, counting from Row 1.",
    "You have: 12 (13, 14, 15) sts on the left front, 10 (11, 12, 13) sts on the left shoulder,",
    "50 (54, 58, 62) sts on the back, 10 (11, 12, 13) sts on the right shoulder,",
    "12 (13, 14, 15) sts on the right front.",
    "Weave in the ends and block to the finished measurements.",
];

async function stampedAt(sts: number, rows: number, patternRows: number, lines = ROWS, count = 62) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    lines.forEach((line, i) => page.drawText(line, { x: 20, y: 750 - 20 * i, size: 9, font }));
    const parsed = { stitches_per_4in: 20, rows_per_4in: patternRows, stitch_count: 0, sizes: ["S", "M", "L", "XL"], sections: { sections: [
        { name: "Yoke", source_quote: lines.slice(1, 3).join(" ").slice(0, 12), stitch_count: count, row_count: 0, repeat_multiple: 1, row_repeat_multiple: 1, shaping_phases: [] },
    ] } };
    return stampPattern(Buffer.from(await doc.save()), sts, rows, 0, "L", parsed as any);
}

test("a count the rows set back to what's printed stays there, and isn't missed", async () => {
    const { stamps, missed } = await stampedAt(18, 24, 28);
    const drawn = stamps.map(s => `${s.originalNumber}>${s.rescaledNumber}`);
    // 56 is 4 at the edges, 12 + 28 + 12. The part list alone would move the
    // fronts of 14, which the rows still make.
    for (const stamp of ["62>56", "34>28", "58>52"]) assert.ok(drawn.includes(stamp), `${stamp} in ${drawn}`);
    assert.ok(!drawn.some(d => d.startsWith("14>") && d !== "14>14"), `${drawn}`);
    assert.ok(!missed!.some(m => String(m.original) === "14"), `${missed!.map(m => m.original)}`);
});

test("a pattern with no row gauge is stamped", async () => {
    const { stamps } = await stampedAt(23, 30, 0);
    assert.ok(stamps.some(s => String(s.originalNumber) === "62" && Number(s.rescaledNumber) > 62));
});

test("a list's printed total is what its parts make once the rounds before it have set them", async () => {
    const { stamps } = await stampedAt(24, 32, 28, [
        "Sizes: S (M, L, XL)",
        "Yoke",
        "Now: 20 (22, 24, 26) sts on the left front, 30 (31, 32, 33) sts on the left sleeve,",
        "42 (46, 50, 54) sts on the back, 30 (31, 32, 33) sts on the right sleeve, 20 (22, 24, 26) sts on the right front.",
        "Round 1: M1R, knit sleeve, M1L. 4 sts increased. Round 2: Knit, M1R, knit back. 4 sts increased.",
        "Repeat the last 2 rounds until 8 rounds have been worked.",
        "You now have a total of 174 (184, 194, 204) sts. They sit: 48 (52, 56, 60) sts on the front,",
        "38 (39, 40, 41) sts on the left sleeve, 50 (54, 58, 62) sts on the back, 38 (39, 40, 41) sts on the right sleeve.",
        "Weave in the ends and block to the finished measurements.",
    ], 162);
    const to = (was: string) => Number(stamps.find(s => String(s.originalNumber) === was)!.rescaledNumber);
    assert.equal(to("8"), 10);
    assert.equal(to("194"), to("56") + to("58") + 2 * to("40"));
});
