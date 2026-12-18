-- One row per recalculation (POST /api/rescale). The PDF itself is never stored.
CREATE TABLE runs (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at    timestamptz NOT NULL DEFAULT now(),
    -- done, refused (crochet or no text), bad_gauge, unknown_size, overloaded or failed.
    outcome       text NOT NULL,
    -- What the knitter was told, for every outcome but done and failed.
    message       text,
    -- For failed: the error's name only, since a message could quote the pattern.
    error_name    text,
    duration_ms   integer NOT NULL,
    -- Groups runs of the same PDF without keeping it.
    pdf_sha256    text NOT NULL,
    pdf_bytes     integer NOT NULL,
    gauge_sts     real,
    gauge_rows    real,
    size          text,
    stamp_dx      real,
    llm_provider  text NOT NULL,
    changed_count integer,
    missed_count  integer,
    notes_count   integer,
    -- The results without the pattern's own words: kept.
    numbers       jsonb,
    -- Exactly what the results page got, pattern sentences included.
    -- Set to null 90 days after the run (purgeOldText in src/db/runs.ts).
    results       jsonb
);

CREATE INDEX runs_created_at ON runs (created_at);
CREATE INDEX runs_pdf_sha256 ON runs (pdf_sha256);
