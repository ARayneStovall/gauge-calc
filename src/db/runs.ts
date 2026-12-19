// A record of each recalculation, kept in Postgres (Neon) to find and fix
// mistakes on real patterns. The PDF is never stored: only its fingerprint,
// the knitter's gauge and size, and what the results page showed. The
// pattern's own sentences in those results are cleared after 90 days; the
// numbers stay. Without DATABASE_URL (local runs, tests) nothing is recorded.
// Table: db/migrations/001_runs.sql.
// Local runs read DATABASE_URL from .env (pointed at a Neon dev branch);
// Render sets it directly.
import "../llm/loadEnv.js";
import { createHash } from "node:crypto";
import pg from "pg";
import type { PatternResults } from "../pipeline/results.js";

export type RunOutcome = "done" | "refused" | "bad_gauge" | "unknown_size" | "overloaded" | "failed";

export interface RunInput {
    outcome: RunOutcome;
    message?: string | undefined;
    errorName?: string | undefined;
    durationMs: number;
    pdf: Buffer;
    gaugeSts: number;
    gaugeRows: number;
    size: string;
    stampDx: number;
    llmProvider: string;
    results?: PatternResults | undefined;
}

// The results page's lists without the pattern's sentences (`words`, `at`, and
// note text), so they can be kept after the sentences are cleared. Part names
// (`section`, `missedParts`) stay: they're short labels, mostly the parser's
// own, and say where a number was. Broad manual-review suggestions are not
// recorded.
export function numbersOnly(results: PatternResults) {
    return {
        changes: results.changes.map(({ section, page, was, now }) => ({ section, page, was, now })),
        missed: results.missed.map(({ section, page, was, suggestion }) => ({ section, page, was, suggestion })),
        missedParts: results.missedParts,
        notePages: results.notes.map(({ page }) => page)
    };
}

// Postgres refuses a NUL character in text and jsonb, and a lone surrogate
// (half of an emoji) in jsonb, so a PDF whose text has either would lose its
// row. Both become U+FFFD, which pdfjs already uses for unreadable glyphs.
export function storable(text: string): string {
    return text.toWellFormed().replaceAll("\0", "\uFFFD");
}

function storableJson(value: unknown): string {
    return JSON.stringify(value, (_key, item) => (typeof item === "string" ? storable(item) : item));
}

// The row for one run, in the column order of INSERT_RUN.
export function runRow(run: RunInput): unknown[] {
    const finite = (n: number) => (Number.isFinite(n) ? n : null);
    const text = (value: string | undefined) => (value ? storable(value) : null);
    const results = run.results;
    return [
        run.outcome,
        text(run.message),
        text(run.errorName),
        Math.round(run.durationMs),
        createHash("sha256").update(run.pdf).digest("hex"),
        run.pdf.length,
        finite(run.gaugeSts),
        finite(run.gaugeRows),
        text(run.size),
        finite(run.stampDx),
        run.llmProvider,
        results ? results.changes.length : null,
        results ? results.missed.length : null,
        results ? results.notes.length : null,
        results ? storableJson(numbersOnly(results)) : null,
        results ? storableJson({
            changes: results.changes,
            notes: results.notes,
            missedParts: results.missedParts,
            missed: results.missed
        }) : null
    ];
}

const INSERT_RUN = `INSERT INTO runs (outcome, message, error_name, duration_ms, pdf_sha256, pdf_bytes,
    gauge_sts, gauge_rows, size, stamp_dx, llm_provider, changed_count, missed_count, notes_count, numbers, results)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`;

const PURGE_OLD_TEXT = `UPDATE runs SET results = NULL
    WHERE results IS NOT NULL AND created_at < now() - interval '90 days'`;

// Pooled connection string: one long-running server, short queries.
const databaseUrl = process.env.DATABASE_URL;
const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl, max: 3 }) : null;
// A dropped idle connection (Neon suspends after 5 idle minutes) shouldn't crash the server.
pool?.on("error", error => console.error("Database connection error:", error.message));

// Writes still under way, so shutdown can wait for them.
const pending = new Set<Promise<void>>();

// Records one run without holding up the knitter: call it after the response
// is sent. A failed write is logged (without the row) and otherwise ignored.
export function recordRun(run: RunInput): void {
    if (!pool) return;
    const write = (async () => {
        try {
            await pool.query(INSERT_RUN, runRow(run));
            await pool.query(PURGE_OLD_TEXT);
        } catch (error) {
            console.error("Couldn't record the run:", (error as Error).message);
        }
    })();
    pending.add(write);
    void write.finally(() => pending.delete(write));
}

// Clears sentences older than 90 days. Also run at startup (Render's free plan
// restarts the server after it sleeps) and once a day (startPurgeSchedule).
export function purgeOldText(): void {
    if (!pool) return;
    const purge = pool.query(PURGE_OLD_TEXT).then(
        () => undefined,
        (error: Error) => console.error("Couldn't clear old pattern text:", error.message)
    );
    pending.add(purge);
    void purge.finally(() => pending.delete(purge));
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Clears old sentences now and every day after, for a server that stays up
// with no recalculations. The timer doesn't keep the process alive.
export function startPurgeSchedule(): NodeJS.Timeout {
    purgeOldText();
    return setInterval(purgeOldText, DAY_MS).unref();
}

// Waits for the writes and clearing under way (not ones started after).
export async function finishWrites(): Promise<void> {
    await Promise.allSettled([...pending]);
}

// Waits for writes under way, then closes the pool.
export async function closeDb(): Promise<void> {
    await finishWrites();
    await pool?.end();
}
