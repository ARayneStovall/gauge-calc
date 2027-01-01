import type { z } from "zod";
import type { GaugeSchema } from "./llm/promptShared.js";

export interface Gauge {
    sts: number;
    rows: number;
}

export interface HeelTurn {
    heel_stitches: number;
    held_stitches: number;
    flap_row_stitches: number;
    flap_rows_before_repeat: number;
    flap_repeat_count: number;
    turn_first_knit: number;
    turn_center_stitches: number;
    stitches_remaining: number;
}

export interface PlacedCount {
    offset: number;
    from: number;
    to: number;
    canBeZero?: boolean;
}

export interface YokeNote {
    offset: number;
    text: string;
    needed?: boolean;
    noRetry?: boolean;
}

// What the LLM reads off a pattern (see GaugeSchema in promptShared.ts). A
// saved parse read back from disk isn't checked against the schema, which is
// why the pipeline still passes each count through Number().
export type Parse = z.infer<typeof GaugeSchema>;
export type ParsedSection = Parse["sections"]["sections"][number];
export type ShapingPhase = ParsedSection["shaping_phases"][number];

type Optional<T> = { [K in keyof T]?: T[K] | undefined };

// A parse as accepted by the pipeline (fresh from the LLM, read from disk, or
// a minimal fixture in tests).
export interface ParseInput {
    stitches_per_4in: number;
    rows_per_4in: number;
    stitch_count?: number | undefined;
    sections: {
        sections: WorkingSection[];
    };
}

// A stretch of the pattern's text, [start, end).
export interface Range {
    start: number;
    end: number;
}

// Each section's stretch of text, by its index in the parse. A start of -1 is
// a section that wasn't found.
export type SectionRanges = Map<number, Range>;

// Where alignShapingEnds() found a shaping phase's wording on the page.
export interface ShapingOffsets {
    plain?: number | undefined;
    repeat?: number | undefined;
    more?: number | undefined;
}

export type WorkingShapingPhase = Optional<ShapingPhase>;

// A section as the pipeline works on it: the parse's fields (optional so saved
// parses and test fixtures can omit unused ones), and what the steps in
// alignSections() settle along the way.
export interface WorkingSection extends Optional<Omit<ParsedSection, "shaping_phases" | "heel_turns">> {
    shaping_phases?: WorkingShapingPhase[] | undefined;
    heel_turns?: HeelTurn[] | undefined;
    // Its new count, once a step has worked it out together with others.
    new_stitch_count?: number | undefined;
    // The new count its shaping starts from.
    new_start_count?: number | undefined;
    // The counts its shaping reaches between phases, and what each phase adds
    // to its start. `joined`: that start follows from the section's own.
    counts_between?: Array<{ was: number; now: number; from: number; added: number; joined: boolean }> | undefined;
    // Its start was worked out with a count before it (the section before, or
    // a list of parts), so it's stamped too. A start rescaled on its own may
    // be made of parts that don't add up to it, like a gusset's picked-up
    // stitches.
    start_agrees?: boolean | undefined;
    // The count after the first shaping round, when the page prints it.
    first_event_count?: { from: number; to: number } | undefined;
    // See endShapedSections().
    given_count?: number | undefined;
    // Per shaping phase: how the page gives the spacing, and where.
    shaping_wording?: Array<"every" | "plain" | null> | undefined;
    shaping_offsets?: ShapingOffsets[] | undefined;
}

// The few fields partCounts.ts and underarm.ts read, all optional so their
// tests can give only what they need.
export interface SectionCounts {
    name?: string | undefined;
    stitch_count?: number | undefined;
    new_stitch_count?: number | undefined;
    new_start_count?: number | undefined;
    // The counts its shaping reaches between phases, and what each phase adds
    // to its start. `joined`: that start follows from the section's own.
    counts_between?: Array<{ was: number; now: number; from: number; added: number; joined: boolean }> | undefined;
    start_agrees?: boolean | undefined;
    repeat_multiple?: number | undefined;
    row_count?: number | undefined;
    row_repeat_multiple?: number | undefined;
    shaping_phases?: Array<{ start_stitch_count?: number | undefined; stitches_per_event?: number | undefined; event_count?: number | undefined }> | undefined;
}

// A number to look for on the page, and what it becomes. Either
// precomputedRescaled is given, or rescaleCount() works it out from the two
// gauges. One with an offset is only stamped there; the rest are searched for
// in their section's range.
export interface Target {
    ptrnCnt: number;
    knitterCnt: number;
    numStsPtrn: number;
    repeatMultiple: number;
    sectionName: string;
    sectionIndex: number;
    type: string;
    precomputedRescaled?: number | undefined;
    canBeZero?: boolean | undefined;
    offset?: number | undefined;
    // Wins over every other target at its place (see repeatSteps.ts).
    first?: boolean | undefined;
}

// A target placed at an exact offset on the page with a precomputed count.
export interface PlacedTarget extends Target {
    offset: number;
    precomputedRescaled: number;
}
