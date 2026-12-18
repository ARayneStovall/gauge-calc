import type { ParseInput, WorkingSection } from "../types.js";
import { type MatchContext, findSizeListSlots } from "../rules/matchRules.js";
import { resolveSizePosition, sizesToChooseFrom } from "../rules/resolveSize.js";
import { extractPatternText } from "./pdfText.js";
import { isPrintedInRange } from "./printedNumbers.js";
import { findPartHeadings } from "../rules/missedNumbers.js";
import { computeSectionRanges } from "./sectionRanges.js";
import { refuseCrochet } from "./patternCheck.js";

// Thrown when a PDF yields too little (or no) extracted text to plausibly
// contain real pattern instructions — most commonly a scanned/image-only PDF
// with no embedded text layer at all (pdfjs can only read text actually
// encoded in the PDF, not pixels in a scanned image). Without this check,
// the LLM was observed to confidently hallucinate a complete, plausible
// -looking gauge output even from zero input text — silently fabricating
// numbers is worse than failing with a clear reason, so this is checked
// before ever calling the LLM. server.ts catches this specifically to
// surface the message to the user instead of a generic error.
export class InsufficientPatternTextError extends Error {}

// Thrown when the size asked for isn't one of the pattern's. server.ts shows
// the message, which lists the sizes there are.
export class UnknownSizeError extends Error {
    constructor(sizes: string[]) {
        super(`This pattern's sizes are ${sizes.join(", ")}. Which one are you making?`);
    }
}

// The shortest genuine sample pattern seen so far (a one-size hat with full
// written directions, no charts) is well over 1500 characters; 200 is a
// conservative floor that only catches near-empty extractions, not
// legitimately short patterns.
export const MIN_PATTERN_TEXT_LENGTH = 200;
export const NO_TEXT_MESSAGE = "Couldn't find any readable text in this PDF — it may be a scanned image with no selectable text, which this tool can't currently read. Try a PDF with real (selectable) text.";

// Which LLM actually does the extraction — set LLM_PROVIDER=claude to use
// promptingClaude.ts instead of the Gemini default. Both share the same
// schema and system prompt (promptShared.ts), so this is a like-for-like
// comparison via test:patterns, not two different behaviors. Dynamically
// imported (rather than importing both statically) so only the selected
// provider's SDK client actually gets constructed.
export const LLM_PROVIDER = process.env.LLM_PROVIDER === "claude" ? "claude" : "gemini";
export async function prompting(context: string, preferredSizeLabel: string) {
    const mod = LLM_PROVIDER === "claude"
        ? await import("../llm/promptingClaude.js")
        : await import("../llm/promptingGemini.js");
    return mod.prompting(context, preferredSizeLabel);
}

// Which occurrences of a target number actually count (whole numbers only,
// the knitter's own slot in a size list, repeat sentences for shaping
// counts) lives in matchRules.ts. Matching a plain substring once stamped a
// section's row count of "1" over dozens of unrelated "11"s and "51"s.
export function buildMatchContext(patternText: string, preferredSize: string): MatchContext {
    const resolved = resolveSizePosition(patternText, preferredSize);
    return {
        patternText,
        slots: findSizeListSlots(patternText),
        resolved,
        partHeadings: resolved ? findPartHeadings(patternText, resolved) : [],
        partHeadingsFor: resolved ? { position: resolved.position, totalSizes: resolved.totalSizes } : undefined
    };
}

// The core pipeline: read the pattern's text + per-glyph positions (pdfjs),
// ask Claude to identify the gauge and per-section stitch/row counts, rescale
// each count to the knitter's gauge, and draw the new numbers back onto the
// original PDF at the old numbers' positions (pdf-lib).
//
// Two PDF libraries are involved because neither does both jobs: pdfjs-dist
// is used read-only for text extraction and layout (it exposes each text
// item's position and width as rendered), while pdf-lib is used to actually
// mutate and re-save the document. The original number's position comes from
// the PDF's own glyph widths (see stampLayout.ts); the replacement is drawn in
// Helvetica and fitted to that space.
// Validates a parse before anything is matched against it. A parse comes
// either fresh from the LLM or, via the `parsed` argument on extractAndStamp
// and extractStampDiagnostics, from parsePattern() — which lets the test
// runner stamp a PDF from the exact parse its diagnostics describe, instead
// of a second LLM call that may disagree with the first.
function checkParse(patternResults: unknown): ParseInput {
    if (!patternResults || typeof patternResults !== "object" || !("sections" in patternResults)) {
        throw new Error("Invalid parser output: missing sections");
    }
    const candidate = patternResults as { sections?: { sections?: unknown } };
    if (!candidate.sections || !Array.isArray(candidate.sections.sections)) {
        throw new Error("Invalid parser output: missing sections");
    }
    return patternResults as ParseInput;
}

// The row_count rule: a section's row_count is a row/round number printed in
// that section's own text that sets how long the section is ("work 24
// rounds", "until you have worked 78 rows"), and 0 when there isn't one
// (length given as a measurement, or only as a total you'd have to work out
// from repeats). Stamping can only replace a number it finds on the page, so
// a worked-out total never reached the PDF anyway. This zeroes any row_count
// the stamper couldn't use: not printed as a whole number in the section's
// range, printed only in another size's slot, or 1 or less (too common a
// token to search for; see the filter in stampPattern). The stamped PDF
// doesn't change; the parse just stops recording numbers that do nothing,
// so saved parses, the accuracy score and the answer keys all follow
// the rule. Safe to apply more than once.
export function keepOnlyPrintedRowCounts<T extends ParseInput>(parsed: T, patternText: string, preferredSize: string = "3"): T {
    const sections = parsed.sections.sections;
    const ranges = computeSectionRanges(patternText, sections);
    // Parts for some sizes end with their section, as they do when stamping.
    const sectionStarts = [...ranges.values()].map(range => range.start).filter(start => start >= 0);
    const context = { ...buildMatchContext(patternText, preferredSize), sectionStarts };
    return {
        ...parsed,
        sections: {
            ...parsed.sections,
            sections: sections.map((s: WorkingSection, i: number) => isPrintedInRange(Number(s.row_count), "rows", ranges.get(i), context) ? s : { ...s, row_count: 0 }),
        },
    };
}

export function prepareParse(parsed: unknown, patternText: string, preferredSize: string) {
    return keepOnlyPrintedRowCounts(checkParse(parsed), patternText, preferredSize);
}

export async function parsePattern(pdfBuffer: Buffer, preferredSize: string = "3") {
    const { patternText } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    }
    return prepareParse(await prompting(patternText, preferredSize), patternText, preferredSize);
}

// The pattern's sizes, for the website to offer, or null if it has no size list
// that can be read. Doesn't call the LLM. Refuses a PDF with no text or a
// crochet pattern, so the website can say so as soon as a file is chosen.
export async function readPatternSizes(pdfBuffer: Buffer): Promise<string[] | null> {
    const { patternText } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    refuseCrochet(patternText);
    return sizesToChooseFrom(patternText, "");
}

// Checks the size before the pattern is sent to the LLM, so a wrong one is
// quick to fix. Passes when the pattern has no size list to check against.
// Refuses a PDF with no text or a crochet pattern first, like readPatternSizes.
export async function checkPreferredSize(pdfBuffer: Buffer, preferredSize: string): Promise<void> {
    const { patternText } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    refuseCrochet(patternText);
    const sizes = sizesToChooseFrom(patternText, preferredSize);
    if (sizes) throw new UnknownSizeError(sizes);
}
