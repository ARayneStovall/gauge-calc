import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createRequire } from "node:module";
import path from "path";
import { rescaleCount, rescaleShaping } from "./rescale.js";
import { findAcceptableNumberIndex, findSizeListSlots, isAcceptableMatch, type MatchContext } from "./matchRules.js";
import { resolveSizePosition } from "./resolveSize.js";
const DEBUG = process.env.DEBUG === "1";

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

// The shortest genuine sample pattern seen so far (a one-size hat with full
// written directions, no charts) is well over 1500 characters; 200 is a
// conservative floor that only catches near-empty extractions, not
// legitimately short patterns.
const MIN_PATTERN_TEXT_LENGTH = 200;

// Which LLM actually does the extraction — set LLM_PROVIDER=claude to use
// promptingClaude.ts instead of the Gemini default. Both share the same
// schema and system prompt (promptShared.ts), so this is a like-for-like
// comparison via test:patterns, not two different behaviors. Dynamically
// imported (rather than importing both statically) so only the selected
// provider's SDK client actually gets constructed.
const LLM_PROVIDER = process.env.LLM_PROVIDER === "claude" ? "claude" : "gemini";
async function prompting(context: string, preferredSizeLabel: string) {
    const mod = LLM_PROVIDER === "claude"
        ? await import("./promptingClaude.js")
        : await import("./promptingGemini.js");
    return mod.prompting(context, preferredSizeLabel);
}

// Which occurrences of a target number actually count (whole numbers only,
// the knitter's own slot in a size list, repeat sentences for shaping
// counts) lives in matchRules.ts. Matching a plain substring once stamped a
// section's row count of "1" over dozens of unrelated "11"s and "51"s.
function buildMatchContext(patternText: string, preferredSize: string): MatchContext {
    return {
        patternText,
        slots: findSizeListSlots(patternText),
        resolved: resolveSizePosition(patternText, preferredSize)
    };
}

// Headings almost every pattern places after all real garment-construction
// sections: an abbreviation key, finishing/grafting steps, a techniques or
// notions list. These are real headings, but the model correctly never turns
// them into GaugeSchema sections (there's no stitch/row count to extract
// from them) — so nothing ever bounds a section's matching range against
// them. Most obviously, the very last modeled section has no next heading to
// bound it at all, and its range silently extends to the end of the
// document. But it's not just the last section: a multi-column page layout
// can make pdfjs's extracted text order not match the pattern's logical
// construction order at all — e.g. one real sample pattern's "finishing:"
// and "abbreviations:" back matter, positioned in a side column, extracts as
// sitting textually *between* two sections that are knit back-to-back, so
// even a section with a normal "next section" boundary can still have this
// back matter land inside its range. That's a real problem either way: back
// matter is dense with small numbers for entirely unrelated reasons (e.g.
// "k2tog"/"p2tog" abbreviation definitions, "Round 2:"-style step labels),
// and a section whose own shaping_interval/shaping_event_count happens to be
// one of those same small numbers — extremely common, since these are
// rarely more than single digits — will match and get stamped throughout the
// back matter as if it were that section's own value.
// Many patterns write these headings with no colon at all ("GLOSSARY K tbl:
// ...", "Finishing Cut a long tail"), and the flattened text has no line
// breaks, so "alone on its own line" can't identify a heading either. Case is
// the remaining signal, which is what keeps these from misfiring on an
// ordinary sentence that uses one of these words in passing (e.g. "when
// finishing this round..."):
// - any case, followed by a colon
// - ALL CAPS, with or without a colon
// - Title Case: "Abbreviations"/"Glossary" are never sentence-opening verbs,
//   so they match as-is; the rest also need a capitalized next word, which
//   separates the heading "Finishing Cut a long tail" from the sentence
//   "Finishing the collar..."
const BACK_MATTER_HEADING_REGEXES = [
    /\b(?:abbreviations?|glossary|finishing|grafting|notions|techniques(?:\s+used)?|resources)\s*:/gi,
    /\b(?:ABBREVIATIONS?|GLOSSARY|FINISHING|GRAFTING|NOTIONS|TECHNIQUES|RESOURCES)\b/g,
    /\b(?:Abbreviations?|Glossary)\b/g,
    /\b(?:Finishing|Grafting|Notions|Techniques|Resources)(?=\s+[A-Z])/g,
];

// A heading word that's really a cross-reference: "see Glossary for details",
// "(Abbreviations on p. 4)", "refer to the Finishing Instructions". Case can't
// rule these out, since the word is capitalized exactly as a heading would be,
// but a real heading follows the end of the previous block of text rather than
// a word that needs an object. Every heading match across samplePatterns/ is
// preceded by something else, so this only rejects actual mentions. "and" is
// deliberately not listed: "STITCHES AND TECHNIQUES" is a real heading.
const PASSING_MENTION_PREFIX_REGEX = /(?:\(\s*|\b(?:see|to|the|our|this|in|on|at|from|per|under|check|using|with)\s+)$/i;

function isPassingMention(patternText: string, index: number): boolean {
    return PASSING_MENTION_PREFIX_REGEX.test(patternText.slice(Math.max(0, index - 20), index));
}

function findBackMatterBoundary(patternText: string, searchFrom: number): number | null {
    let earliest: number | null = null;
    for (const regex of BACK_MATTER_HEADING_REGEXES) {
        regex.lastIndex = searchFrom;
        let match = regex.exec(patternText);
        while (match && isPassingMention(patternText, match.index)) match = regex.exec(patternText);
        if (match && (earliest === null || match.index < earliest)) earliest = match.index;
    }
    return earliest;
}

// Locate each section's own grounding sentence (source_quote) in the
// flattened text and derive a [start, end) character range for it (a
// section runs until the next section's own anchor starts, or end of
// document for the last one). Anchored on source_quote rather than the
// bare heading name: many patterns reuse an identical heading across
// symmetric pieces (e.g. "RIBBING" or "BODY" under both a back panel and
// a front panel, each with different counts) — anchoring on name alone
// made every section sharing that name collapse onto whichever
// occurrence of the name came first in the text, since a plain
// patternText.indexOf(name) can't tell those repeats apart. Falls back
// to name if a quote is missing or doesn't literally appear (e.g. the
// model paraphrased it slightly).
//
// Search runs with a monotonically-advancing cursor rather than an
// independent indexOf per section: sections are produced in the same
// left-to-right order they occur in the pattern, so searching each one
// forward from where the previous section's match ended correctly picks
// out successive occurrences. This matters even beyond repeated
// headings — some patterns have two panels (e.g. a left and right front
// panel on a cardigan) that are truly identical in wording and numbers,
// so even a distinct-but-repeated source_quote would otherwise collide
// on the same first match for both. If a section's anchor can't be
// found ahead of the cursor at all (out-of-order model output), fall
// back to searching the whole text so one bad match doesn't cascade.
// Ranges are tracked by each section's original array index (not by
// name) so a later section with the same name as an earlier one still
// gets matched to its own distinct range.
//
// The model sometimes gives two sections the same source_quote (e.g.
// RIBBING and LEG both quoting "Cast on 56 (64, 72) stitches."), which sends
// the second back to the first's position via the whole-text fallback. Two
// sections sharing a start leaves the earlier one an empty range that never
// gets stamped, so the later one anchors on its own heading instead, as long
// as that heading comes before the next section's quote (a mention further
// along would swallow the sections in between). If there's no such heading,
// the empty range stands: letting both sections share the text would stamp
// each one's small numbers over the other's, and a wrong number on the page
// is worse than an unchanged one.
// Ligatures some PDF fonts can't decode: pdfjs gives U+FFFD for the whole
// glyph ("Slip-s�tch" for "Slip-stitch"), or splits it with a space
// ("o ff", "fi rst"). Longest first, so "ffi" wins over "ff".
const LIGATURES = ["ffi", "ffl", "ff", "fi", "fl", "ft", "ti", "tt"];

// Matches a section's heading in the pattern text even when the PDF mangled
// it: any run of whitespace matches any other, a ligature matches its
// letters (optionally split by a space) or U+FFFD, and case is ignored.
// Returns null for a name with nothing to search for.
function headingPattern(name: string): RegExp | null {
    const trimmed = String(name ?? "").trim();
    if (!trimmed) return null;
    let source = "";
    for (let i = 0; i < trimmed.length; ) {
        if (/\s/.test(trimmed[i]!)) {
            source += "\\s+";
            while (i < trimmed.length && /\s/.test(trimmed[i]!)) i++;
            continue;
        }
        const lig = LIGATURES.find(l => trimmed.slice(i, i + l.length).toLowerCase() === l);
        if (lig) {
            // PDFs insert the stray space on either side of the ligature
            // ("Bind o ff", "fi rst", "Cu ff s").
            source += `\\s?(?:${[...lig].join("\\s?")}|\\uFFFD)\\s?`;
            i += lig.length;
            continue;
        }
        source += trimmed[i]!.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
        i++;
    }
    return new RegExp(source, "gi");
}

// Where a section's heading starts, searching only within [from, to): the
// last match, since the heading sits closest above the section's own text.
function findHeadingBefore(patternText: string, name: string, from: number, to: number): { start: number; end: number } | null {
    const pattern = headingPattern(name);
    if (!pattern || to <= from) return null;
    let found: { start: number; end: number } | null = null;
    pattern.lastIndex = from;
    for (let m = pattern.exec(patternText); m && m.index + m[0].length <= to; m = pattern.exec(patternText)) {
        found = { start: m.index, end: m.index + m[0].length };
        pattern.lastIndex = m.index + 1;
    }
    return found;
}

// Each section's text range runs from its heading to the next section's
// heading. The heading is found by name, searching back from the section's
// source_quote: the quote is usually the checkpoint at the END of the
// section ("You should still have 48 sts"), so starting the range at the
// quote, as this used to, ran each section from its own last sentence into
// the next section's instructions (52 of 148 answer-key sections), which
// stamped numbers in the wrong section and missed numbers printed before
// the checkpoint. When no heading is found before the quote, the quote is
// the start, as before; with no usable quote, the first heading match after
// the previous section is.
export function computeSectionRanges(patternText: string, sections: any[]): Map<number, { start: number; end: number }> {
    let searchCursor = 0;
    const claimedStarts = new Set<number>();
    const sectionBoundaries = sections.map((section: any, index: number) => {
        const anchor = section.source_quote && patternText.includes(section.source_quote) ? section.source_quote : section.name;
        let start = patternText.indexOf(anchor, searchCursor);
        if (start === -1) start = patternText.indexOf(anchor);
        let anchorLength = anchor.length;
        // How far the next section's search starts. When the heading moves
        // the start back, this still goes past the quote, so a later section
        // can't anchor on text this one already covers.
        let cursorAfter = start === -1 ? -1 : start + anchor.length;
        if (anchor === section.source_quote && start >= searchCursor) {
            const heading = findHeadingBefore(patternText, section.name, searchCursor, start);
            if (heading) {
                start = heading.start;
                anchorLength = heading.end - heading.start;
            }
        } else if (anchor === section.name) {
            const pattern = headingPattern(section.name);
            if (pattern) {
                pattern.lastIndex = searchCursor;
                const m = pattern.exec(patternText);
                if (m) {
                    start = m.index;
                    anchorLength = m[0].length;
                    cursorAfter = start + anchorLength;
                }
            }
        }
        if (claimedStarts.has(start)) {
            const headingStart = patternText.indexOf(section.name, searchCursor);
            const nextQuote = sections[index + 1]?.source_quote;
            const nextQuoteStart = nextQuote ? patternText.indexOf(nextQuote, searchCursor) : -1;
            if (headingStart !== -1 && (nextQuoteStart === -1 || headingStart < nextQuoteStart)) {
                start = headingStart;
                anchorLength = section.name.length;
                cursorAfter = start + anchorLength;
            }
        }
        if (start !== -1) {
            claimedStarts.add(start);
            searchCursor = Math.max(searchCursor, cursorAfter);
        }
        return { index, start, anchorEnd: start === -1 ? -1 : start + anchorLength };
    });
    const sortedBoundaries = [...sectionBoundaries].sort((a, b) => a.start - b.start);
    const rangeByIndex = new Map<number, { start: number; end: number }>();
    sortedBoundaries.forEach((section, i) => {
        const nextSection = sortedBoundaries[i + 1];
        let end = nextSection !== undefined ? nextSection.start : patternText.length;
        if (section.start !== -1) {
            // Searches from the end of the anchor, not its start: a section
            // can anchor on text that opens with a back-matter word (e.g.
            // "Finishing We will now join the shoulders..."), and matching
            // that would end the section where it begins, leaving it an
            // empty range that never gets stamped.
            const backMatterStart = findBackMatterBoundary(patternText, section.anchorEnd);
            // Only ever shortens the range: back matter further along than
            // the next section must not stretch this one over that section.
            if (backMatterStart !== null) end = Math.min(end, backMatterStart);
        }
        rangeByIndex.set(section.index, { start: section.start, end });
    });
    return rangeByIndex;
}

// Builds the shaping-cadence stamp targets (event count + row/round interval
// per phase) for a section, one pair per entry in section.shaping_phases.
// Unlike the plain stitches/rows targets, these need a *precomputed*
// replacement value — rescaleShaping() depends on the phase's own
// already-rescaled start/end stitch counts and row span, not a simple
// ptrnCnt/knitterCnt ratio — so callers must use `precomputedRescaled`
// instead of calling rescaleCount() for these target types. Shared by
// extractAndStamp and extractStampDiagnostics so the shaping math itself
// isn't duplicated, even though the rest of each function's stamping loop is
// (see the comments on sectionBoundaries there).
//
// A phase's own end stitch count isn't a field the model reports — it's
// implicitly wherever the next phase starts, or the section's own final
// stitch_count for the last phase — so phases are chained: phase i's end is
// phase i+1's (rescaled) start. Likewise a phase's own row span isn't
// reported directly (only the section's total row_count is); it's
// approximated as that phase's own event_count * interval_rows (both already
// read straight off the text for that phase) and rescaled with the row gauge
// ratio. repeatMultiple is 1 for this derived row span — row_repeat_multiple
// is documented as unrelated to shaping cadence, so it shouldn't apply here
// either, same as it doesn't for the single-phase case this generalizes.
//
// Two guards keep a bad parse from corrupting the page. Both leave the
// pattern's own numbers untouched rather than stamping a guess, so a skipped
// phase just isn't rescaled:
// - A phase whose event_count * stitches_per_event doesn't match its own
//   start-to-end stitch change (within one event's worth, for off-by-one
//   phrasings like "then work one more row") is skipped entirely. The model
//   sometimes reports a cadence from one part of the text and endpoints from
//   another (e.g. 12 events of 4 sts against a 20-st change), and fitting
//   those together produced intervals like "every 4th row" for shaping
//   actually worked every 2nd.
// - A rescaled value of 0 is never stamped over a nonzero original.
//   rescaleShaping() returns 0 to mean "no shaping", which is right for the
//   math but wrong as page text: these numbers are matched loosely, and
//   stamping 0 turned "k2tog" into "k0tog" and "Rnd 2" into "Rnd 0".
export function buildShapingTargets(section: any, index: number, stsCnt: number, knitterGaugeSts: number, rowCnt: number, knitterGaugeRow: number): Array<any> {
    const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
    if (phases.length === 0) return [];

    const repeatMultiple = Number(section.repeat_multiple ?? 1) || 1;
    const sectionName = section.name ?? "";
    const finalEndStitches = rescaleCount(stsCnt, knitterGaugeSts, Number(section.stitch_count ?? 0), repeatMultiple, sectionName, "stitches");

    const targets: Array<any> = [];
    phases.forEach((phase: any, phaseIndex: number) => {
        const stitchesPerEvent = Number(phase.stitches_per_event ?? 0);
        if (!stitchesPerEvent) return;

        const nextPhaseForCheck = phases[phaseIndex + 1];
        const rawEndStitches = Number(nextPhaseForCheck ? nextPhaseForCheck.start_stitch_count ?? 0 : section.stitch_count ?? 0);
        const statedChange = Number(phase.event_count ?? 0) * Math.abs(stitchesPerEvent);
        const actualChange = Math.abs(Number(phase.start_stitch_count ?? 0) - rawEndStitches);
        if (Math.abs(statedChange - actualChange) > Math.abs(stitchesPerEvent)) return;

        const newStartStitches = rescaleCount(stsCnt, knitterGaugeSts, Number(phase.start_stitch_count ?? 0), repeatMultiple, sectionName, "shaping-start");
        const nextPhase = phases[phaseIndex + 1];
        const newEndStitches = nextPhase
            ? rescaleCount(stsCnt, knitterGaugeSts, Number(nextPhase.start_stitch_count ?? 0), repeatMultiple, sectionName, "shaping-start")
            : finalEndStitches;

        const rawPhaseRows = Number(phase.event_count ?? 0) * Number(phase.interval_rows ?? 0);
        const newPhaseRows = rescaleCount(rowCnt, knitterGaugeRow, rawPhaseRows, 1, sectionName, "shaping-phase-rows");

        const { eventCount, intervalRows } = rescaleShaping(newStartStitches, newEndStitches, stitchesPerEvent, newPhaseRows);

        targets.push(
            {
                ptrnCnt: 0,
                knitterCnt: 0,
                numStsPtrn: Number(phase.event_count ?? 0),
                repeatMultiple: 1,
                sectionName,
                sectionIndex: index,
                type: "shaping_event_count",
                precomputedRescaled: eventCount
            },
            {
                ptrnCnt: 0,
                knitterCnt: 0,
                numStsPtrn: Number(phase.interval_rows ?? 0),
                repeatMultiple: 1,
                sectionName,
                sectionIndex: index,
                type: "shaping_interval",
                precomputedRescaled: intervalRows
            }
        );
    });
    return targets.filter((target) => !(target.precomputedRescaled === 0 && target.numStsPtrn !== 0));
}

// Used to derive a page-wide scale/offset from many per-glyph measurements.
// Median (rather than mean) so a handful of noisy/mismeasured items on a
// page don't skew the value used to position every stamp on that page.
function median(values: number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid]!;
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// Flattens every page's text into one string (patternText) for the LLM to
// read, while recording each text item's character offset into that
// flattened string (pageTextInfoArrays). The offsets are what let a later
// matching pass scope a number match to the correct section, even though
// sections and text items are tracked completely separately. Shared by
// extractAndStamp, extractStampDiagnostics, and the fine-tuning dataset
// builder (scripts/build_finetune_dataset.mjs) — all three need the same
// text, but only the first two go on to touch pdf-lib/stamping.
export async function extractPatternText(pdfBuffer: Buffer): Promise<{ patternText: string; pageTextInfoArrays: Array<Array<{ text: string; offset: number }>>; pdf: any }> {
    const require = createRequire(import.meta.url);
    const pdfjsDistPath = require.resolve("pdfjs-dist");
    const fontDataPath = path.join(path.resolve(pdfjsDistPath, "../../standard_fonts"), "/");
    const cmapPath = path.join(path.resolve(pdfjsDistPath, "../../cmaps"), "/");

    const uint8Array = new Uint8Array(pdfBuffer);
    const pdf = await getDocument({ data: uint8Array, standardFontDataUrl: fontDataPath, cMapUrl: cmapPath }).promise;

    let patternText = "";
    const pageTextInfoArrays: Array<Array<{ text: string; offset: number }>> = [];

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const viewportHeight = page.getViewport({ scale: 1 }).height;
        const marginBand = viewportHeight * 0.08;

        let pageText = "";
        const pageItemInfos: Array<{ text: string; offset: number }> = [];
        const pageStartOffset = patternText.length;
        let prevEnd: number | null = null;
        let prevY: number | null = null;

        textContent.items.forEach((item: any) => {
            // pageItemInfos is later indexed positionally by idx against a
            // *second*, independently-fetched textContent.items array (the
            // stamping passes in extractAndStamp/extractStampDiagnostics
            // re-fetch each page's text content rather than reusing this
            // one). pdfjs returns items in the same deterministic order both
            // times, so that positional lookup only stays valid if every
            // item here — including ones we don't want matched — gets a
            // pageItemInfos entry of its own. Skipping the push (as this
            // used to do) shifted every later item's info one slot out of
            // alignment for the rest of the page, silently associating text
            // items with the wrong character offset. A sentinel offset of -1
            // keeps such items permanently outside any real matching range
            // (ranges always start at 0 or above) without disturbing the
            // alignment of everything after them.
            if (!("str" in item)) {
                pageItemInfos.push({ text: "", offset: -1 });
                return;
            }
            const str = item.str;

            // Skip an isolated page-number stamp: a text item that is
            // exactly the page's own 1-indexed number, sitting in the
            // page's top or bottom margin. pdfjs otherwise interleaves these
            // directly into the flattened body text wherever the page break
            // falls — often mid-sentence — where a stray digit can throw off
            // counting-sensitive extraction (e.g. matching a bracketed size
            // list). Requiring both the exact page-number match and the
            // margin-band position (confirmed against every sample PDF)
            // keeps this from ever touching a real stitch/row count.
            const y = item.transform?.[5];
            const isPageNumberStamp = /^\d+$/.test(str.trim()) && Number(str.trim()) === i && typeof y === "number" && (y < marginBand || y > viewportHeight - marginBand);
            if (isPageNumberStamp) {
                pageItemInfos.push({ text: str, offset: -1 });
                return;
            }

            // Adjacent items on the same line separated by (near) zero
            // horizontal gap are typically one word pdfjs split mid-glyph —
            // most often a ligature like "ff"/"fi" rendered as its own glyph
            // run, e.g. "Cuffs" arriving as three items "Cu"/"ff"/"s".
            // Unconditionally inserting a space between every item (as this
            // used to do) mangled words like that into "Cu ff s" in the
            // LLM's own input text. Only insert a space when the gap is
            // wide enough to be a real visual space, scaled to this item's
            // own font size so it holds across differently-sized text.
            const x = item.transform?.[4];
            const fontSize = Math.abs(item.transform?.[3]) || 10;
            const gap = (typeof x === "number" && typeof prevEnd === "number" && prevY === y) ? x - prevEnd : Infinity;
            if (pageText.length > 0 && gap > fontSize * 0.15) pageText += " ";

            const offset = pageStartOffset + pageText.length;
            pageText += str;
            pageItemInfos.push({ text: str, offset });

            if (typeof x === "number" && typeof item.width === "number") {
                prevEnd = x + item.width;
                prevY = y;
            } else {
                prevEnd = null;
                prevY = null;
            }
        });

        pageText += " ";
        pageTextInfoArrays.push(pageItemInfos);
        patternText += pageText;
    }

    return { patternText, pageTextInfoArrays, pdf };
}

// One row per number that extractStampDiagnostics would stamp — mirrors the
// match/position data extractAndStamp computes internally, for inspection
// without writing to a PDF.
export interface StampDiagnostic {
    page: number;
    text: string;
    originalNumber: string;
    rescaledNumber: number;
    sectionName: string;
    type: string;
    fontSize: number;
    widthRatio: number;
    stampedWidth: number;
    pdfLibY: number;
    finalX: number;
    pageAutoScale: number;
    stampDx: number;
    offset: number;
}

// The core pipeline: read the pattern's text + per-glyph positions (pdfjs),
// ask Claude to identify the gauge and per-section stitch/row counts, rescale
// each count to the knitter's gauge, and draw the new numbers back onto the
// original PDF at the old numbers' positions (pdf-lib).
//
// Two PDF libraries are involved because neither does both jobs: pdfjs-dist
// is used read-only for text extraction and layout (it exposes each text
// item's position and width as rendered), while pdf-lib is used to actually
// mutate and re-save the document. Their font metrics don't agree exactly,
// which is why candidate matches carry a computed widthRatio below — it
// reconciles pdfjs's rendered glyph widths with pdf-lib/Helvetica's metrics
// for the same string so the replacement text can be sized and centered
// correctly over the original.
// Validates a parse before anything is matched against it. A parse comes
// either fresh from the LLM or, via the `parsed` argument on extractAndStamp
// and extractStampDiagnostics, from parsePattern() — which lets the test
// runner stamp a PDF from the exact parse its diagnostics describe, instead
// of a second LLM call that may disagree with the first.
function checkParse(patternResults: any) {
    if (!patternResults || !patternResults.sections || !Array.isArray(patternResults.sections.sections)) {
        throw new Error("Invalid parser output: missing sections");
    }
    return patternResults;
}

// The row_count rule: a section's row_count is a row/round number printed in
// that section's own text that sets how long the section is ("work 24
// rounds", "until you have worked 78 rows"), and 0 when there isn't one
// (length given as a measurement, or only as a total you'd have to work out
// from repeats). Stamping can only replace a number it finds on the page, so
// a worked-out total never reached the PDF anyway. This zeroes any row_count
// the stamper couldn't use: not printed as a whole number in the section's
// range, printed only in another size's slot, or 1 or less (too common a
// token to search for; see the filter in extractAndStamp). The stamped PDF
// doesn't change; the parse just stops recording numbers that do nothing,
// so saved parses, the accuracy score and the fine-tuning data all follow
// the rule. Safe to apply more than once.
export function keepOnlyPrintedRowCounts(parsed: any, patternText: string, preferredSize: string = "3") {
    const sections = parsed.sections.sections;
    const ranges = computeSectionRanges(patternText, sections);
    const context = buildMatchContext(patternText, preferredSize);
    const isPrinted = (rowCount: number, range: { start: number; end: number } | undefined) => {
        if (!range || !Number.isFinite(rowCount) || rowCount <= 1) return false;
        const numberText = String(rowCount);
        for (let at = patternText.indexOf(numberText, range.start); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
            if (isAcceptableMatch(context, at, numberText, "rows")) return true;
        }
        return false;
    };
    return {
        ...parsed,
        sections: {
            ...parsed.sections,
            sections: sections.map((s: any, i: number) => isPrinted(Number(s.row_count), ranges.get(i)) ? s : { ...s, row_count: 0 }),
        },
    };
}

function prepareParse(parsed: any, patternText: string, preferredSize: string) {
    return keepOnlyPrintedRowCounts(checkParse(parsed), patternText, preferredSize);
}

export async function parsePattern(pdfBuffer: Buffer, preferredSize: string = "3") {
    const { patternText } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError("Couldn't find any readable text in this PDF — it may be a scanned image with no selectable text, which this tool can't currently read. Try a PDF with real (selectable) text.");
    }
    return prepareParse(await prompting(patternText, preferredSize), patternText, preferredSize);
}

export async function extractAndStamp(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: any) {
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const pages = pdfDoc.getPages();
    if (!pages || pages.length === 0) throw new Error("page not found");

    const { patternText, pageTextInfoArrays, pdf } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError("Couldn't find any readable text in this PDF — it may be a scanned image with no selectable text, which this tool can't currently read. Try a PDF with real (selectable) text.");
    }

    const patternResults = prepareParse(parsed ?? await prompting(patternText, preferredSize), patternText, preferredSize);

    const rangeByIndex = computeSectionRanges(patternText, patternResults.sections.sections);
    const matchContext = buildMatchContext(patternText, preferredSize);

    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
        const page = await pdf.getPage(pageIndex);
        const currentPage = pages[pageIndex - 1];
        if (!currentPage) continue;
        const textContent = await page.getTextContent();

        const stsCnt = patternResults.stitches_per_4in;
        const rowCnt = patternResults.rows_per_4in;
        if (stsCnt === 0 && rowCnt === 0) continue;

        const gaugeInfoSts = patternResults.sections.sections.map((s: any, index: number) => ({
            ptrnCnt: Number(stsCnt || 0),
            knitterCnt: Number(knitterGaugeSts || 0),
            numStsPtrn: Number(s.stitch_count ?? 0),
            repeatMultiple: Number(s.repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "stitches"
        }));

        const gaugeInfoRows = patternResults.sections.sections.map((s: any, index: number) => ({
            ptrnCnt: Number(rowCnt || 0),
            knitterCnt: Number(knitterGaugeRow || 0),
            numStsPtrn: Number(s.row_count ?? 0),
            repeatMultiple: Number(s.row_repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "rows"
        }));

        const gaugeInfoShaping = patternResults.sections.sections.flatMap((s: any, index: number) =>
            buildShapingTargets(s, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), Number(rowCnt || 0), Number(knitterGaugeRow || 0))
        );

        const gaugeInfoArray = [...gaugeInfoSts, ...gaugeInfoRows, ...gaugeInfoShaping];

        // Drop targets that can't be searched for reliably: a repeat
        // multiple of 0 would divide-by-zero in the rounding step, and a
        // count of 0 or ±1 is too common/ambiguous a token to search for in
        // free-form pattern prose (a section whose real row count is "1"
        // would otherwise match nearly every "1" digit anywhere in its text).
        // This also naturally drops shaping targets for sections with no
        // periodic shaping (buildShapingTargets() returns [] for an empty
        // shaping_phases array).
        const filteredGaugeInfo = gaugeInfoArray.filter((entry: any) =>
            entry.repeatMultiple !== 0 &&
            entry.numStsPtrn !== 0 &&
            Math.abs(entry.numStsPtrn) > 1 &&
            !Number.isNaN(entry.numStsPtrn) &&
            entry.sectionName
        );

        if (DEBUG) console.log({ filteredCount: filteredGaugeInfo.length, sample: filteredGaugeInfo.slice(0, 3) });

        const pageItemInfos = pageTextInfoArrays[pageIndex - 1] ?? [];

        // First pass over this page: find every text item that both contains
        // one of our target numbers as a whole number and falls within that
        // number's own section's character range, and record enough info to
        // draw a replacement for it. Drawing happens in a later pass once we
        // know the page-wide scale factor (see pageAutoScale).
        const candidates: Array<any> = [];
        const widthRatios: number[] = [];

        textContent.items.forEach((item: any, idx: number) => {
            const itemInfo = pageItemInfos[idx];
            if (!itemInfo) return;
            if (!("str" in item)) return;
            // Some PDFs embed a font with a broken/incomplete glyph program
            // (pdfjs logs "TT: undefined function: N" warnings for these) —
            // pdfjs can't decode certain glyphs at all and substitutes the
            // Unicode replacement character (U+FFFD, "�") instead, most
            // often for ligatures like "tt". That string later gets passed
            // to pdf-lib for width measurement (never actually drawn — only
            // the rescaled number itself is drawn), and pdf-lib's WinAnsi
            // encoding has no mapping for U+FFFD, throwing and aborting the
            // whole stamping pass. Swapping it for a plain space (same
            // length, so substringIndex/prefix math computed against the
            // unmodified extractPatternText offsets below stays aligned)
            // avoids the crash; the small width-measurement inaccuracy this
            // introduces is negligible next to the alternative of the whole
            // pattern failing to stamp at all.
            const str = item.str.replace(/�/g, " ");

            for (const target of filteredGaugeInfo) {
                const matchingRange = rangeByIndex.get(target.sectionIndex);
                if (!matchingRange) continue;
                const substringIndex = findAcceptableNumberIndex(str, itemInfo.offset, String(target.numStsPtrn), target.type, matchContext);
                if (substringIndex === -1) continue;
                if (!(itemInfo.offset >= matchingRange.start && itemInfo.offset < matchingRange.end)) continue;

                // pdfjs's transform matrix gives font size (via the a/b
                // components) and glyph origin (e, f = x, y in PDF
                // coordinate space, which pdf-lib shares).
                const fontSize = Math.hypot(item.transform[0], item.transform[1]) || Math.abs(item.transform[3]) || 10;
                const prefix = str.substring(0, substringIndex);
                const originalNumberText = String(target.numStsPtrn);
                const suffix = str.substring(substringIndex + originalNumberText.length);
                // How much wider/narrower pdf-lib+Helvetica renders this same
                // string than pdfjs reports it was actually rendered at in
                // the source PDF (different font metrics/embedded font) —
                // used below to scale our own measurements onto pdfjs's.
                const pdfLibItemWidth = font.widthOfTextAtSize(str, fontSize);
                const perItemWidthRatio = pdfLibItemWidth > 0 ? item.width / pdfLibItemWidth : 1;
                widthRatios.push(perItemWidthRatio);

                const pdfLibY = item.transform[5];
                // Shaping targets carry a precomputed value from
                // rescaleShaping() (it depends on the section's own rescaled
                // start/end stitch counts and row count, not a flat
                // ptrnCnt/knitterCnt ratio) rather than going through
                // rescaleCount() like every other target type.
                const stsRescaled = (target.type === "shaping_event_count" || target.type === "shaping_interval")
                    ? target.precomputedRescaled
                    : rescaleCount(target.ptrnCnt, target.knitterCnt, target.numStsPtrn, target.repeatMultiple, target.sectionName, target.type);
                const stampedWidthRaw = font.widthOfTextAtSize(String(stsRescaled), fontSize);

                candidates.push({
                    itemTransform: item.transform,
                    itemWidth: item.width,
                    str,
                    prefix,
                    suffix,
                    substringIndex,
                    fontSize,
                    originalNumberText,
                    pdfLibY,
                    stsRescaled,
                    stampedWidthRaw,
                    pdfLibItemWidth
                });
            }
        });

        // A single scale factor for the whole page (median across every
        // candidate's per-item widthRatio) rather than each candidate using
        // its own — per-item ratios are noisy for short strings, so a page
        // median gives a much more stable width estimate for how wide the
        // replacement text will render.
        const pageAutoScale = widthRatios.length > 0 ? median(widthRatios) : 1;

        // Locate where the original number's center actually sits on the
        // page: split the item's true on-page width (item.width, as measured
        // by pdfjs) by the *font-metric* fraction of the string that falls
        // before and through the number, rather than a naive per-character
        // fraction. A per-character split assumes every glyph is the same
        // width, which badly misjudges position for bracket-heavy multi-size
        // lists like "(192) 204 (218) 252 (270)" — parentheses are much
        // narrower than digits, and the more sizes bracketed together, the
        // worse a uniform-width assumption gets. Using actual glyph widths
        // (pdf-lib's Helvetica metrics, a reasonable proxy for the embedded
        // font's relative glyph proportions even when its absolute scale
        // differs) keeps this accurate regardless of how dense the list is.
        for (const c of candidates) {
            const prefixWidthMetric = font.widthOfTextAtSize(c.prefix, c.fontSize);
            const numberWidthMetric = font.widthOfTextAtSize(c.originalNumberText, c.fontSize);
            const numberCenterFraction = c.pdfLibItemWidth > 0 ? (prefixWidthMetric + numberWidthMetric / 2) / c.pdfLibItemWidth : 0.5;
            c.originalNumberCenterX = c.itemTransform[4] + c.itemWidth * numberCenterFraction;
            c.stampedWidth = c.stampedWidthRaw * pageAutoScale;
            // The cover rectangle has to be at least as wide as whichever of
            // the old/new number is wider, or a narrower replacement (e.g.
            // "93" over "102") leaves a sliver of the original digit or
            // parenthesis peeking out from behind it.
            c.originalWidth = numberWidthMetric * pageAutoScale;
            c.coverWidth = Math.max(c.originalWidth, c.stampedWidth);
        }

        if (DEBUG) console.log('PAGE_AUTO', { page: pageIndex, pageAutoScale, candidates: candidates.length });

        // Second pass: paint over each original number with a white
        // rectangle and draw the rescaled number centered on it. `stampDx`
        // is an optional manual nudge on top of the automatic centering, for
        // cases where the auto estimate is still slightly off.
        for (const c of candidates) {
            const centerX = c.originalNumberCenterX + (stampDx || 0);
            const finalX = centerX - c.stampedWidth / 2;
            const fontSizeAdjusted = c.fontSize;
            const padding = Math.max(2, Math.round(fontSizeAdjusted * 0.15));
            // Full padding is generous enough to fully hide the original
            // number's anti-aliased edges, but a number that sits with zero
            // gap against adjacent punctuation — "[20", "(44)", "60," are all
            // routine in these patterns' bracketed size lists — would have
            // that same padding bleed into the neighboring character,
            // visibly clipping it. Only use the full padding on a side whose
            // immediately-adjacent character (within the same source text
            // run) is whitespace or doesn't exist; a tight non-space
            // neighbor gets just enough padding to cover anti-aliasing
            // without encroaching on it.
            const leftChar = c.prefix.length > 0 ? c.prefix[c.prefix.length - 1] : "";
            const rightChar = c.suffix.length > 0 ? c.suffix[0] : "";
            const leftPadding = leftChar === "" || /\s/.test(leftChar) ? padding : Math.min(padding, 1);
            const rightPadding = rightChar === "" || /\s/.test(rightChar) ? padding : Math.min(padding, 1);
            if (DEBUG) {
                console.log('STAMP', { page: pageIndex, text: c.str, original: c.originalNumberText, rescaled: c.stsRescaled, pageAutoScale, finalX, fontSizeAdjusted, leftPadding, rightPadding });
            }
            currentPage.drawRectangle({ x: centerX - c.coverWidth / 2 - leftPadding, y: c.pdfLibY - padding, width: c.coverWidth + leftPadding + rightPadding, height: fontSizeAdjusted + padding * 2, color: rgb(1, 1, 1) });
            currentPage.drawText(String(c.stsRescaled), { x: finalX, y: c.pdfLibY, size: fontSizeAdjusted, font, color: rgb(1, 0, 0) });
        }
    }

    const pdfBytes = await pdfDoc.save();
    return pdfBytes;
}

// Same matching, rescaling, and centering logic as extractAndStamp (kept in
// sync manually — see the comments there for how each step works), but
// collects the results into a StampDiagnostic[] instead of drawing on the
// PDF. Used by scripts/run_validation.mjs to inspect what would be stamped
// without producing an output file.
export async function extractStampDiagnostics(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: any) {
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const pages = pdfDoc.getPages();
    if (!pages || pages.length === 0) throw new Error("page not found");

    const { patternText, pageTextInfoArrays, pdf } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError("Couldn't find any readable text in this PDF — it may be a scanned image with no selectable text, which this tool can't currently read. Try a PDF with real (selectable) text.");
    }

    const patternResults = prepareParse(parsed ?? await prompting(patternText, preferredSize), patternText, preferredSize);

    const rangeByIndex = computeSectionRanges(patternText, patternResults.sections.sections);
    const matchContext = buildMatchContext(patternText, preferredSize);

    const diagnostics: StampDiagnostic[] = [];

    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
        const page = await pdf.getPage(pageIndex);
        const currentPage = pages[pageIndex - 1];
        if (!currentPage) continue;
        const textContent = await page.getTextContent();

        const stsCnt = patternResults.stitches_per_4in;
        const rowCnt = patternResults.rows_per_4in;
        if (stsCnt === 0 && rowCnt === 0) continue;

        const gaugeInfoSts = patternResults.sections.sections.map((s: any, index: number) => ({
            ptrnCnt: Number(stsCnt || 0),
            knitterCnt: Number(knitterGaugeSts || 0),
            numStsPtrn: Number(s.stitch_count ?? 0),
            repeatMultiple: Number(s.repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "stitches"
        }));

        const gaugeInfoRows = patternResults.sections.sections.map((s: any, index: number) => ({
            ptrnCnt: Number(rowCnt || 0),
            knitterCnt: Number(knitterGaugeRow || 0),
            numStsPtrn: Number(s.row_count ?? 0),
            repeatMultiple: Number(s.row_repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "rows"
        }));

        const gaugeInfoShaping = patternResults.sections.sections.flatMap((s: any, index: number) =>
            buildShapingTargets(s, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), Number(rowCnt || 0), Number(knitterGaugeRow || 0))
        );

        const gaugeInfoArray = [...gaugeInfoSts, ...gaugeInfoRows, ...gaugeInfoShaping];
        const filteredGaugeInfo = gaugeInfoArray.filter((entry: any) =>
            entry.repeatMultiple !== 0 &&
            entry.numStsPtrn !== 0 &&
            Math.abs(entry.numStsPtrn) > 1 &&
            !Number.isNaN(entry.numStsPtrn) &&
            entry.sectionName
        );

        const pageItemInfos = pageTextInfoArrays[pageIndex - 1] ?? [];
        const candidates: Array<any> = [];
        const widthRatios: number[] = [];

        textContent.items.forEach((item: any, idx: number) => {
            const itemInfo = pageItemInfos[idx];
            if (!itemInfo) return;
            if (!("str" in item)) return;
            // Some PDFs embed a font with a broken/incomplete glyph program
            // (pdfjs logs "TT: undefined function: N" warnings for these) —
            // pdfjs can't decode certain glyphs at all and substitutes the
            // Unicode replacement character (U+FFFD, "�") instead, most
            // often for ligatures like "tt". That string later gets passed
            // to pdf-lib for width measurement (never actually drawn — only
            // the rescaled number itself is drawn), and pdf-lib's WinAnsi
            // encoding has no mapping for U+FFFD, throwing and aborting the
            // whole stamping pass. Swapping it for a plain space (same
            // length, so substringIndex/prefix math computed against the
            // unmodified extractPatternText offsets below stays aligned)
            // avoids the crash; the small width-measurement inaccuracy this
            // introduces is negligible next to the alternative of the whole
            // pattern failing to stamp at all.
            const str = item.str.replace(/�/g, " ");

            for (const target of filteredGaugeInfo) {
                const matchingRange = rangeByIndex.get(target.sectionIndex);
                if (!matchingRange) continue;
                const substringIndex = findAcceptableNumberIndex(str, itemInfo.offset, String(target.numStsPtrn), target.type, matchContext);
                if (substringIndex === -1) continue;
                if (!(itemInfo.offset >= matchingRange.start && itemInfo.offset < matchingRange.end)) continue;

                const fontSize = Math.hypot(item.transform[0], item.transform[1]) || Math.abs(item.transform[3]) || 10;
                const prefix = str.substring(0, substringIndex);
                const originalNumberText = String(target.numStsPtrn);
                const suffix = str.substring(substringIndex + originalNumberText.length);
                const pdfLibItemWidth = font.widthOfTextAtSize(str, fontSize);
                const widthRatio = pdfLibItemWidth > 0 ? item.width / pdfLibItemWidth : 1;
                widthRatios.push(widthRatio);

                const pdfLibY = item.transform[5];
                const stsRescaled = (target.type === "shaping_event_count" || target.type === "shaping_interval")
                    ? target.precomputedRescaled
                    : rescaleCount(target.ptrnCnt, target.knitterCnt, target.numStsPtrn, target.repeatMultiple, target.sectionName, target.type);
                const stampedWidthRaw = font.widthOfTextAtSize(String(stsRescaled), fontSize);

                candidates.push({
                    pageIndex,
                    text: str,
                    prefix,
                    substringIndex,
                    originalNumberText,
                    fontSize,
                    widthRatio,
                    pdfLibItemWidth,
                    pdfLibY,
                    stsRescaled,
                    stampedWidthRaw,
                    itemTransform: item.transform,
                    itemWidth: item.width,
                    matchingRangeStart: matchingRange.start,
                    offset: itemInfo.offset,
                    target
                });
            }
        });

        const pageAutoScale = widthRatios.length > 0 ? median(widthRatios) : 1;

        // See extractAndStamp for why this uses a font-metric fraction of
        // the item's true on-page width rather than a per-character split.
        for (const c of candidates) {
            const prefixWidthMetric = font.widthOfTextAtSize(c.prefix, c.fontSize);
            const numberWidthMetric = font.widthOfTextAtSize(c.originalNumberText, c.fontSize);
            const numberCenterFraction = c.pdfLibItemWidth > 0 ? (prefixWidthMetric + numberWidthMetric / 2) / c.pdfLibItemWidth : 0.5;
            c.originalNumberCenterX = c.itemTransform[4] + c.itemWidth * numberCenterFraction;
            c.stampedWidth = c.stampedWidthRaw * pageAutoScale;
        }

        for (const c of candidates) {
            const centerX = c.originalNumberCenterX + stampDx;
            const finalX = centerX - c.stampedWidth / 2;
            diagnostics.push({
                page: pageIndex,
                text: c.text,
                originalNumber: c.originalNumberText,
                rescaledNumber: c.stsRescaled,
                sectionName: c.target.sectionName,
                type: c.target.type,
                fontSize: c.fontSize,
                widthRatio: c.widthRatio,
                stampedWidth: c.stampedWidth,
                pdfLibY: c.pdfLibY,
                finalX,
                pageAutoScale,
                stampDx,
                offset: c.offset
            });
        }
    }

    return diagnostics;
}
