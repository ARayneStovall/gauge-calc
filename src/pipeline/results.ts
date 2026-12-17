import type { MissedNumber } from "../rules/missedNumbers.js";

// One row per number drawn on the PDF.
export interface StampDiagnostic {
    page: number;
    text: string;
    originalNumber: string;
    rescaledNumber: number;
    sectionName: string;
    type: string;
    // Where the new number is drawn, and at what size.
    x: number;
    y: number;
    fontSize: number;
    // Where the text it's in starts in the pattern's text, and the number itself.
    offset: number;
    numberOffset: number;
}

export interface StampedNote {
    page: number;
    text: string;
    // The number in the pattern's text that the note is about.
    offset: number;
}

export interface StampedPattern {
    pdfBytes: Uint8Array;
    stamps: StampDiagnostic[];
    notes: StampedNote[];
    // Numbers for the knitter's size still at the pattern's gauge, or null if
    // the pattern has no sizes to check by (see missedNumbers.ts).
    missed: MissedOnPage[] | null;
    // Every number redrawn, in the pattern's order, for the results page.
    changes: PatternChange[];
}

// One number as the page lists it: "Cast on 14 sts" became 18. `words` are the
// pattern's own, with size lists cut down to the knitter's size, and `at` is
// where `was` starts in them.
export interface PatternChange {
    section: string;
    page: number;
    was: string;
    now: string;
    words: string;
    at: number;
}

// A number left at the pattern's gauge, for the knitter to work out.
// `suggestion` is a rough count, given only where scaling it on its own is safe
// (see canSuggest in missedNumbers.ts); it's shown on the page, never stamped.
export interface MissedChange {
    section: string;
    page: number;
    was: string;
    words: string;
    at: number;
    suggestion: number | null;
}

// What the results page shows. `missedParts` are the sections with numbers
// still at the pattern's gauge, and `missed` the numbers themselves, in the
// pattern's order.
export interface PatternResults {
    changes: PatternChange[];
    notes: Array<{ page: number; text: string }>;
    missedParts: string[];
    missed: MissedChange[];
}

export function describeResults({ changes, notes, missed }: Pick<StampedPattern, "changes" | "notes" | "missed">): PatternResults {
    const inOrder = [...(missed ?? [])].sort((a, b) => a.offset - b.offset);
    return {
        changes,
        notes: notes.map(({ page, text }) => ({ page, text })),
        missedParts: [...new Set(inOrder.map(({ sectionName }) => sectionName || "Other parts"))],
        missed: inOrder.map(({ sectionName, page, original, text, textIndex, suggestion }) =>
            ({ section: sectionName, page, was: original, words: text, at: textIndex, suggestion }))
    };
}

export interface MissedOnPage extends MissedNumber {
    page: number;
    sectionName: string;
}
