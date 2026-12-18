import express from "express";
import { randomUUID } from "node:crypto";
import { checkPreferredSize, describeResults, InsufficientPatternTextError, stampPattern, readPatternSizes, UnknownSizeError } from "./pipeline/extractStampText.js";
import { CrochetPatternError } from "./pipeline/patternCheck.js";
import { LLM_PROVIDER } from "./pipeline/parse.js";
import { closeDb, recordRun, startPurgeSchedule, type RunInput } from "./db/runs.js";
import cors from "cors";
import multer from "multer";
// Uploaded files are buffered fully into memory (see extractAndStamp), so an
// unbounded upload could exhaust the host's RAM; 20MB comfortably covers the
// largest sample patterns (~11MB) with headroom.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const app = express();
// FRONTEND_ORIGIN restricts CORS to the production frontend URL, plus any
// Vercel preview deployment for this same project (each branch/PR gets its
// own unique *.vercel.app subdomain, so a single fixed origin can't cover
// them). Left unset, allows any origin — fine for local development.
const frontendOrigin = process.env.FRONTEND_ORIGIN;
const previewOriginPattern = /^https:\/\/gaugecalculator-[a-z0-9-]+\.vercel\.app$/;
app.use(cors(frontendOrigin ? {
    origin(origin, callback) {
        if (!origin || origin === frontendOrigin || previewOriginPattern.test(origin)) {
            return callback(null, true);
        }
        callback(new Error("Not allowed by CORS"));
    }
} : undefined));

app.get("/", function (req, res) {
    res.send("hello");
});

// Hosts like Render assign the port via PORT; 3001 remains the local default.
const port = Number(process.env.PORT) || 3001;
const server = app.listen(port, function () {
    console.log(`Server running on port ${port}`);
});
// Old pattern text is cleared at startup and daily, not only after a run.
const purgeTimer = startPurgeSchedule();

// Render sends this when a new version takes over. Without it, Node stops at
// once and cuts off anyone who is partway through a recalculation. Render's free
// plan drops those connections anyway, so the page also retries once.
process.on("SIGTERM", function () {
    console.log("Shutting down once current requests finish");
    // Then lets the last runs finish recording.
    clearInterval(purgeTimer);
    server.close(() => void closeDb().finally(() => process.exit(0)));
});

// What pdfjs throws for a file it can't open.
const UNREADABLE_PDF: Record<string, string> = {
    InvalidPDFException: "This file couldn't be opened as a PDF. Try downloading the pattern again.",
    PasswordException: "This PDF is locked with a password. Save an unlocked copy and try that."
};

// Takes just the pdf and returns its sizes, so the website can offer them as
// soon as a pattern is chosen. `sizes` is null when there's no list to read.
app.post("/api/sizes", upload.single("pdf"), async function (req, res) {
    if (req.file === undefined) {
        res.status(422).send("Choose a pattern PDF first.");
        return;
    }
    try {
        res.json({ sizes: await readPatternSizes(req.file.buffer) });
    } catch (error) {
        const message = isRefusal(error) ? error.message : UNREADABLE_PDF[(error as Error)?.name];
        if (message) {
            res.status(422).send(message);
            return;
        }
        console.error("Error reading sizes:", error);
        res.status(500).send("Error reading the pattern's sizes");
    }
});

// Accepts a multipart upload (pdf + knitter's gauge, the size being made if the
// pattern has more than one, and optionally a manual stamp offset) and returns the same PDF with
// gauge-adjusted numbers stamped over the originals. The uploaded file never
// touches disk — multer keeps it in memory and it's passed straight through
// to extractAndStamp.
// The PDF and what changed in it, as one multipart response the page reads
// with Response.formData(). Only sent when the page asks for it, so a page
// from before this still gets a plain PDF.
function sendWithResults(res: express.Response, pdfBytes: Uint8Array, results: unknown) {
    const boundary = `gaugeCalc-${randomUUID()}`;
    const part = (headers: string) => Buffer.from(`--${boundary}\r\n${headers}\r\n\r\n`);
    res.set("Content-Type", `multipart/form-data; boundary=${boundary}`);
    res.send(Buffer.concat([
        part(`Content-Disposition: form-data; name="results"\r\nContent-Type: application/json`),
        Buffer.from(JSON.stringify(results)),
        Buffer.from("\r\n"),
        part(`Content-Disposition: form-data; name="pdf"; filename="pattern.pdf"\r\nContent-Type: application/pdf`),
        Buffer.from(pdfBytes),
        Buffer.from(`\r\n--${boundary}--\r\n`)
    ]));
}

// A pattern the site won't recalculate (no text to read, or crochet), with a
// message saying why.
function isRefusal(error: unknown): error is Error {
    return error instanceof InsufficientPatternTextError || error instanceof CrochetPatternError;
}

// A message for the knitter: plain text, or JSON for a page that asks for results.
function sendProblem(req: express.Request, res: express.Response, status: number, error: { message: string }) {
    if (req.body?.withResults === "1") res.status(status).json({ message: error.message });
    else res.status(status).send(error.message);
}

app.post("/api/rescale", upload.single("pdf"), async function (req, res) {
    const started = Date.now();
    const knitterGaugeSts = Number(req.body?.knitterGaugeSts);
    const knitterGaugeRow = Number(req.body?.knitterGaugeRow);
    const stampDx = Number(req.body?.stampDx) || 0;
    const preferredSize = String(req.body?.preferredSize ?? "").trim();
    // What to record once the knitter has their answer (src/db/runs.ts).
    let outcome: Pick<RunInput, "outcome" | "message" | "errorName" | "results"> = { outcome: "failed" };
    try {
        if (req.file === undefined) {
            throw new Error("no file found");
        }
        // A blank field arrives as 0, which would rescale every count to nothing.
        if (![knitterGaugeSts, knitterGaugeRow].every(gauge => Number.isFinite(gauge) && gauge > 0)) {
            const message = "Enter your stitches and rows per 4 inches. Both need to be more than 0.";
            outcome = { outcome: "bad_gauge", message };
            sendProblem(req, res, 422, { message });
            return;
        }
        await checkPreferredSize(req.file.buffer, preferredSize);
        // Only a pattern without a size list gets this far with no size.
        const stamped = await stampPattern(req.file.buffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize || "3");
        const results = describeResults(stamped);
        outcome = { outcome: "done", results };
        if (req.body.withResults === "1") {
            sendWithResults(res, stamped.pdfBytes, results);
            return;
        }
        res.set("Content-Type", "application/pdf");
        res.send(stamped.pdfBytes);
    } catch (error) {
        // Expected answers, not failures, so they aren't logged as errors.
        if (error instanceof UnknownSizeError || isRefusal(error)) {
            outcome = { outcome: error instanceof UnknownSizeError ? "unknown_size" : "refused", message: error.message };
            sendProblem(req, res, 422, error);
            return;
        }
        console.error("Error processing pattern:", error);
        // The LLM provider being overloaded (503) or rate-limited (429) is
        // temporary and not the user's fault, but it used to surface as the
        // same generic 500 as a real bug. These have already been retried
        // (promptingGemini.ts), so tell the user to try again later instead.
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 503 || status === 429) {
            const message = "The pattern reader is overloaded right now. Please try again in a few minutes.";
            outcome = { outcome: "overloaded", message };
            sendProblem(req, res, 503, { message });
            return;
        }
        outcome = { outcome: "failed", errorName: (error as Error | null)?.name ?? typeof error };
        res.status(500).send("Error processing pattern");
    } finally {
        // After the response, so the knitter never waits on the database.
        if (req.file !== undefined) {
            recordRun({
                ...outcome,
                durationMs: Date.now() - started,
                pdf: req.file.buffer,
                gaugeSts: knitterGaugeSts,
                gaugeRows: knitterGaugeRow,
                size: preferredSize,
                stampDx,
                llmProvider: LLM_PROVIDER
            });
        }
    }
});

// Catches errors thrown by upload.single() itself (e.g. multer's file-size
// limit), which happen before the route handler's own try/catch runs.
app.use(function (err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        res.status(413).send("PDF is too large (20MB max)");
        return;
    }
    console.error("Unhandled error:", err);
    res.status(500).send("Unexpected server error");
});

