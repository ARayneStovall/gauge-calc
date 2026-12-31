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
    // Totals the stamped page no longer keeps (see pageCheck.ts).
    unbalanced: UnbalancedTotal[];
    pdfBytes: Uint8Array;
    stamps: StampDiagnostic[];
    notes: StampedNote[];
    // Numbers for the knitter's size still at the pattern's gauge, or null if
    // the pattern has no sizes to check by (see missedNumbers.ts).
    missed: MissedOnPage[] | null;
    // Likely count-like numbers outside size lists that weren't stamped. These
    // are suggestions to inspect manually, not confirmed missed counts.
    manualReview: MissedOnPage[];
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
// `suggestion` is a rough count, not given where the number follows from others
// (see canSuggest in missedNumbers.ts); it's shown on the page, never stamped.
// `fitRepeat` says the part has a stitch repeat the count may not fit, and
// `same` that the count doesn't usually change with gauge.
export interface MissedChange {
    section: string;
    page: number;
    was: string;
    words: string;
    at: number;
    suggestion: number | null;
    fitRepeat?: boolean;
    same?: boolean;
}

// A total that no longer adds up on the stamped page: `now` is what's printed
// there, and `parts` what the numbers it's made of add up to.
export interface UnbalancedTotal {
    page: number;
    words: string;
    at: number;
    was: string;
    now: string;
    parts: number;
}

// What the results page shows. `missedParts` are the sections with numbers
// still at the pattern's gauge, and `missed` the numbers themselves, in the
// pattern's order.
export interface PatternResults {
    changes: PatternChange[];
    notes: Array<{ page: number; text: string }>;
    missedParts: string[];
    missed: MissedChange[];
    // Not stored in run records; these broad scan results can include false
    // positives and are shown only so the knitter can check them.
    manualReview?: MissedChange[];
    // Not stored in run records.
    unbalanced?: UnbalancedTotal[];
}

export function describeResults({ changes, notes, missed, manualReview = [], unbalanced = [] }: Pick<StampedPattern, "changes" | "notes" | "missed" | "manualReview"> & Partial<Pick<StampedPattern, "unbalanced">>): PatternResults {
    const inOrder = [...(missed ?? [])].sort((a, b) => a.offset - b.offset);
    const toMissedChange = ({ sectionName, page, original, text, textIndex, suggestion, fitRepeat, same }: MissedOnPage) =>
        ({ section: sectionName, page, was: original, words: text, at: textIndex, suggestion, ...(fitRepeat && { fitRepeat }), ...(same && { same }) });
    return {
        changes,
        notes: notes.map(({ page, text }) => ({ page, text })),
        missedParts: [...new Set(inOrder.map(({ sectionName }) => sectionName || "Other parts"))],
        missed: inOrder.map(toMissedChange),
        manualReview: [...manualReview].sort((a, b) => a.offset - b.offset).map(toMissedChange),
        unbalanced
    };
}

export interface MissedOnPage extends MissedNumber {
    page: number;
    sectionName: string;
}
