import { defineConfig } from "@neon/config/v1";

// Regauge uses Neon only for Postgres: a record of each recalculation
// (src/db/runs.ts). No buckets: uploaded patterns are never stored.
export default defineConfig({});
