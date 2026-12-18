// Applies db/migrations/*.sql in name order, each once, recording them in
// schema_migrations. Uses the direct (unpooled) connection, as Neon advises
// for schema changes. Runs against whatever branch .env points at; for
// production, set DATABASE_URL_UNPOOLED to production's direct URL.
//   npm run db:migrate
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

try {
    process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch (err) {
    if (err.code !== "ENOENT") throw err;
}

const url = process.env.DATABASE_URL_UNPOOLED;
if (!url) throw new Error("Set DATABASE_URL_UNPOOLED (the direct connection string)");

const dir = new URL("../db/migrations/", import.meta.url);
const files = readdirSync(dir).filter(name => name.endsWith(".sql")).sort();

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map(row => row.name));
    for (const name of files) {
        if (done.has(name)) continue;
        await client.query("BEGIN");
        try {
            await client.query(readFileSync(new URL(name, dir), "utf8"));
            await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
            await client.query("COMMIT");
            console.log(`Applied ${name}`);
        } catch (err) {
            await client.query("ROLLBACK");
            throw err;
        }
    }
    console.log(`Migrations up to date on ${new URL(url).hostname.split(".")[0]}`);
} finally {
    await client.end();
}
