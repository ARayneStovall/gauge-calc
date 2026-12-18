// The run record against a real Postgres: the migrations create the table,
// recordRun's INSERT matches it, and old pattern text is cleared. Runs only
// when TEST_DATABASE_URL is set (CI starts a throwaway Postgres for it), and
// only against a database on this machine, since it drops the tables first.
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { PatternResults } from "../pipeline/results.js";

const url = process.env.TEST_DATABASE_URL;

const results: PatternResults = {
    changes: [{ section: "Body", page: 2, was: "88", now: "96", words: "Cast on\u0000 88 sts", at: 9 }],
    notes: [{ page: 3, text: "Cast on 96 sts" }],
    missedParts: ["Sleeves"],
    missed: [{ section: "Sleeves", page: 4, was: "12", words: "Dec every 12th rnd", at: 10, suggestion: 13 }]
};

describe("the runs table in Postgres", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
    let client: pg.Client;
    let runs: typeof import("./runs.js");

    const migrate = () => execFileSync("node", [fileURLToPath(new URL("../../scripts/migrate.mjs", import.meta.url))], {
        env: { ...process.env, DATABASE_URL_UNPOOLED: url },
        encoding: "utf8"
    });

    before(async () => {
        const host = new URL(url!).hostname;
        assert.ok(["localhost", "127.0.0.1", "::1"].includes(host), `TEST_DATABASE_URL must be a local database, not ${host}`);
        client = new pg.Client({ connectionString: url });
        await client.connect();
        await client.query("DROP TABLE IF EXISTS runs, schema_migrations");
        // runs.ts reads DATABASE_URL as it loads, and .env never overrides a set variable.
        process.env.DATABASE_URL = url;
        runs = await import("./runs.js");
    });

    after(async () => {
        await runs?.closeDb();
        await client?.end();
    });

    test("the migrations create the table, and running them again changes nothing", async () => {
        assert.match(migrate(), /Applied 001_runs\.sql/);
        assert.doesNotMatch(migrate(), /Applied/);
        const columns = await client.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'runs'");
        assert.equal(columns.rows[0].n, 18);
    });

    test("recordRun saves a finished run and a failed one, odd characters included", async () => {
        const pdf = Buffer.from("%PDF-1.7 test");
        const base = { durationMs: 1500, pdf, gaugeSts: 22, gaugeRows: 30, size: "M", stampDx: 0, llmProvider: "gemini" };
        runs.recordRun({ ...base, outcome: "done", results });
        runs.recordRun({ ...base, outcome: "failed", errorName: "TypeError", size: "" });
        await runs.finishWrites();

        const saved = await client.query("SELECT * FROM runs ORDER BY outcome");
        assert.equal(saved.rows.length, 2);
        const [done, failed] = saved.rows;
        assert.equal(done.outcome, "done");
        assert.equal(done.pdf_sha256, createHash("sha256").update(pdf).digest("hex"));
        assert.deepEqual([done.gauge_sts, done.gauge_rows, done.size, done.changed_count, done.missed_count, done.notes_count], [22, 30, "M", 1, 1, 1]);
        assert.equal(done.results.changes[0].words, "Cast on\uFFFD 88 sts");
        assert.deepEqual(done.numbers, runs.numbersOnly(results));
        assert.deepEqual([failed.outcome, failed.error_name, failed.size, failed.results, failed.numbers], ["failed", "TypeError", null, null, null]);
    });

    test("pattern text older than 90 days is cleared, newer text and all numbers stay", async () => {
        await client.query("DELETE FROM runs");
        const pdf = Buffer.from("x");
        for (const outcome of ["done", "refused"] as const) {
            runs.recordRun({ outcome, durationMs: 1, pdf, gaugeSts: 20, gaugeRows: 28, size: "S", stampDx: 0, llmProvider: "gemini", results });
        }
        await runs.finishWrites();
        await client.query("UPDATE runs SET created_at = now() - interval '91 days' WHERE outcome = 'done'");
        await client.query("UPDATE runs SET created_at = now() - interval '89 days' WHERE outcome = 'refused'");
        // Precondition: both rows still have their text before clearing.
        assert.equal((await client.query("SELECT count(results)::int AS n FROM runs")).rows[0].n, 2);

        runs.purgeOldText();
        await runs.finishWrites();
        const rows = (await client.query("SELECT outcome, results IS NOT NULL AS has_text, numbers IS NOT NULL AS has_numbers FROM runs ORDER BY outcome")).rows;
        assert.deepEqual(rows, [
            { outcome: "done", has_text: false, has_numbers: true },
            { outcome: "refused", has_text: true, has_numbers: true }
        ]);
    });
});
