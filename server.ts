import express from "express";
import { checkPreferredSize, extractAndStamp, InsufficientPatternTextError, readPatternSizes, UnknownSizeError } from "./extractStampText.js";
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

// Render sends this when a new version takes over. Without it, Node stops at
// once and cuts off anyone who is partway through a recalculation. Render's free
// plan drops those connections anyway, so the page also retries once.
process.on("SIGTERM", function () {
    console.log("Shutting down once current requests finish");
    server.close(() => process.exit(0));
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
        const message = error instanceof InsufficientPatternTextError ? error.message : UNREADABLE_PDF[(error as Error)?.name];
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
app.post("/api/rescale", upload.single("pdf"), async function (req, res) {
    try {
        const knitterGaugeSts = Number(req.body.knitterGaugeSts);
        const knitterGaugeRow = Number(req.body.knitterGaugeRow);
        const stampDx = Number(req.body.stampDx) || 0;
        const preferredSize = String(req.body.preferredSize ?? "").trim();
        if (req.file === undefined) {
            throw new Error("no file found");
        }
        // A blank field arrives as 0, which would rescale every count to nothing.
        if (![knitterGaugeSts, knitterGaugeRow].every(gauge => Number.isFinite(gauge) && gauge > 0)) {
            res.status(422).send("Enter your stitches and rows per 4 inches. Both need to be more than 0.");
            return;
        }
        await checkPreferredSize(req.file.buffer, preferredSize);
        // Only a pattern without a size list gets this far with no size.
        const pdfBytes = await extractAndStamp(req.file.buffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize || "3");
        res.set("Content-Type", "application/pdf");
        res.send(pdfBytes);
    } catch (error) {
        if (error instanceof UnknownSizeError) {
            res.status(422).send(error.message);
            return;
        }
        console.error("Error processing pattern:", error);
        if (error instanceof InsufficientPatternTextError) {
            res.status(422).send(error.message);
            return;
        }
        // The LLM provider being overloaded (503) or rate-limited (429) is
        // temporary and not the user's fault, but it used to surface as the
        // same generic 500 as a real bug. These have already been retried
        // (promptingGemini.ts), so tell the user to try again later instead.
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 503 || status === 429) {
            res.status(503).send("The pattern reader is overloaded right now. Please try again in a few minutes.");
            return;
        }
        res.status(500).send("Error processing pattern");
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

