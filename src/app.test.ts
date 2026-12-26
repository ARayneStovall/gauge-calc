// The API's answers that come back before a pattern is ever sent to Gemini, so
// they need no API key and no database.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PDFDocument } from "pdf-lib";

describe("the API's answers without Gemini", () => {
    let server: Server;
    let url: string;
    let blankPdf: Uint8Array;

    before(async () => {
        // Set before app.ts loads, because .env never overrides a set variable.
        process.env.GEMINI_API_KEY = "";
        process.env.DATABASE_URL = "";
        const { app } = await import("./app.js");
        server = app.listen(0);
        await new Promise(resolve => server.once("listening", resolve));
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const pdf = await PDFDocument.create();
        pdf.addPage();
        blankPdf = await pdf.save();
    });

    after(() => {
        server.close();
        server.closeAllConnections();
    });

    async function post(path: string, fields: Record<string, string>, pdf?: Uint8Array) {
        const form = new FormData();
        for (const [name, value] of Object.entries(fields)) form.append(name, value);
        if (pdf) form.append("pdf", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), "pattern.pdf");
        const response = await fetch(url + path, { method: "POST", body: form });
        return { status: response.status, body: await response.text() };
    }

    const gauge = { knitterGaugeSts: "20", knitterGaugeRow: "28" };

    test("GET / says hello, which the uptime monitor looks for", async () => {
        const response = await fetch(url);
        assert.equal(response.status, 200);
        assert.equal(await response.text(), "hello");
    });

    for (const path of ["/api/sizes", "/api/rescale"]) {
        test(`${path} asks for a PDF when there is none`, async () => {
            assert.deepEqual(await post(path, gauge), { status: 422, body: "Choose a pattern PDF first." });
        });

        test(`${path} refuses a PDF with no text to read`, async () => {
            const { status, body } = await post(path, gauge, blankPdf);
            assert.equal(status, 422);
            assert.match(body, /text/);
        });

        test(`${path} refuses a PDF over 20MB`, async () => {
            const tooLarge = new Uint8Array(20 * 1024 * 1024 + 1);
            assert.deepEqual(await post(path, gauge, tooLarge), { status: 413, body: "PDF is too large (20MB max)" });
        });
    }

    test("/api/rescale sends a missing PDF as JSON to a page that asks for results", async () => {
        const { status, body } = await post("/api/rescale", { ...gauge, withResults: "1" });
        assert.equal(status, 422);
        assert.deepEqual(JSON.parse(body), { message: "Choose a pattern PDF first." });
    });

    for (const [name, value] of [["blank", ""], ["zero", "0"]] as const) {
        test(`/api/rescale refuses a ${name} gauge`, async () => {
            for (const field of ["knitterGaugeSts", "knitterGaugeRow"]) {
                assert.deepEqual(await post("/api/rescale", { ...gauge, [field]: value }, blankPdf), {
                    status: 422,
                    body: "Enter your stitches and rows per 4 inches. Both need to be more than 0."
                });
            }
        });
    }
});
