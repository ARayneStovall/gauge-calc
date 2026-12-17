import type { PlacedCount, Printed, YokeNote } from "../patterns/placements.js";
import type { ParseInput, PlacedTarget, Range, SectionRanges, ShapingOffsets, Target, WorkingSection, WorkingShapingPhase } from "../types.js";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { numberAt, toNumberWordLike } from "../rules/numberWords.js";
import { checkRowMultiple, findSpelledRepeats, findTotalMentions } from "../rules/rowRepeats.js";
import { findYoke } from "../patterns/yoke.js";
import { rescalePartCounts, settlePartTotals } from "../rules/partCounts.js";
import { alignUnderarms, underarmEndMultiples } from "../rules/underarm.js";
import { readToeUpSock } from "../patterns/toeUpSock.js";
import { cuffPanelOffsets, findCuffPanel, keepPanelRoundsEven } from "../patterns/cuffPanel.js";
import { findMissedNumbers, keepSuggestion, wordsAround, type MissedNumber } from "../rules/missedNumbers.js";
import { addsUp, knitBeforeFirstHole, knitToCenterHole, lastStitchesBeforeSecondHole, rescaleArmHoles } from "../patterns/armHoles.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createRequire } from "node:module";
import path from "path";
import { fitShaping, LONGEST_KEPT_INTERVAL, ordinal, rescaleCount, type ShapingPhaseOut } from "../rules/rescale.js";
import { extraTurnCenter, extraTurnHeel, flapRows, gussetFromHeel, rescaleHeelTurn, turnRepeats, turnStyle, unworkedStitches, type Gauge, type HeelTurn } from "../patterns/heelTurn.js";
import { rescaleToeEnd, toeRounds } from "../patterns/toe.js";
import { findAcceptableNumberIndex, findSizeListSlots, isAcceptableMatch, isMoreTimes, type MatchContext } from "../rules/matchRules.js";
import { resolveSizePosition, sizesToChooseFrom } from "../rules/resolveSize.js";
import { characterEdges, fallbackWidth, layoutStamp, placeInMargin, placeNote, readGlyphs, spacesDrawn, type StampLayout } from "./stampLayout.js";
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
const MIN_PATTERN_TEXT_LENGTH = 200;
const NO_TEXT_MESSAGE = "Couldn't find any readable text in this PDF — it may be a scanned image with no selectable text, which this tool can't currently read. Try a PDF with real (selectable) text.";

// Which LLM actually does the extraction — set LLM_PROVIDER=claude to use
// promptingClaude.ts instead of the Gemini default. Both share the same
// schema and system prompt (promptShared.ts), so this is a like-for-like
// comparison via test:patterns, not two different behaviors. Dynamically
// imported (rather than importing both statically) so only the selected
// provider's SDK client actually gets constructed.
const LLM_PROVIDER = process.env.LLM_PROVIDER === "claude" ? "claude" : "gemini";
async function prompting(context: string, preferredSizeLabel: string) {
    const mod = LLM_PROVIDER === "claude"
        ? await import("../llm/promptingClaude.js")
        : await import("../llm/promptingGemini.js");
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
// to name if a quote is missing or can't be found even loosely (see
// findLooseQuote for the differences that are allowed for).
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
    return new RegExp(trimmed.split(/\s+/).map(looseWordSource).join("\\s+"), "gi");
}

// Regex source for one word, allowing for mangled ligatures.
function looseWordSource(word: string): string {
    let source = "";
    for (let i = 0; i < word.length; ) {
        const lig = LIGATURES.find(l => word.slice(i, i + l.length).toLowerCase() === l);
        if (lig) {
            // PDFs insert the stray space on either side of the ligature
            // ("Bind o ff", "fi rst", "Cu ff s").
            source += `\\s?(?:${[...lig].join("\\s?")}|\\uFFFD)\\s?`;
            i += lig.length;
            continue;
        }
        source += word[i]!.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
        i++;
    }
    return source;
}

// Finds a source_quote that isn't in the text character for character. The
// model is asked for a verbatim quote but tends to tidy it, in three ways
// seen across samplePatterns/: double spaces collapsed ("44, 52,  60"),
// unreadable ligatures spelled out ("more �mes" as "more times"), and a size
// list cut down to the chosen size ("cast on 36 (40, 44, 52, 60) sts" as
// "cast on 60 sts"). Each is allowed for here; any other difference is still
// not a match. Quote marks are interchangeable, since they get retyped too.
// A number only stands in for a size list that contains it.
function findLooseQuote(patternText: string, quote: string, from: number): { start: number; end: number } | null {
    const words = quote.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return null;
    const source = words.map(word =>
        word.split(/(\d+(?:\.\d+)?|["'“”‘’])/).filter(Boolean).map(part => {
            if (/^["'“”‘’]$/.test(part)) return `["'“”‘’]`;
            if (!/^\d/.test(part)) return looseWordSource(part);
            const num = `(?<![\\d.])${part.replace(".", "\\.")}(?![\\d]|\\.\\d)`;
            const sizeList = `(?<![\\d.])(?=[\\d.,()\\s]*${num})\\d[\\d.]*\\s*\\([\\d.,()\\s]*[\\d)]`;
            return `(?:${num}|${sizeList})`;
        }).join("")
    ).join("\\s+");
    const pattern = new RegExp(source, "gi");
    pattern.lastIndex = from;
    const m = pattern.exec(patternText);
    return m ? { start: m.index, end: m.index + m[0].length } : null;
}

// Whether a headingPattern match reads as a heading rather than a mention in
// a sentence ("socks are cast on at the cuff, then worked in the round"). A
// heading has the name's own capitalization and is followed by a colon or, if
// the capitals already set it apart, by the start of a new sentence.
function looksLikeHeading(patternText: string, name: string, start: number, end: number): boolean {
    const trimmed = name.trim();
    const matched = patternText.slice(start, end);
    if (matched.trim()[0] !== trimmed[0]) return false;
    if (/[a-z]/i.test(patternText[start - 1] ?? "") && !/^\s/.test(matched)) return false;
    const after = patternText.slice(end, end + 3);
    return /^\s*:/.test(after) || (trimmed !== trimmed.toLowerCase() && /^\s*[A-Z0-9(\[*]/.test(after));
}

// Where a section's heading starts, searching only within [from, to): the
// last match that reads as a heading, since the heading sits closest above
// the section's own text, or else the last match of any kind.
function findHeadingBefore(patternText: string, name: string, from: number, to: number): { start: number; end: number } | null {
    const pattern = headingPattern(name);
    if (!pattern || to <= from) return null;
    let last: { start: number; end: number } | null = null;
    let lastHeading: { start: number; end: number } | null = null;
    pattern.lastIndex = from;
    for (let m = pattern.exec(patternText); m && m.index + m[0].length <= to; m = pattern.exec(patternText)) {
        last = { start: m.index, end: m.index + m[0].length };
        if (looksLikeHeading(patternText, name, last.start, last.end)) lastHeading = last;
        pattern.lastIndex = m.index + 1;
    }
    return lastHeading ?? last;
}

// The first heading at or after `from`, for a section with no usable quote.
// Section names also turn up in the pattern's introduction, long before the
// section itself, so the first match of any kind is only a last resort.
function findHeadingAfter(patternText: string, name: string, from: number): { start: number; end: number } | null {
    const pattern = headingPattern(name);
    if (!pattern) return null;
    let first: { start: number; end: number } | null = null;
    pattern.lastIndex = from;
    for (let m = pattern.exec(patternText); m; m = pattern.exec(patternText)) {
        const found = { start: m.index, end: m.index + m[0].length };
        if (looksLikeHeading(patternText, name, found.start, found.end)) return found;
        first ??= found;
    }
    return first;
}

// Each section's text range runs from its heading to the next section's
// heading. The heading is found by name, searching back from the section's
// source_quote: the quote is usually the checkpoint at the END of the
// section ("You should still have 48 sts"), so starting the range at the
// quote, as this used to, ran each section from its own last sentence into
// the next section's instructions (52 of 148 answer-key sections), which
// stamped numbers in the wrong section and missed numbers printed before
// the checkpoint. When no heading is found before the quote, the quote is
// the start, as before; with no usable quote, the first real heading after
// the previous section is (see findHeadingAfter).
export function computeSectionRanges(patternText: string, sections: WorkingSection[]): SectionRanges {
    let searchCursor = 0;
    const claimedStarts = new Set<number>();
    const sectionBoundaries = sections.map((section: WorkingSection, index: number) => {
        const name = section.name ?? "";
        const quote: string = section.source_quote || "";
        let start = -1;
        let anchorLength = 0;
        if (quote && patternText.includes(quote)) {
            start = patternText.indexOf(quote, searchCursor);
            if (start === -1) start = patternText.indexOf(quote);
            anchorLength = quote.length;
        } else if (quote) {
            const loose = findLooseQuote(patternText, quote, searchCursor) ?? findLooseQuote(patternText, quote, 0);
            if (loose) {
                start = loose.start;
                anchorLength = loose.end - loose.start;
            }
        }
        const quoteFound = start !== -1;
        if (!quoteFound) {
            const heading = findHeadingAfter(patternText, name, searchCursor) ?? findHeadingAfter(patternText, name, 0);
            if (heading) {
                start = heading.start;
                anchorLength = heading.end - heading.start;
            }
        }
        // How far the next section's search starts. When the heading moves
        // the start back, this still goes past the quote, so a later section
        // can't anchor on text this one already covers.
        let cursorAfter = start === -1 ? -1 : start + anchorLength;
        if (quoteFound) {
            // A quote behind the cursor is a section the page layout put out
            // of order (RYE's toe comes before its gusset, in the next
            // column). Its heading is looked for back to the section before it
            // on the page, and has to read as one, since that stretch can
            // mention any part of the pattern.
            const outOfOrder = start < searchCursor;
            const from = outOfOrder ? Math.max(0, ...[...claimedStarts].filter(s => s < start).map(s => s + 1)) : searchCursor;
            const heading = findHeadingBefore(patternText, name, from, start);
            if (heading && (!outOfOrder || looksLikeHeading(patternText, name, heading.start, heading.end))) {
                start = heading.start;
                anchorLength = heading.end - heading.start;
            }
        }
        if (claimedStarts.has(start)) {
            const headingStart = patternText.indexOf(name, searchCursor);
            const nextQuote = sections[index + 1]?.source_quote;
            const nextQuoteStart = nextQuote ? patternText.indexOf(nextQuote, searchCursor) : -1;
            if (headingStart !== -1 && (nextQuoteStart === -1 || headingStart < nextQuoteStart)) {
                start = headingStart;
                anchorLength = name.length;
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
    const rangeByIndex: SectionRanges = new Map();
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

// Ties a section's shaping to the section before it when the pattern writes out
// the first round and counts it in the total: cast on 48, "you should now have
// 50", "work rounds 1-2 a total of 12 times", 72. Rounded one at a time, the
// new neck, repeats and chest could miss each other by a round. Here the
// repeats are counted from the new neck, and the count they end on moves to the
// nearest one they can reach, in this section and the ones that stay on it.
export function alignShaping(sections: WorkingSection[], stsCnt: number, knitterGaugeSts: number, ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    const aligned = sections.map((s: WorkingSection) => ({ ...s }));
    if (!(stsCnt > 0 && knitterGaugeSts > 0)) return aligned;
    const rescaled = (s: WorkingSection) => s.new_stitch_count ?? rescaleCount(stsCnt, knitterGaugeSts, Number(s.stitch_count), multipleOf(s), s.name ?? "", "stitches");

    const links: ShapingLink[] = [];
    for (let i = 1; i < aligned.length; i++) {
        const link = readShapingLink(aligned, i, ranges, context);
        if (link) links.push(link);
    }
    // Worked out from the last one back, since each has to end on a count the
    // next can start from: a chest the waist decreases away from can't be odd
    // if a k1, p1 rib follows.
    for (const link of [...links].reverse()) {
        const next = links.find(other => other.index > link.index && other.starting.includes(aligned[link.index]!));
        const needs = link.ending.map(multipleOf);
        if (next) needs.push(...next.starting.map(multipleOf), gcd(Math.abs(next.change), next.endMultiple));
        link.endMultiple = needs.reduce(lcm, 1);
    }

    for (const link of links) {
        const { index, before, end, change, starting, ending } = link;
        const section = aligned[index]!;
        const prev = aligned[index - 1]!;
        const settled = prev.new_stitch_count !== undefined;
        const startMultiple = starting.map(multipleOf).reduce(lcm, 1);
        const idealBefore = rescaled(prev);
        const idealEnd = rescaled(section);
        // Another part of the pattern can settle the start on a count that
        // never reaches one the end needs. The repeats still have to add up.
        const counts = linkCounts(link, idealBefore, idealEnd, settled ? 0 : startMultiple, link.endMultiple)
            ?? (settled ? linkCounts(link, idealBefore, idealEnd, 0, 1) : null);
        if (!counts) continue;
        const { newBefore, newEnd } = counts;
        const firstPhase = section.shaping_phases?.[0];
        if (firstPhase) section.shaping_phases = [{ ...firstPhase, start_stitch_count: before }];
        section.new_start_count = newBefore;
        section.first_event_count = { from: before + change, to: newBefore + change };
        starting.forEach((s: WorkingSection) => { s.new_stitch_count = newBefore; });
        ending.forEach((s: WorkingSection) => { s.new_stitch_count = newEnd; });
    }
    return aligned;
}

const multipleOf = (section: WorkingSection): number => Number(section.repeat_multiple ?? 1) || 1;
const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
const lcm = (a: number, b: number): number => a * b / gcd(a, b);

interface ShapingLink {
    index: number;
    before: number;
    end: number;
    // Stitches each shaping round adds, or takes away if negative.
    change: number;
    // Every section on the count this one starts from, and on the one it ends on.
    starting: WorkingSection[];
    ending: WorkingSection[];
    // The new end has to be a whole number of these away from the old one.
    endMultiple: number;
}

// A section's shaping, if it's counted from the section before it.
function readShapingLink(sections: WorkingSection[], index: number, ranges: SectionRanges, context: MatchContext): ShapingLink | null {
    const section = sections[index];
    if (!section || section.shaping_phases?.length !== 1) return null;
    const [phase] = section.shaping_phases;
    if (!phase) return null;
    const before = Number(sections[index - 1]?.stitch_count);
    const end = Number(section.stitch_count);
    const change = Math.abs(Number(phase.stitches_per_event)) * Math.sign(end - before);
    if (!(before > 0 && end > 0) || !change) return null;
    if (before + change * Number(phase.event_count) !== end) return null;
    // The parser gives either count as the start. What matters is that the
    // page prints the one after the first round, in the knitter's size:
    // anywhere else it can be something like an "80 or 100cm" needle.
    const start = Number(phase.start_stitch_count);
    if (start !== before && start !== before + change) return null;
    if (!isPrintedInRange(before + change, "listed", ranges.get(index), context)) return null;

    let first = index - 1;
    while (first > 0 && Number(sections[first - 1]?.stitch_count) === before) first--;
    let last = index;
    while (last + 1 < sections.length && Number(sections[last + 1]?.stitch_count) === end) last++;
    return { index, before, end, change, starting: sections.slice(first, index), ending: sections.slice(index, last + 1), endMultiple: 1 };
}

// Far enough to find a pair of counts for any stitch patterns that share a
// repeat this long.
const LONGEST_SEARCH = 120;

// The new counts on either side of evenly repeated shaping: a whole number of
// shaping rounds apart, each fitting the stitch patterns worked on it, and
// together the closest to their ideal sizes. A `startMultiple` of 0 means the
// start can't move. Ties go to the larger start, then to the extra round.
function linkCounts({ before, end, change }: ShapingLink, idealBefore: number, idealEnd: number, startMultiple: number, endMultiple: number): { newBefore: number; newEnd: number } | null {
    const reach = startMultiple === 0 ? 0 : Math.min(LONGEST_SEARCH, lcm(startMultiple, endMultiple));
    const roundsEachWay = Math.ceil(Math.min(LONGEST_SEARCH, endMultiple) / 2) + 1;
    let best: { newBefore: number; newEnd: number } | null = null;
    let bestError = Infinity;
    for (let newBefore = idealBefore + reach; newBefore >= Math.max(1, idealBefore - reach); newBefore--) {
        if (startMultiple > 0 && (newBefore - before) % startMultiple !== 0) continue;
        const nearest = Math.round((idealEnd - newBefore) / change);
        for (let events = nearest + roundsEachWay; events >= Math.max(1, nearest - roundsEachWay); events--) {
            const newEnd = newBefore + change * events;
            if (newEnd <= 0 || (newEnd - end) % endMultiple !== 0) continue;
            const error = (newBefore - idealBefore) ** 2 + (newEnd - idealEnd) ** 2;
            if (error < bestError) [best, bestError] = [{ newBefore, newEnd }, error];
        }
    }
    return best;
}

// A section's shaping phases worked out together (see fitShaping() in
// rescale.ts): each phase starts where the one before it ends, and the last
// ends on the section's own count. Null for a phase that can't be read or
// worked out, which leaves its numbers as printed. One guard keeps a bad parse
// off the page: a phase whose event_count * stitches_per_event doesn't match
// its own start-to-end change (within one event's worth, for "then work one
// more row") is skipped. The model sometimes reports a cadence from one part
// of the text and endpoints from another (12 events of 4 sts against a 20-st
// change).
export interface FittedPhase extends ShapingPhaseOut {
    // The printed count can be one off the number of events it takes to make
    // the change: "8 more times" after one already worked is 9.
    statedCount: number;
    // How many of the events the printed count leaves out.
    unstated: number;
    printedCount: number;
    printedInterval: number;
    decreasing: boolean;
}

// endMultiple: what the end has to fit, when the parts after it are worked
// in a stitch pattern of their own.
// The longest rate a shape like a toe's is made of (Atherley's: 4, 3, 2, 2).
const LONGEST_SHAPE_INTERVAL = 4;

export function fitSectionShaping(section: WorkingSection, stsCnt: number, knitterGaugeSts: number, rowCnt: number, knitterGaugeRow: number, endMultiple?: number): Array<FittedPhase | null> {
    const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
    const multiple = Number(section.repeat_multiple ?? 1) || 1;
    const sectionName = section.name ?? "";
    const wider = (count: number) => stsCnt > 0 && knitterGaugeSts > 0 ? count * knitterGaugeSts / stsCnt : 0;
    const longer = (count: number) => rowCnt > 0 && knitterGaugeRow > 0 ? count * knitterGaugeRow / rowCnt : 0;
    // Short rates that get closer together and finish every row or every other
    // row (a toe's 3, then 2, then 1 even rounds) are the piece's shape, so
    // they stay, like every other row does. Others, like a sleeve's every 8th
    // then every 2nd, are spread over a length.
    const intervals = phases.map((phase: WorkingShapingPhase) => Number(phase.interval_rows ?? 0));
    const isShape = phases.length > 1 && intervals.every((interval: number, i: number) => interval <= LONGEST_SHAPE_INTERVAL && (i === 0 || interval <= (intervals[i - 1] ?? 0)))
        && (intervals[intervals.length - 1] ?? Infinity) <= LONGEST_KEPT_INTERVAL;
    let previousEnd: number | undefined;
    return phases.map((phase: WorkingShapingPhase, phaseIndex: number): FittedPhase | null => {
        const continuing = previousEnd;
        previousEnd = undefined;
        // Sometimes parsed as -2. Which way the count goes is in its two ends.
        const perEvent = Math.abs(Number(phase.stitches_per_event ?? 0));
        const rawStart = Number(phase.start_stitch_count ?? 0);
        const isLast = phaseIndex === phases.length - 1;
        const rawEnd = Number(isLast ? section.stitch_count ?? 0 : phases[phaseIndex + 1]?.start_stitch_count ?? 0);
        const printedCount = Number(phase.event_count ?? 0);
        const printedInterval = Number(phase.interval_rows ?? 0);
        if (!perEvent || !(rawStart > 0 && rawEnd > 0) || rawStart === rawEnd) return null;
        const actualEvents = Math.round(Math.abs(rawStart - rawEnd) / perEvent);
        if (Math.abs(printedCount * perEvent - Math.abs(rawStart - rawEnd)) > perEvent) return null;

        const newStart = continuing ?? (phaseIndex === 0 ? section.new_start_count : undefined) ?? rescaleCount(stsCnt, knitterGaugeSts, rawStart, multiple, sectionName, "shaping-start");
        if (!(newStart > 0)) return null;
        // The shaping's own length is all the room it has: a section's other
        // rows can come before it as well as after.
        const rawRows = actualEvents * printedInterval;
        const fitted = fitShaping({
            newStart, rawStart, rawEnd, idealEnd: wider(rawEnd),
            fixedEnd: isLast ? section.new_stitch_count : undefined,
            multiple: isLast && endMultiple ? endMultiple : multiple, stitchesPerEvent: perEvent, rawInterval: printedInterval,
            idealRows: isShape ? 0 : longer(rawRows), roomRows: longer(rawRows), rowsPer10Cm: knitterGaugeRow * 10 / 10.16,
        });
        if (!fitted) return null;
        previousEnd = fitted.newEnd;
        const unstated = actualEvents - printedCount;
        return { ...fitted, statedCount: Math.max(0, fitted.eventCount - unstated), unstated, printedCount, printedInterval, decreasing: rawEnd < rawStart };
    });
}

// The shaping's stamp targets: per phase, how many times it's worked and how
// many rows apart, worked out by fitSectionShaping(). A rescaled value of 0
// is never stamped over a nonzero original: these numbers are matched
// loosely, and stamping 0 turned "k2tog" into "k0tog".
export function buildShapingTargets(section: WorkingSection, index: number, stsCnt: number, knitterGaugeSts: number, rowCnt: number, knitterGaugeRow: number): Target[] {
    const sectionName = section.name ?? "";
    const targets: Target[] = [];
    if (section.first_event_count) {
        const { from, to } = section.first_event_count;
        targets.push({ ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName, sectionIndex: index, type: "listed", precomputedRescaled: to });
    }
    fitSectionShaping(section, stsCnt, knitterGaugeSts, rowCnt, knitterGaugeRow).forEach((fitted, phaseIndex) => {
        if (!fitted) return;
        const target = (numStsPtrn: number, precomputedRescaled: number, type: string, canBeZero = false) =>
            ({ ptrnCnt: 0, knitterCnt: 0, numStsPtrn, repeatMultiple: 1, sectionName, sectionIndex: index, type, precomputedRescaled, canBeZero });
        const wording = section.shaping_wording?.[phaseIndex];
        const found = section.shaping_offsets?.[phaseIndex] ?? {};
        // The one round written out is all the shaping there is. "7 more
        // times", for a count of every round, is the one alignShapingEnds()
        // found after the round written out.
        targets.push(found.more !== undefined
            ? { ...target(fitted.printedCount - 1, fitted.statedCount - 1, "shaping_event_count", true), offset: found.more }
            : target(fitted.printedCount, fitted.statedCount, "shaping_event_count", true));
        if (fitted.intervalRows !== fitted.printedInterval) {
            // "every 7th", or "Work 6 rounds" between decrease rounds worked
            // every 7th, whichever alignShapingEnds() found on the page. Plain
            // rounds are stamped only where it found them, with the "these 7
            // rounds" after them: "Work 6 rounds" is too common to look for.
            // "every 1st round" and "Work 0 rounds" or "Work 1 rounds" aren't
            // stamped: a note says it (see hasSpacingNote).
            if (wording !== "plain" && fitted.intervalRows > 1) targets.push(target(fitted.printedInterval, fitted.intervalRows, "shaping_interval"));
            if (wording === "plain" && found.plain !== undefined && fitted.intervalRows > 2) {
                targets.push({ ...target(fitted.printedInterval - 1, fitted.intervalRows - 1, "shaping_plain_rows"), offset: found.plain });
                targets.push({ ...target(fitted.printedInterval, fitted.intervalRows, "shaping_repeat_rows"), offset: found.repeat });
            }
        }
    });
    return targets.filter((target) => !(target.precomputedRescaled === 0 && target.numStsPtrn !== 0 && !target.canBeZero));
}

// Gives each section the end its shaping reaches, and the sections after it
// that are worked on the same count; starts a section's shaping from the
// count the section before it settled on; and adds a note where two spacings
// are needed. Run after anything else that settles counts.
// `endMultiples`: sections whose end has to divide a given way, where it can
// (see underarmEndMultiples()).
export function alignShapingEnds(sections: WorkingSection[], pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext, endMultiples?: Map<number, number>): { sections: WorkingSection[]; notes: YokeNote[] } {
    const notes: YokeNote[] = [];
    sections.forEach((section: WorkingSection, index: number) => {
        const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
        // A toe worked down from a round has its own module (see
        // buildToeTargets); a toe-up toe, cast on first, is fitted here.
        if (!phases.length || section.heel_turns?.length || toeEnds(sections, index, pattern, knitter)) return;
        // A toe-up toe starts from its cast-on, which nothing stamps (it and
        // its halves would need a toe module of their own), so its increases
        // start from the count as printed and the times and end agree with it.
        if (section.new_start_count === undefined && /\btoe\b/i.test(section.name ?? "") && !sections.slice(0, index).some((s: WorkingSection) => Number(s.stitch_count) > 0)) {
            section.new_start_count = Number(phases[0]?.start_stitch_count);
        }
        const previous = sections[index - 1];
        if (section.new_start_count === undefined && previous?.new_stitch_count !== undefined && Number(previous.stitch_count) === Number(phases[0]?.start_stitch_count)) {
            section.new_start_count = previous.new_stitch_count;
        }
        const rawEnd = Number(section.stitch_count);
        // Parts after it worked on its end count, not ones that shape to the
        // same count from somewhere else.
        const following = (next: number) => {
            const candidate = sections[next];
            return candidate !== undefined && Number(candidate.stitch_count) === rawEnd
                && !(Array.isArray(candidate.shaping_phases) && candidate.shaping_phases.length);
        };
        // A part worked on the count the shaping ends on, already settled (a
        // cuff's rib), is where the shaping has to land, if it can.
        // The parts after it that take its end, and their stitch patterns.
        let endMultiple = Number(section.repeat_multiple ?? 1) || 1;
        if (section.new_stitch_count === undefined) {
            for (let next = index + 1; following(next); next++) {
                const nextSection = sections[next]!;
                if (nextSection.new_stitch_count === undefined) {
                    endMultiple = lcm(endMultiple, Number(nextSection.repeat_multiple ?? 1) || 1);
                    continue;
                }
                section.new_stitch_count = nextSection.new_stitch_count;
                const settled = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows);
                if (!settled[settled.length - 1]) delete section.new_stitch_count;
                break;
            }
        }
        // Fitted whether or not the end was settled before: the notes and
        // where the spacing is printed are needed either way.
        const free = section.new_stitch_count === undefined;
        const wanted = endMultiples?.get(index);
        let fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows, free ? (wanted ? lcm(endMultiple, wanted) : endMultiple) : undefined);
        // A start nothing else sets can move a stitch or two for it: from 202,
        // 4 at a time, an odd start never ends even. Not where an earlier
        // section has that count, which is stamped on its own; only as
        // far as the stitch pattern allows; and a note says to make the
        // stitches, since the knitter comes to it with the count before.
        const rawStart = Number(phases[0]?.start_stitch_count);
        const endsBefore = sections.slice(0, index).some((s: WorkingSection) => Number(s.stitch_count) === rawStart
            || (Array.isArray(s.shaping_phases) && s.shaping_phases.some(p => Number(p.start_stitch_count) === rawStart)));
        // The note goes where the section starts, so not without one.
        const noteAt = ranges.get(index)?.start;
        if (free && wanted && !fitted[fitted.length - 1] && section.new_start_count === undefined && rawStart > 0 && !endsBefore && noteAt !== undefined && noteAt >= 0) {
            const multiple = Number(section.repeat_multiple ?? 1) || 1;
            const start = rescaleCount(pattern.sts, knitter.sts, rawStart, multiple, section.name ?? "", "shaping-start");
            for (const by of [1, -1, 2, -2].filter(by => by % multiple === 0)) {
                section.new_start_count = start + by;
                fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows, lcm(endMultiple, wanted));
                if (fitted[fitted.length - 1]) {
                    notes.push({ offset: noteAt, needed: true, noRetry: true, text: startNote(start, by) });
                    break;
                }
                delete section.new_start_count;
            }
        }
        if (free && wanted && !fitted[fitted.length - 1]) fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows, endMultiple);
        const last = fitted[fitted.length - 1];
        if (last && section.new_stitch_count === undefined) {
            section.new_stitch_count = last.newEnd;
            for (let next = index + 1; following(next) && sections[next]!.new_stitch_count === undefined; next++) {
                sections[next]!.new_stitch_count = last.newEnd;
            }
        }
        const range = ranges.get(index);
        // Each phase is looked for after the one before it, so two phases with
        // the same spacing aren't both found at the first.
        let from = range?.start ?? 0;
        const found = fitted.map(phase => {
            if (!phase) return null;
            const every = findPrintedOffset(phase.printedInterval, "shaping_interval", range, context, from);
            // Plain rounds followed by "these 7 rounds" are the ones between
            // decreases, not a "Knit 6 rounds" before the shaping starts.
            const plains = every === undefined ? findPrintedOffsets(phase.printedInterval - 1, "shaping_plain_rows", range, context, from) : [];
            const repeatAfter = (at: number) => {
                const repeat = findPrintedOffset(phase.printedInterval, "shaping_repeat_rows", range, context, at + 1);
                return repeat !== undefined && repeat - at <= REPEAT_REACH ? repeat : undefined;
            };
            // The one nearest its "these 7 rounds". With none, which "Work 6
            // rounds" is meant can't be told (even rounds before a crown, say),
            // so none is stamped and a note gives the spacing.
            const withRepeat = plains.filter(at => repeatAfter(at) !== undefined);
            const plain = withRepeat.length ? withRepeat.reduce((best, at) => repeatAfter(at)! - at < repeatAfter(best)! - best ? at : best) : undefined;
            const repeat = plain !== undefined ? repeatAfter(plain) : undefined;
            let times = findPrintedOffset(phase.printedCount, "shaping_event_count", range, context, from);
            // A count of every round, when the page says "7 more times" or "a
            // further 7 times" after the one round written out: the 7 is
            // stamped instead.
            const more = times === undefined && phase.unstated === 0
                ? findPrintedOffsets(phase.printedCount - 1, "shaping_event_count", range, context, from)
                    .find(at => /^[\s)\]]*(?:more|additional|further|extra)\s/i.test(context.patternText.slice(context.slots.get(at)?.listEnd ?? at + String(phase.printedCount - 1).length))
                        || /\b(?:more|additional|further|extra)\s*$/i.test(context.patternText.slice(Math.max(0, (context.slots.get(at)?.listStart ?? at) - 20), context.slots.get(at)?.listStart ?? at)))
                : undefined;
            times ??= more;
            const at = every ?? plain;
            if (at !== undefined) from = at + 1;
            const wording: "every" | "plain" | null = every !== undefined ? "every" : plains.length ? "plain" : null;
            return { every, plain, repeat, times, more, wording };
        });
        section.shaping_wording = found.map(f => f?.wording ?? null);
        section.shaping_offsets = found.map((f): ShapingOffsets => ({ plain: f?.plain, repeat: f?.repeat, more: f?.more }));
        fitted.forEach((phase, phaseIndex) => {
            const f = found[phaseIndex];
            if (!phase || !f || !hasSpacingNote(phase, f.wording, f.plain !== undefined)) return;
            // With neither wording found, the note goes by the count.
            const at = f.every ?? f.plain ?? f.times;
            if (at === undefined) return;
            const printed = f.every !== undefined ? phase.printedInterval : f.plain !== undefined ? phase.printedInterval - 1 : f.more !== undefined ? phase.printedCount - 1 : phase.printedCount;
            const after = context.patternText.slice(context.slots.get(at)?.listEnd ?? at + String(printed).length).slice(0, 20);
            const inRounds = (f.every ?? f.plain) !== undefined
                ? /^(?:st|nd|rd|th)?[\s)\]]*(?:more\s+|plain\s+|even\s+)?(?:rounds?|rnds?)\b/i.test(after)
                : /\b(?:rounds?|rnds?)\b/i.test(context.patternText.slice(range!.start, range!.end));
            const text = spacingNote(phase, inRounds ? "round" : "row", f.wording === "plain");
            // Keeping a yoke's rows doesn't make room for it (see stampPattern).
            if (text) notes.push({ offset: at, needed: true, noRetry: true, text });
        });
    });
    return { sections, notes };
}

// The note for a shaped section started a stitch or two off its count.
export function startNote(start: number, by: number): string {
    const n = Math.abs(by);
    return `${by > 0 ? "Increase" : "Decrease"} ${n} st${n === 1 ? "" : "s"} before you begin this section, from ${start} to ${start + by} sts.`;
}

// Whether a phase's spacing needs a note: two spacings, or one that can't be
// stamped ("every 1st round", "Work 0 rounds", "Work 1 rounds", plain rounds
// that couldn't be told apart from others, or a spacing not found at all).
function hasSpacingNote(phase: FittedPhase, wording: string | null, plainFound: boolean): boolean {
    if (phase.mix) return true;
    if (phase.intervalRows === phase.printedInterval) return false;
    // With the spacing found in neither form, the note is the only place for it.
    return phase.intervalRows === 1 || wording === null || (wording === "plain" && (!plainFound || phase.intervalRows === 2));
}

// "Decrease every 7th row 8 times and every 6th row 3 times, mixed evenly",
// or "Between decreases, work 6 rounds 8 times and 5 rounds 3 times" where the
// page gives the plain rounds; "Decrease every round 8 times" for a single
// spacing that can't be stamped. Counted like the stamped count: a decrease the
// page has already worked isn't in it, so it comes off the spacing used most.
export function spacingNote(phase: FittedPhase, unit: string, asPlain: boolean): string {
    const { longer, shorter } = phase.mix ?? { longer: { interval: phase.intervalRows, times: phase.eventCount }, shorter: { interval: phase.intervalRows, times: 0 } };
    const spacings = longer.times >= shorter.times ? [{ ...longer }, { ...shorter }] : [{ ...shorter }, { ...longer }];
    let left = phase.eventCount - phase.statedCount;
    for (const spacing of spacings) {
        const off = Math.min(left, spacing.times);
        spacing.times -= off;
        left -= off;
    }
    const shown = spacings.filter(spacing => spacing.times > 0).sort((a, b) => b.interval - a.interval);
    // Every one already worked on the page: nothing to say.
    if (!shown.length) return "";
    const verb = phase.decreasing ? "decrease" : "increase";
    const first = phase.eventCount > phase.statedCount ? `After the first ${verb}, ` : "";
    const times = (count: number) => `${count} time${count === 1 ? "" : "s"}`;
    const mixed = shown.length > 1 ? ", mixed evenly" : "";
    // "work 0 rounds" can't be followed, so every row or round is written out.
    const plain = asPlain && shown.every(spacing => spacing.interval > 1);
    const text = plain
        ? `${first}${first ? "w" : `Between ${verb}s, w`}ork ${shown.map(s => `${plural(s.interval - 1, unit)} ${times(s.times)}`).join(" and ")}${mixed}`
        : `${first}${verb} ${shown.map(s => `every ${s.interval === 1 ? "" : ordinal(s.interval) + " "}${unit} ${times(s.times)}`).join(" and ")}${mixed}`;
    return text[0]!.toUpperCase() + text.slice(1);
}

// What's drawn over a number, and how much of the text it covers: "every
// 4th" becomes "every 3rd", not "every 3th", so the ending goes with it. Only
// the right ending for the printed number is one, and never on a stitch count:
// "80st" is 80 stitches.
export function stampedText(str: string, index: number, numberText: string, rescaled: number, type = ""): { text: string; length: number } {
    const ending = /^(?:st|nd|rd|th)\b/i.exec(str.slice(index + numberText.length))?.[0];
    const isStitches = type === "stitches" || type === "heel_stitches" || type === "heel_pickup";
    const suffix = ending && !isStitches && ordinal(Number(numberText)).toLowerCase() === (numberText + ending).toLowerCase() ? ending : undefined;
    return suffix ? { text: ordinal(rescaled), length: numberText.length + suffix.length } : { text: String(rescaled), length: numberText.length };
}

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;

// Where a number is first printed in a section's range, in a spot the stamper
// would accept for that type.
function findPrintedOffset(value: number, type: string, range: Range | undefined, context: MatchContext, from = range?.start ?? 0): number | undefined {
    return findPrintedOffsets(value, type, range, context, from)[0];
}

function findPrintedOffsets(value: number, type: string, range: Range | undefined, context: MatchContext, from = range?.start ?? 0): number[] {
    if (!range || !Number.isFinite(value) || value <= 1) return [];
    const { patternText } = context;
    const numberText = String(value);
    const found: number[] = [];
    for (let at = patternText.indexOf(numberText, Math.max(range.start, from)); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
        if (isAcceptableMatch(context, at, numberText, type)) found.push(at);
    }
    return found;
}

// How far after the plain rounds "Work these 7 rounds" can be.
const REPEAT_REACH = 120;

// Whether a number is printed somewhere in a section's range, in a spot the
// stamper would accept for that type.
function isPrintedInRange(value: number, type: string, range: Range | undefined, context: MatchContext): boolean {
    if (!range || !Number.isFinite(value) || value <= 1) return false;
    const { patternText } = context;
    const numberText = String(value);
    for (let at = patternText.indexOf(numberText, range.start); at !== -1 && at < range.end; at = patternText.indexOf(numberText, at + 1)) {
        if (isAcceptableMatch(context, at, numberText, type)) return true;
    }
    return false;
}

// A target whose new value is already worked out.
function fixedTarget(sections: WorkingSection[], sectionIndex: number, original: number, value: number, type: string) {
    return {
        ptrnCnt: 0,
        knitterCnt: 0,
        numStsPtrn: original,
        repeatMultiple: 1,
        sectionName: sections[sectionIndex]?.name ?? "",
        sectionIndex,
        type,
        precomputedRescaled: value
    };
}

// Every number in a section's range that the stamper would accept for a type.
function printedNumbers(type: string, range: Range | undefined, context: MatchContext): number[] {
    if (!range) return [];
    return [...context.patternText.slice(range.start, range.end).matchAll(/\d+/g)]
        .filter(m => isAcceptableMatch(context, range.start + m.index, m[0], type))
        .map(m => Number(m[0]));
}

// Reads the flap's numbers off the page. The parser gets a turn's numbers
// right but often leaves out the flap's, which have a fixed form: a repeat
// count and the total rows it makes ("Repeat 14 more times for a total of 30
// rows"). Anything not printed that way stays as parsed.
function readFlap(heel: HeelTurn, range: Range | undefined, context: MatchContext): HeelTurn {
    const read = { ...heel };
    if (!printedNumbers("heel_stitches", range, context).includes(heel.heel_stitches - 1)) read.flap_row_stitches = 0;
    else read.flap_row_stitches = heel.heel_stitches - 1;
    const totals = printedNumbers("heel_rows", range, context);
    for (const repeats of printedNumbers("heel_repeat", range, context)) {
        const before = totals.map(total => total - 2 * repeats).find(rows => rows === 0 || rows === 2 || rows === 4);
        if (before === undefined) continue;
        read.flap_repeat_count = repeats;
        read.flap_rows_before_repeat = before;
        break;
    }
    return read;
}

// The flap's own section, when the heel turn's section follows one.
function flapSectionIndex(sections: WorkingSection[], index: number, heel: HeelTurn): number {
    return index > 0 && Number(sections[index - 1]?.stitch_count) === heel.heel_stitches ? index - 1 : index;
}

// The instep is whatever the heel leaves of the round worked before it.
function setHeld(heel: HeelTurn, sections: WorkingSection[], index: number): void {
    const round = sections.slice(0, index).map((s: WorkingSection) => Number(s.stitch_count)).reverse().find(count => count > heel.heel_stitches);
    if (round) heel.held_stitches = round - heel.heel_stitches;
}

// Gets a sock's sections ready to rescale together; other patterns are
// returned as they are. Fills in the flap (see readFlap) and gives every
// section worked on the full round one shared multiple. The round has the same
// count in the cuff, leg, foot and at the end of the gusset, but the parser can
// give each a different multiple, which rescaled one round to both 36 and 35.
export function alignSock(sections: WorkingSection[], ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    const index = sections.findIndex((s: WorkingSection) => s.heel_turns?.length);
    if (index === -1) return sections;
    const parsed = sections[index]?.heel_turns?.[0];
    if (!parsed) return sections;
    let aligned = sections;
    let heel = readFlap(parsed, ranges.get(flapSectionIndex(sections, index, parsed)), context);
    setHeld(heel, aligned, index);
    if (!turnStyle(heel)) {
        // The parser sometimes gives one number from another size. The others
        // say what it should be, but more than one could be the odd one out, so
        // only the fix that's printed on the page counts, and only if one is.
        const center = extraTurnCenter(heel);
        const centerPrinted = center !== null && printedNumbers("heel_row", ranges.get(index), context).includes(center);
        const stitches = extraTurnHeel(heel);
        const flapRanges = [ranges.get(index - 1), ranges.get(index)];
        const stitchesPrinted = stitches !== null && flapRanges.some(range => isPrintedInRange(stitches, "heel_stitches", range, context));
        if (centerPrinted && !stitchesPrinted) heel.turn_center_stitches = center;
        else if (stitchesPrinted && !centerPrinted) {
            aligned = sections.map((s: WorkingSection, i: number) => i === index - 1 && Number(s.stitch_count) === parsed.heel_stitches ? { ...s, stitch_count: stitches } : s);
            const corrected = { ...parsed, heel_stitches: stitches };
            heel = readFlap(corrected, ranges.get(flapSectionIndex(aligned, index, corrected)), context);
            setHeld(heel, aligned, index);
        }
    }
    const filled = aligned.map((s: WorkingSection, i: number) => i === index ? { ...s, heel_turns: [heel] } : s);
    if (!turnStyle(heel)) return filled;

    const roundCount = heel.heel_stitches + heel.held_stitches;
    const atRound = (s: WorkingSection) => Number(s.stitch_count) === roundCount;
    let multiple = Math.max(1, ...filled.slice(0, index).filter(atRound).map((s: WorkingSection) => Number(s.repeat_multiple) || 1));
    // When the instep's half is written out as its own repeat ("k2, *p1, k3;
    // repeat from * to last 2 sts"), the half has to fit whole repeats, so the
    // round needs twice as many. "Work the instep in pattern" doesn't.
    const gussetEnd = filled.findIndex((s: WorkingSection, i: number) => i > index && atRound(s));
    const instepWrittenOut = filled.some((_: WorkingSection, i: number) => {
        const range = i > index && i <= gussetEnd ? ranges.get(i) : undefined;
        return range !== undefined && /\brepeat\s+from\s+\*/i.test(context.patternText.slice(range.start, range.end));
    });
    if (instepWrittenOut && heel.held_stitches === heel.heel_stitches && heel.held_stitches % multiple === 0) multiple *= 2;
    return filled.map((s: WorkingSection) => atRound(s) ? { ...s, repeat_multiple: multiple } : s);
}

// "Repeat rounds 1-4 an additional 15 times": the rounds in the block, and how
// many more times it's worked.
const ROUND_REPEAT_REGEX = /\brepeat\s+(?:rounds?|rnds?)\s+(\d+)\s*(?:-|–|&|and|to)\s*(\d+)\s+(?:(?:an\s+additional|another)\s+(\d+)|(\d+)\s+more)\s+times\b/gi;

// The most extra stitches a gusset is likely to pick up on each side.
const MAX_EXTRA_PICKUP = 4;

// The stamp targets for a sock's heel turn, the flap before it when that has
// its own section, the gusset sections after it, and round repeats in the cuff
// and leg (see heelTurn.ts). Empty if the heel can't be worked out, which
// leaves it as printed: one new number among the old ones is worse than none.
export function buildHeelTargets(sections: WorkingSection[], index: number, pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext): Target[] {
    const heel: HeelTurn | undefined = sections[index]?.heel_turns?.[0];
    if (!heel || sections.findIndex((s: WorkingSection) => s.heel_turns?.length && turnStyle(s.heel_turns[0]!)) !== index) return [];

    // The round the flap is split from, so the heel agrees with the count
    // stamped there.
    const roundCount = heel.heel_stitches + heel.held_stitches;
    const round = sections.slice(0, index).reverse().find((s: WorkingSection) => Number(s.stitch_count) === roundCount);
    if (!round) return [];
    const multiple = Number(round.repeat_multiple ?? 1) || 1;
    const newRound = round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, roundCount, multiple, round.name ?? "", "stitches");
    const rescaled = rescaleHeelTurn(heel, newRound, multiple, pattern, knitter);
    if (!rescaled) return [];

    const isExtra = turnStyle(heel) === "extra";
    const stitchFields = ["heel_stitches", "held_stitches", "flap_row_stitches", "turn_first_knit", "stitches_remaining"] as const;
    const heelPairs = uniquePairs([
        ...stitchFields.map((field): [number, number] => [heel[field], rescaled[field]]),
        isExtra ? [unworkedStitches(heel), unworkedStitches(rescaled)] : [heel.turn_center_stitches, rescaled.turn_center_stitches],
    ]);
    if (!heelPairs) return [];

    const targets: Target[] = [];
    for (const i of new Set([flapSectionIndex(sections, index, heel), index])) {
        targets.push(
            ...heelPairs.map(([from, to]) => fixedTarget(sections, i, from, to, "heel_stitches")),
            fixedTarget(sections, i, heel.flap_repeat_count, rescaled.flap_repeat_count, "heel_repeat"),
            fixedTarget(sections, i, flapRows(heel), flapRows(rescaled), "heel_rows")
        );
    }
    if (isExtra) {
        // "Work rows 3-4 a total of 5 times".
        if (turnRepeats(heel) !== heel.flap_repeat_count) {
            targets.push(fixedTarget(sections, index, turnRepeats(heel), turnRepeats(rescaled), "heel_repeat"));
        }
        // Each short row's center is one stitch wider than the last. Patterns
        // that write them out stop by row 6.
        for (let row = 0; row < 5; row++) {
            targets.push(fixedTarget(sections, index, heel.turn_center_stitches + row, rescaled.turn_center_stitches + row, "heel_row"));
        }
    }

    sections.slice(0, index).forEach((section: WorkingSection, i: number) => {
        const range = ranges.get(i);
        if (!range || Number(section.stitch_count) !== roundCount || section.shaping_phases?.length) return;
        for (const m of context.patternText.slice(range.start, range.end).matchAll(ROUND_REPEAT_REGEX)) {
            const blockRounds = Number(m[2]) - Number(m[1]) + 1;
            const more = Number(m[3] ?? m[4]);
            if (blockRounds < 1) continue;
            const newMore = Math.round((more + 1) * knitter.rows / pattern.rows) - 1;
            if (newMore >= 0) targets.push({ ...fixedTarget(sections, i, more, newMore, "shaping_event_count"), canBeZero: true });
        }
    });

    // The gusset's round starts at the middle of the sole, and the foot's at its
    // side: half the sole away, or the smaller half if it's odd, since the
    // bigger one is worked before the gusset's marker. Not a "heel_" type, which
    // would replace the foot's other targets.
    for (let i = index + 1; i < sections.length; i++) {
        targets.push(fixedTarget(sections, i, Math.floor(heel.heel_stitches / 2), Math.floor(rescaled.heel_stitches / 2), "round_shift"));
    }

    // The gusset runs from the section after the heel through the one whose
    // decreases bring the round back to its original count.
    const gussetEnd = sections.findIndex((s: WorkingSection, i: number) => i > index && Number(s.stitch_count) === roundCount);
    const gussetStart = index + 1;
    if (gussetEnd === -1) return targets;
    const isPrinted = (value: number, type: string) => {
        for (let i = gussetStart; i <= gussetEnd; i++) {
            if (isPrintedInRange(value, type, ranges.get(i), context)) return true;
        }
        return false;
    };
    const printedTotal = Number(sections[gussetStart]?.stitch_count);
    for (let extra = 0; extra <= MAX_EXTRA_PICKUP; extra++) {
        const original = gussetFromHeel(heel, extra);
        const replacement = gussetFromHeel(rescaled, extra);
        if (!original || !replacement || !isPrinted(original.pickup, "heel_pickup")) continue;
        // Besides the pick-up count itself, either the total or both halves
        // of the round have to agree. The total alone isn't required, since
        // printed totals can be wrong: Atherley's two largest sizes say 86
        // and 90 where their own parts add up to 90 and 94.
        const halvesAgree = isPrinted(original.round_start_to_instep, "heel_stitches") && isPrinted(original.instep_to_round_end, "heel_stitches");
        if (!isPrinted(original.total, "heel_stitches") && !halvesAgree) continue;

        const { pickup, pickup_slipped, ...counts } = original;
        const keys = (Object.keys(counts) as Array<keyof typeof counts>)
            // An even heel has two equal halves, which an odd new one can't
            // match. The half worked to reach the center is the printed one.
            .filter(key => original.heel_to_center !== original.heel_after_center || (key !== "heel_after_center" && key !== "round_start_to_instep"));
        const pickups = uniquePairs([[pickup, replacement.pickup], [pickup_slipped, replacement.pickup_slipped]]);
        const pairs = uniquePairs([
            ...keys.map((key): [number, number] => [original[key], replacement[key]]),
            ...(halvesAgree && printedTotal !== roundCount ? [[printedTotal, replacement.total] as [number, number]] : []),
        ]);
        if (!pickups || !pairs) break;
        // Two stitches go in every second round.
        const decreases = (original.total - original.round) / 2;
        const newDecreases = (replacement.total - replacement.round) / 2;
        for (let i = gussetStart; i <= gussetEnd; i++) {
            targets.push(
                ...pickups.map(([from, to]) => fixedTarget(sections, i, from, to, "heel_pickup")),
                ...pairs.map(([from, to]) => fixedTarget(sections, i, from, to, "heel_stitches"))
            );
            if (Number.isInteger(decreases) && Number.isInteger(newDecreases)) {
                targets.push(
                    fixedTarget(sections, i, decreases, newDecreases, "heel_repeat"),
                    fixedTarget(sections, i, decreases * 2, newDecreases * 2, "heel_rows")
                );
            }
        }
        break;
    }
    return targets;
}

// "Knit 3 (3) 4 (4), CO 10 (11) 12 (14) Sts, Knit 28 (34) 40 (44), CO ...", and
// the later "Knit 25 (29) 34 (38), CO 4" for a hole every size makes the same.
const SIZE_LIST = String.raw`(\d+(?:[\s,()]+\d+)+\)?)`;
const ARM_HOLE_ROUND_REGEX = new RegExp(String.raw`\b(?:knit|k)\s*${SIZE_LIST},?\s*CO\s*${SIZE_LIST}\s*sts,?\s*(?:knit|k)\s*${SIZE_LIST},?\s*CO\s*${SIZE_LIST}\s*sts,?\s*(?:knit|k)\s*${SIZE_LIST}`, "di");
const CENTER_HOLE_REGEX = new RegExp(String.raw`\b(?:knit|k)\s*${SIZE_LIST},?\s*CO\s*(\d+)(?!\s*[\d(])`, "di");

// The stamp targets for a section's arm holes (see armHoles.ts). Empty for any
// other section, or if the printed numbers don't add up to its round.
export function buildArmHoleTargets(sections: WorkingSection[], index: number, patternSts: number, knitterSts: number, ranges: SectionRanges, context: MatchContext): Target[] {
    const section = sections[index];
    const range = ranges.get(index);
    if (!section || !range) return [];
    const text = context.patternText.slice(range.start, range.end);
    // The knitter's size in each of a match's size lists.
    const read = (match: RegExpExecArray, group: number): number => {
        const [start, end] = match.indices![group]!;
        return printedNumbers("arm_hole", { start: range.start + start, end: range.start + end }, context)[0] ?? 0;
    };

    const holeRound = ARM_HOLE_ROUND_REGEX.exec(text);
    if (!holeRound) return [];
    const [side, hole, back, secondHole, secondSide] = [1, 2, 3, 4, 5].map(group => read(holeRound, group)) as [number, number, number, number, number];
    const original = { round: Number(section.stitch_count), side, hole, back };
    if (!addsUp(original) || secondHole !== hole || secondSide !== side) return [];
    const newRound = section.new_stitch_count ?? rescaleCount(patternSts, knitterSts, original.round, Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "stitches");
    const rescaled = rescaleArmHoles(original, newRound, patternSts, knitterSts);
    if (!rescaled) return [];

    const pairs: Array<[number, number]> = [
        [original.side, rescaled.side],
        [original.hole, rescaled.hole],
        [original.back, rescaled.back],
        [knitBeforeFirstHole(original), knitBeforeFirstHole(rescaled)],
        [lastStitchesBeforeSecondHole(original), lastStitchesBeforeSecondHole(rescaled)],
    ];
    const centerHole = CENTER_HOLE_REGEX.exec(text.slice(holeRound.index + holeRound[0].length));
    if (centerHole) {
        const width = Number(centerHole[2]);
        const before = knitToCenterHole(original.round, width);
        const newBefore = knitToCenterHole(newRound, width);
        // Bound off one stitch sooner, for the increase beside it.
        if (!isPrintedInRange(before, "arm_hole", range, context) || newBefore < 2) return [];
        pairs.push([before, newBefore], [before - 1, newBefore - 1]);
    }
    return (uniquePairs(pairs) ?? []).map(([from, to]) => fixedTarget(sections, index, from, to, "arm_hole"));
}

const RIBBED_EDGES_REGEX = new RegExp(String.raw`\bfirst\s+and\s+last\s+${SIZE_LIST}\s*sts`, "di");
const ROUND_TOTAL_REGEX = /\bwork\s+round\s+(\d+)\s+a\s+total\s+of\s+([\dX\s,()]+?)\s*times\b/dgi;

// Ribbing worked over the first and last stitches of a round and then bound off
// (Edinburgh: 72 less 10 at each end leaves 52), and the flat piece decreased
// from what's left. Works the edge out first, then what it leaves:
// - The rib runs across the start of the round, so an even edge stays even and
//   an odd one odd. Otherwise two knit stitches end up side by side.
// - The flat piece loses two stitches a row, so it ends on a count two at a
//   time can reach, and the sections that share that count share the new one.
export function alignRibbedEdges(sections: WorkingSection[], pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    const aligned = sections.map((s: WorkingSection) => ({ ...s }));
    if (!(pattern.sts > 0 && knitter.sts > 0)) return aligned;
    const rescaled = (s: WorkingSection, multiple = Number(s.repeat_multiple ?? 1) || 1) => rescaleCount(pattern.sts, knitter.sts, Number(s.stitch_count), multiple, s.name ?? "", "stitches");

    for (let i = 1; i < aligned.length; i++) {
        const range = ranges.get(i);
        if (!range) continue;
        const text = context.patternText.slice(range.start, range.end);
        const match = RIBBED_EDGES_REGEX.exec(text);
        if (!match || !/\brib/i.test(text)) continue;
        const readList = ([start, end]: [number, number]) => printedNumbers("listed", { start: range.start + start, end: range.start + end }, context)[0] ?? 0;

        const prev = aligned[i - 1]!;
        const curr = aligned[i]!;
        const round = Number(prev.stitch_count);
        const edge = readList(match.indices![1]!);
        const left = round - 2 * edge;
        if (!(edge > 1 && left > 0) || Number(curr.stitch_count) !== left) continue;
        const newRound = prev.new_stitch_count ?? rescaled(prev);
        const newEdge = rescaleCount(pattern.sts, knitter.sts, edge, 2, curr.name ?? "", "edge");
        const newLeft = newRound - 2 * newEdge;
        if (newLeft < 1) continue;

        curr.new_stitch_count = newLeft;
        // The bind-off starts one stitch sooner, for the increase beside it.
        const fixedCounts: Array<[number, number, string]> = [[edge, newEdge, "listed"], [edge + 1, newEdge + 1, "listed"]];
        for (const total of text.matchAll(ROUND_TOTAL_REGEX)) {
            const times = readList(total.indices![2]!);
            const roundsBefore = Number(total[1]) - 1;
            if (!times || !(pattern.rows > 0 && knitter.rows > 0)) continue;
            const newTimes = Math.max(1, Math.round((times + roundsBefore) * knitter.rows / pattern.rows) - roundsBefore);
            fixedCounts.push([times, newTimes, "heel_repeat"]);
        }
        curr.fixed_counts = fixedCounts;

        const next = aligned[i + 1];
        const nextRange = ranges.get(i + 1);
        if (!next || !nextRange || !/\bssk\b[\s\S]*\bk2tog\b/i.test(context.patternText.slice(nextRange.start, nextRange.end))) continue;
        const flat: WorkingSection[] = [];
        for (let j = i + 1; j < aligned.length && Number(aligned[j]!.stitch_count) === Number(next.stitch_count); j++) flat.push(aligned[j]!);
        const largest = Math.max(...flat.map(s => Number(s.repeat_multiple) || 1));
        const newFlat = rescaled(next, largest % 2 === 0 ? largest : largest * 2);
        if (newFlat < newLeft && (newLeft - newFlat) % 2 === 0) flat.forEach(s => { s.new_stitch_count = newFlat; });
    }
    return aligned;
}

// The stamp targets for a sock's toe (see toe.ts): the round it starts from
// split into sole and instep, the count it ends on, whole and per needle, and
// how many more times its decrease round is repeated. Empty for any other
// section, or a toe that can't be worked out.
export function buildToeTargets(sections: WorkingSection[], index: number, pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext): Target[] {
    const ends = toeEnds(sections, index, pattern, knitter);
    if (!ends) return [];
    const { start, end, newStart, newEnd } = ends;

    const pairs: Array<[number, number]> = [[start / 2, newStart / 2], [end / 2, newEnd / 2]];
    const repeats: Array<[number, number]> = [];
    const rounds = toeRounds(start, end);
    const newRounds = toeRounds(newStart, newEnd);
    const printed = printedNumbers("heel_repeat", ranges.get(index), context);
    if (printed.includes(rounds - 1) && newRounds > 1) {
        // One round written out, then "repeat 7 more times".
        repeats.push([rounds - 1, newRounds - 1]);
    } else if (printed.length === 2 && printed[0]! + printed[1]! === rounds && newRounds > 1) {
        // Two rates: "a total of 6 times [36 sts]", then "a further 4 times".
        // The rounds are shared out in the same proportion.
        const first = Math.min(newRounds - 1, Math.max(1, Math.round(newRounds * printed[0]! / rounds)));
        repeats.push([printed[0]!, first], [printed[1]!, newRounds - first]);
        pairs.push([start - (start - end) * printed[0]! / rounds, newStart - (newStart - newEnd) * first / newRounds]);
    }
    return [
        fixedTarget(sections, index, end, newEnd, "stitches"),
        ...(uniquePairs([[end, newEnd], ...pairs]) ?? []).filter(([original]) => original !== end).map(([original, value]) => fixedTarget(sections, index, original, value, "heel_stitches")),
        ...(uniquePairs(repeats) ?? []).map(([original, value]) => fixedTarget(sections, index, original, value, "heel_repeat"))
    ];
}

// Where a toe worked down from the round before it starts and ends, before
// and after; null for any other section, a toe-up toe (nothing before it to
// start from) or a toe that can't be worked out.
function toeEnds(sections: WorkingSection[], index: number, pattern: Gauge, knitter: Gauge): { start: number; end: number; newStart: number; newEnd: number } | null {
    const section = sections[index];
    if (!section || !/\btoe\b/i.test(section.name ?? "")) return null;
    const round = sections.slice(0, index).reverse().find((s: WorkingSection) => Number(s.stitch_count) > 0);
    if (!round) return null;
    const start = Number(round.stitch_count);
    const end = Number(section.stitch_count);
    const newStart = round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, start, Number(round.repeat_multiple ?? 1) || 1, round.name ?? "", "stitches");
    const newEnd = rescaleToeEnd(start, end, newStart, pattern.sts, knitter.sts);
    return newEnd === null ? null : { start, end, newStart, newEnd };
}

// Numbers are found on the page by value, so two that print the same but
// rescale differently can't be told apart. Null if there are any.
function uniquePairs(pairs: Array<[number, number]>): Array<[number, number]> | null {
    const byOriginal = new Map<number, number>();
    for (const [original, value] of pairs) {
        const known = byOriginal.get(original);
        if (known !== undefined && known !== value) return null;
        byOriginal.set(original, value);
    }
    return [...byOriginal];
}

// Flattens every page's text into one string (patternText) for the LLM to
// read, while recording each text item's character offset into that
// flattened string (pageTextInfoArrays). The offsets are what let a later
// matching pass scope a number match to the correct section, even though
// sections and text items are tracked completely separately. Shared by
// stampPattern and the fine-tuning dataset builder
// (scripts/build_finetune_dataset.mjs), which doesn't stamp anything.
export async function extractPatternText(pdfBuffer: Buffer): Promise<{ patternText: string; pageTextInfoArrays: TextItemInfo[][]; pdf: PDFDocumentProxy }> {
    const require = createRequire(import.meta.url);
    const pdfjsDistPath = require.resolve("pdfjs-dist");
    const fontDataPath = path.join(path.resolve(pdfjsDistPath, "../../standard_fonts"), "/");
    const cmapPath = path.join(path.resolve(pdfjsDistPath, "../../cmaps"), "/");

    const uint8Array = new Uint8Array(pdfBuffer);
    const pdf = await getDocument({ data: uint8Array, standardFontDataUrl: fontDataPath, cMapUrl: cmapPath }).promise;

    let patternText = "";
    const pageTextInfoArrays: TextItemInfo[][] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const viewportHeight = page.getViewport({ scale: 1 }).height;
        const marginBand = viewportHeight * 0.08;

        let pageText = "";
        const pageItemInfos: TextItemInfo[] = [];
        const pageStartOffset = patternText.length;
        let prevEnd: number | null = null;
        let prevY: number | null = null;

        textContent.items.forEach((item: TextItem | TextMarkedContent) => {
            // pageItemInfos is later indexed positionally by idx against a
            // *second*, independently-fetched textContent.items array (the
            // stamping pass in stampPattern
            // re-fetches each page's text content rather than reusing this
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
                pageItemInfos.push({ text: "", offset: -1, y: 0 });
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
                pageItemInfos.push({ text: str, offset: -1, y: y ?? 0 });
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
            pageItemInfos.push({ text: str, offset, y: y ?? 0 });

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
// so saved parses, the accuracy score and the fine-tuning data all follow
// the rule. Safe to apply more than once.
export function keepOnlyPrintedRowCounts<T extends ParseInput>(parsed: T, patternText: string, preferredSize: string = "3"): T {
    const sections = parsed.sections.sections;
    const ranges = computeSectionRanges(patternText, sections);
    const context = buildMatchContext(patternText, preferredSize);
    return {
        ...parsed,
        sections: {
            ...parsed.sections,
            sections: sections.map((s: WorkingSection, i: number) => isPrintedInRange(Number(s.row_count), "rows", ranges.get(i), context) ? s : { ...s, row_count: 0 }),
        },
    };
}

function prepareParse(parsed: unknown, patternText: string, preferredSize: string) {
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
// that can be read. Doesn't call the LLM.
export async function readPatternSizes(pdfBuffer: Buffer): Promise<string[] | null> {
    const { patternText } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    return sizesToChooseFrom(patternText, "");
}

// Checks the size before the pattern is sent to the LLM, so a wrong one is
// quick to fix. Passes when the pattern has no size list to check against.
export async function checkPreferredSize(pdfBuffer: Buffer, preferredSize: string): Promise<void> {
    const { patternText } = await extractPatternText(pdfBuffer);
    const sizes = sizesToChooseFrom(patternText, preferredSize);
    if (sizes) throw new UnknownSizeError(sizes);
}

// Where a target's number is in a text item, or -1. One with a known offset is
// only ever there; the rest are searched for within their section.
function findTargetIndex(target: Target, str: string, itemOffset: number, ranges: SectionRanges, context: MatchContext): number {
    const numberText = String(target.numStsPtrn);
    if (target.offset !== undefined) {
        const index = target.offset - itemOffset;
        return itemOffset >= 0 && index >= 0 && str.startsWith(numberText, index) ? index : -1;
    }
    const range = ranges.get(target.sectionIndex);
    // A start of -1 is a section that wasn't found, whose range would otherwise
    // take in the introduction and materials.
    if (!range || range.start < 0 || !(itemOffset >= range.start && itemOffset < range.end)) return -1;
    return findAcceptableNumberIndex(str, itemOffset, numberText, target.type, context);
}

interface ItemStamp {
    target: Target;
    index: number;
    rescaled: number;
}

// The new numbers for one text item, at most one per place. A section's plain
// stitch and row counts are only a guess at which number is meant, so anything
// worked out for that number in particular (arm holes, shaping, a yoke) wins.
export function findItemStamps(targets: Target[], str: string, itemOffset: number, ranges: SectionRanges, context: MatchContext): ItemStamp[] {
    const isPlainCount = (target: Target) => target.type === "stitches" || target.type === "rows";
    const stamps = new Map<number, ItemStamp>();
    for (const target of [...targets.filter(t => !isPlainCount(t)), ...targets.filter(isPlainCount)]) {
        const index = findTargetIndex(target, str, itemOffset, ranges, context);
        if (index === -1 || stamps.has(index)) continue;
        // Shaping targets carry a precomputed value from fitSectionShaping() (it
        // depends on the section's own rescaled start/end stitch counts and row
        // count, not a flat ptrnCnt/knitterCnt ratio), as do the parts worked
        // out together; the rest go through rescaleCount().
        const rescaled = target.precomputedRescaled !== undefined
            ? target.precomputedRescaled
            : rescaleCount(target.ptrnCnt, target.knitterCnt, target.numStsPtrn, target.repeatMultiple, target.sectionName, target.type);
        // 0 means it couldn't be worked out, e.g. with no row gauge, unless
        // it's how many more times to repeat a round already worked once, or
        // was worked out as 0 for this number in particular.
        const isZeroMore = rescaled === 0 && target.canBeZero && (target.type === "placed" || isMoreTimes(context, itemOffset + index, String(target.numStsPtrn)));
        if (!(rescaled > 0 && Number.isFinite(rescaled)) && !isZeroMore) continue;
        stamps.set(index, { target, index, rescaled });
    }
    return [...stamps.values()];
}

// One piece of text in the PDF: where it starts in the pattern's text, or -1 if
// it isn't in it, and its baseline on the page.
interface TextItemInfo {
    text: string;
    offset: number;
    y: number;
}

// The text items a word is printed across, which can be more than one ("nine" +
// "teen"). Null unless they cover it all on one line of one page.
export function findWordItems(items: TextItemInfo[], offset: number, length: number): number[] | null {
    const found = items.flatMap((item, i) => item.offset >= 0 && item.offset < offset + length && item.offset + item.text.length > offset ? [i] : []);
    let covered = offset;
    for (const i of found) {
        const item = items[i]!;
        if (item.offset > covered || Math.abs(item.y - items[found[0]!]!.y) > 0.5) return null;
        covered = item.offset + item.text.length;
    }
    return found.length > 0 && covered >= offset + length ? found : null;
}

// Every adjustment that makes one section's numbers agree with another's. Later
// ones build on the counts earlier ones settle.
function alignSections(patternResults: ParseInput, knitterGaugeSts: number, knitterGaugeRow: number, ranges: SectionRanges, context: MatchContext, textItems: TextItemInfo[][]): { sectionList: WorkingSection[]; placedTargets: PlacedTarget[]; extraLetters: number[]; notes: YokeNote[]; settled: Range[]; leftAsPrinted: number[] } {
    const pattern = { sts: Number(patternResults.stitches_per_4in || 0), rows: Number(patternResults.rows_per_4in || 0) };
    const knitter = { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) };
    // A toe-up sock is read here rather than in findYoke(): it isn't a yoke.
    const yoke = findYoke(context, patternResults.sections.sections.map((s: WorkingSection) => Number(s.stitch_count)), pattern, knitter) ?? readToeUpSock(context, pattern, knitter);
    // The whole size list goes with each number: in "2 (3, 3, 4)" the other 3 is
    // another size's.
    const takenLists = new Set(yoke?.placed.map(count => context.slots.get(count.offset)?.listStart));
    context.taken = new Set([...context.slots].filter(([, slot]) => takenLists.has(slot.listStart)).map(([offset]) => offset));
    for (const { start, end } of yoke?.settled ?? []) {
        for (const m of context.patternText.slice(start, end).matchAll(/\d+/g)) context.taken.add(start + m.index);
    }
    const sectionAt = (offset: number) => [...ranges].find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const spelled = findSpelledRepeats(context.patternText, pattern, knitter).map((repeat, i, all) => {
        // Later mentions of the total, up to the next repeat.
        const end = Math.min(ranges.get(sectionAt(repeat.offset) ?? -1)?.end ?? 0, all[i + 1]?.offset ?? Infinity);
        return { ...repeat, mentions: findTotalMentions(repeat.total, end, context) };
    }).filter(({ offset, repeatsFrom, word, total, extraS, mentions, canChange }) => {
        const index = sectionAt(offset) ?? -1;
        // The rounds it repeats have to be in the same section.
        const section = repeatsFrom >= (ranges.get(index)?.start ?? Infinity) ? patternResults.sections.sections[index] : undefined;
        const printed = numberAt(context.patternText, word.offset);
        const itemsAt = (at: number, length: number) => textItems.map(items => findWordItems(items, at, length)).find(found => found)?.length ?? 0;
        // A number can be in two pieces of text, but has to be all on one line.
        const onPage = printed !== undefined && itemsAt(word.offset, printed.length) > 0 && itemsAt(total.offset, String(total.from).length) > 0
            && (extraS === undefined || itemsAt(extraS, 1) > 0)
            && mentions.every(at => itemsAt(at, String(total.from).length) > 0);
        if (canChange && onPage && section && !section.shaping_phases?.length && !section.heel_turns?.length && !/\bheel\b/i.test(section.name ?? "")) return true;
        // Nothing else may change the total either.
        for (const at of [total.offset, ...mentions]) context.taken!.add(at);
        return false;
    });
    const sections = patternResults.sections.sections.map((s: WorkingSection, i: number) => {
        const count = yoke?.counts.get(Number(s.stitch_count));
        const within = yoke?.countsWithin;
        const range = ranges.get(i);
        if (count === undefined) return s;
        if (within && range) {
            if (range.end <= within.start || range.start >= within.end) return s;
            // Its count isn't for a piece after this one, either.
            ranges.set(i, { ...range, end: Math.min(range.end, within.end) });
        }
        return { ...s, new_stitch_count: count };
    }).map((s: WorkingSection, i: number) => ({ ...s, row_repeat_multiple: checkRowMultiple(Number(s.row_count), Number(s.row_repeat_multiple ?? 1) || 1, ranges.get(i), context) }));
    // Lists of parts and their mentions, without the numbers the yoke, a cuff
    // panel or a spelled repeat takes.
    const notParts = new Set([
        ...(yoke?.placed ?? []).map(({ offset }) => offset),
        ...cuffPanelOffsets(context),
        ...spelled.flatMap(({ word, total, mentions }) => [word.offset, total.offset, ...mentions]),
    ]);
    const partRuns = settlePartTotals(context, sections, ranges, pattern, knitter, notParts);
    const sock = keepPanelRoundsEven(alignSock(sections, ranges, context), context);
    // A yoke the underarms split in equal parts ends on a count that splits so.
    const shaped = alignShapingEnds(alignRibbedEdges(alignShaping(sock, pattern.sts, knitter.sts, ranges, context), pattern, knitter, ranges, context), pattern, knitter, ranges, context, underarmEndMultiples(context, sock, ranges, notParts));
    const sectionList = shaped.sections;
    // The cast-on's own section, if the parse has it on the right round.
    const castOnSection = (castOn: Printed) => {
        const own = sectionList[sectionAt(castOn.offset) ?? -1];
        return Number(own?.stitch_count) === castOn.value ? own : undefined;
    };
    const panel = findCuffPanel(context, castOn => {
        // Or if the parse has that wrong, another that's worked on the same round.
        const round = castOnSection(castOn) ?? sectionList.find((s: WorkingSection) => Number(s?.stitch_count) === castOn.value);
        return round && (round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, castOn.value, Number(round.repeat_multiple ?? 1) || 1, round.name ?? "", "stitches"));
    });
    // The heel can have the same numbers, and a range that covers the cuff, so
    // the panel's are taken and named after the cuff, not whatever range they're in.
    const panelNames = new Map(panel.map(({ offset, castOn }) => [offset, castOnSection(castOn)?.name || "cuff"]));
    for (const offset of panelNames.keys()) context.taken!.add(offset);
    // How a total is split between the yoke's parts, and the parts' later mentions.
    // The underarms where the sleeves are split off, and the sleeves' held
    // count, which the part lists then split around.
    const sleeveStart = (index: number) => {
        const section = sectionList[index];
        const phase = section?.shaping_phases?.[0];
        if (!phase || !fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows)[0]) return undefined;
        return section.new_start_count ?? rescaleCount(pattern.sts, knitter.sts, Number(phase.start_stitch_count), Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "shaping-start");
    };
    const underarms = alignUnderarms(context, sectionList, ranges, pattern, knitter, partRuns, sleeveStart, notParts);
    // What only the underarms settle isn't the part lists' to stamp again.
    const takeRanges = (list: { start: number; end: number }[]) => {
        for (const { start, end } of list) {
            for (const m of context.patternText.slice(start, end).matchAll(/\d+/g)) context.taken!.add(start + m.index);
        }
    };
    takeRanges(underarms.taken);
    const parts = rescalePartCounts(context, sectionList, ranges, pattern, knitter, partRuns, notParts);
    takeRanges([...parts.taken, ...underarms.shared]);
    const partOffsets = new Set(parts.placed.map(({ offset }) => offset));
    const placedTargets: PlacedTarget[] = [...(yoke?.placed ?? []), ...panel, ...parts.placed, ...underarms.placed.filter(({ offset }) => !partOffsets.has(offset)), ...spelled.flatMap(({ word, total, mentions }) => [word, total, ...mentions.map(offset => ({ ...total, offset }))])].map(({ offset, from, to, canBeZero }: PlacedCount) => {
        const index = [...ranges].find(([, range]) => offset >= range.start && offset < range.end)?.[0];
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName: panelNames.get(offset) ?? ((index !== undefined && sectionList[index]?.name) || "yoke"), sectionIndex: index ?? -1, type: "placed", precomputedRescaled: to, offset, canBeZero: canBeZero ?? false };
    });
    return { sectionList, placedTargets, extraLetters: spelled.flatMap(({ extraS }) => extraS ?? []), notes: [...(yoke?.notes ?? []), ...shaped.notes], settled: [...(yoke?.settled ?? []), ...parts.taken, ...underarms.taken, ...underarms.shared], leftAsPrinted: yoke?.leftAsPrinted ?? [] };
}

export async function extractAndStamp(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput) {
    return (await stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parsed)).pdfBytes;
}

// The numbers extractAndStamp draws, without the PDF.
export async function extractStampDiagnostics(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput) {
    return (await stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parsed)).stamps;
}

interface Candidate {
    layout: StampLayout;
    baselineY: number;
    stsRescaled: string;
}

// The stamped PDF, with a list of everything drawn on it for the scripts that
// check the stamps. `keepAllRows` is for a page with no room for a note that
// says to leave some out.
export async function stampPattern(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput, keepAllRows: boolean = false): Promise<StampedPattern> {
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const measureChar = (fontSize: number) => fallbackWidth(text => font.widthOfTextAtSize(text, fontSize));

    const pages = pdfDoc.getPages();
    if (!pages || pages.length === 0) throw new Error("page not found");

    const { patternText, pageTextInfoArrays, pdf } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    }

    const parse = parsed ?? await prompting(patternText, preferredSize);
    const patternResults = prepareParse(structuredClone(parse), patternText, preferredSize);

    const rangeByIndex = computeSectionRanges(patternText, patternResults.sections.sections);
    const matchContext = { ...buildMatchContext(patternText, preferredSize), keepAllRows };
    // alignSections cuts some ranges short, and a missed number still needs its section.
    const fullRanges = [...rangeByIndex];
    const { sectionList, placedTargets, extraLetters, notes, settled, leftAsPrinted } = alignSections(patternResults, knitterGaugeSts, knitterGaugeRow, rangeByIndex, matchContext, pageTextInfoArrays);

    const stamps: StampDiagnostic[] = [];
    const stampedNotes: StampedNote[] = [];

    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
        const page = await pdf.getPage(pageIndex);
        const currentPage = pages[pageIndex - 1];
        if (!currentPage) continue;
        const textContent = await page.getTextContent();

        const stsCnt = patternResults.stitches_per_4in;
        const rowCnt = patternResults.rows_per_4in;
        if (stsCnt === 0 && rowCnt === 0) continue;

        const gaugeInfoSts = sectionList.map((s: WorkingSection, index: number) => ({
            ptrnCnt: Number(stsCnt || 0),
            knitterCnt: Number(knitterGaugeSts || 0),
            numStsPtrn: Number(s.stitch_count ?? 0),
            repeatMultiple: Number(s.repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "stitches",
            precomputedRescaled: s.new_stitch_count
        }));

        const gaugeInfoRows = sectionList.map((s: WorkingSection, index: number) => ({
            ptrnCnt: Number(rowCnt || 0),
            knitterCnt: Number(knitterGaugeRow || 0),
            numStsPtrn: Number(s.row_count ?? 0),
            repeatMultiple: Number(s.row_repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "rows"
        }));

        const gaugeInfoShaping = sectionList.flatMap((s: WorkingSection, index: number) =>
            buildShapingTargets(s, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), Number(rowCnt || 0), Number(knitterGaugeRow || 0))
        );

        // A heel and gusset's own targets replace those sections' other ones.
        const gaugeInfoHeel = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildHeelTargets(sectionList, index, { sts: Number(stsCnt || 0), rows: Number(rowCnt || 0) }, { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) }, rangeByIndex, matchContext)
        );
        const gaugeInfoToe = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildToeTargets(sectionList, index, { sts: Number(stsCnt || 0), rows: Number(rowCnt || 0) }, { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) }, rangeByIndex, matchContext)
        );
        const gaugeInfoArmHoles = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildArmHoleTargets(sectionList, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), rangeByIndex, matchContext)
        );
        const gaugeInfoFixed = sectionList.flatMap((s: WorkingSection, index: number) =>
            (s.fixed_counts ?? []).map(([from, to, type]: [number, number, string]) => fixedTarget(sectionList, index, from, to, type))
        );
        const gaugeInfoArray = [...gaugeInfoSts, ...gaugeInfoRows, ...gaugeInfoShaping]
            .filter((entry: Target) => !sectionList[entry.sectionIndex]?.heel_turns?.length && !gaugeInfoHeel.some((heel: Target) => heel.sectionIndex === entry.sectionIndex && heel.type.startsWith("heel_")))
            // A toe replaces its section's stitch count, and its shaping if the
            // toe's repeats were worked out.
            .filter((entry: Target) => entry.type === "rows" || !gaugeInfoToe.some((toe: Target) => toe.sectionIndex === entry.sectionIndex && (entry.type === "stitches" || toe.type === "heel_repeat")))
            .concat(gaugeInfoHeel, gaugeInfoToe, gaugeInfoArmHoles, gaugeInfoFixed, placedTargets);

        // Drop targets that can't be searched for reliably: a repeat
        // multiple of 0 would divide-by-zero in the rounding step, and a
        // count of 0 or ±1 is too common/ambiguous a token to search for in
        // free-form pattern prose (a section whose real row count is "1"
        // would otherwise match nearly every "1" digit anywhere in its text).
        // One with a known offset isn't searched for, so it can be either.
        // This also naturally drops shaping targets for sections with no
        // periodic shaping (buildShapingTargets() returns [] for an empty
        // shaping_phases array).
        const filteredGaugeInfo = gaugeInfoArray.filter((entry: Target) =>
            entry.repeatMultiple !== 0 &&
            (Math.abs(entry.numStsPtrn) > 1 || entry.offset !== undefined) &&
            !Number.isNaN(entry.numStsPtrn) &&
            entry.sectionName
        );

        if (DEBUG) console.log({ filteredCount: filteredGaugeInfo.length, sample: filteredGaugeInfo.slice(0, 3) });

        const pageItemInfos = pageTextInfoArrays[pageIndex - 1] ?? [];

        // First pass over this page: find every text item that both contains
        // one of our target numbers as a whole number and falls within that
        // number's own section's character range, and work out where its
        // replacement goes. Drawing happens in a second pass.
        const candidates: Candidate[] = [];
        const { widths: glyphWidths, drawn } = await readGlyphs(page);
        const repeats = new Map(spacesDrawn(textContent.items.map(item => "str" in item ? item.str : ""), drawn).map((spaces, i) => [textContent.items[i], spaces]));

        textContent.items.forEach((item: TextItem | TextMarkedContent, idx: number) => {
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

            for (const { target, index: substringIndex, rescaled: stsRescaled } of findItemStamps(filteredGaugeInfo, str, itemInfo.offset, rangeByIndex, matchContext)) {

                // pdfjs's transform matrix gives font size (via the a/b
                // components) and glyph origin (e, f = x, y in PDF
                // coordinate space, which pdf-lib shares).
                const fontSize = Math.hypot(item.transform[0], item.transform[1]) || Math.abs(item.transform[3]) || 10;
                const originalNumberText = String(target.numStsPtrn);
                const { text: drawnText, length: replacedLength } = stampedText(str, substringIndex, originalNumberText, stsRescaled, target.type);
                const layout = layoutStamp(
                    str, substringIndex, substringIndex + replacedLength,
                    characterEdges(item.str, item.width, fontSize, glyphWidths.get(item.fontName), measureChar(fontSize), repeats.get(item)),
                    item.transform[4], item.transform[5], fontSize, font.widthOfTextAtSize(drawnText, fontSize)
                );
                candidates.push({ layout, baselineY: item.transform[5], stsRescaled: drawnText });
                stamps.push({
                    page: pageIndex,
                    text: str,
                    originalNumber: originalNumberText,
                    rescaledNumber: stsRescaled,
                    sectionName: target.sectionName,
                    type: target.type,
                    x: layout.textX + (stampDx || 0),
                    y: item.transform[5],
                    fontSize: layout.fontSize,
                    offset: itemInfo.offset,
                    numberOffset: itemInfo.offset + substringIndex
                });
                if (DEBUG) console.log("STAMP", { page: pageIndex, text: str, original: originalNumberText, rescaled: stsRescaled, ...layout });
            }
        });

        // Numbers placed by offset can be split over two text items ("nine" +
        // "teen", or "7" + "6, 81)"), so they're laid out across both.
        const measureWord = (offset: number, length: number) => {
            const parts = (findWordItems(pageItemInfos, offset, length) ?? []).map(idx => ({ item: textContent.items[idx] as TextItem, start: pageItemInfos[idx]!.offset }));
            const first = parts[0];
            if (!first) return null;
            const fontSize = Math.hypot(first.item.transform[0], first.item.transform[1]) || 10;
            const str = parts.map(p => p.item.str).join("");
            const edges = parts.flatMap(({ item }, i) => {
                const own = characterEdges(item.str, item.width, fontSize, glyphWidths.get(item.fontName), measureChar(fontSize), repeats.get(item));
                return (i === parts.length - 1 ? own : own.slice(0, -1)).map(x => x + item.transform[4] - first.item.transform[4]);
            });
            return { str, edges, fontSize, from: offset - first.start, start: first.start, isSplit: parts.length > 1, x: first.item.transform[4], y: first.item.transform[5] };
        };
        for (const { offset, numStsPtrn, precomputedRescaled, canBeZero, sectionName } of placedTargets) {
            const word = numberAt(patternText, offset);
            if (!word) continue;
            const isDigits = /^\d/.test(word);
            const measured = measureWord(offset, word.length);
            if (!measured) continue;
            // Digits in one piece are already done.
            if (isDigits && (!measured.isSplit || word !== String(numStsPtrn) || !(precomputedRescaled > 0 || canBeZero))) continue;
            const { str, edges, fontSize, from, start, x, y } = measured;
            // A longer word than there's room for goes in as digits.
            const spelled = isDigits ? String(precomputedRescaled) : toNumberWordLike(precomputedRescaled, word);
            const text = font.widthOfTextAtSize(spelled, fontSize) <= 1.2 * (edges[from + word.length]! - edges[from]!) ? spelled : String(precomputedRescaled);
            const layout = layoutStamp(str, from, from + word.length, edges, x, y, fontSize, font.widthOfTextAtSize(text, fontSize));
            // Letters like "y" hang lower than digits do.
            if (!isDigits) {
                layout.cover.y -= 0.06 * fontSize;
                layout.cover.height += 0.06 * fontSize;
            }
            candidates.push({ layout, baselineY: y, stsRescaled: text });
            stamps.push({
                page: pageIndex,
                text: str,
                originalNumber: word,
                rescaledNumber: precomputedRescaled,
                sectionName,
                type: "placed",
                x: layout.textX + (stampDx || 0),
                y,
                fontSize: layout.fontSize,
                offset: start,
                numberOffset: offset
            });
        }
        // The "s" of "times" is covered, with nothing in its place.
        for (const offset of extraLetters) {
            const measured = measureWord(offset, 1);
            if (!measured) continue;
            const { str, edges, fontSize, from, x, y } = measured;
            candidates.push({ layout: layoutStamp(str, from, from + 1, edges, x, y, fontSize, 0), baselineY: y, stsRescaled: "" });
        }

        // Second pass: hide every old number, then draw every new one, so a
        // box can't cover a new number beside it. `stampDx` is an optional
        // manual nudge, for cases where the placement is still slightly off.
        for (const { layout } of candidates) {
            currentPage.drawRectangle({ ...layout.cover, color: rgb(1, 1, 1) });
        }
        for (const { layout, baselineY, stsRescaled } of candidates) {
            currentPage.drawText(String(stsRescaled), { x: layout.textX + (stampDx || 0), y: baselineY, size: layout.fontSize, font, color: rgb(1, 0, 0) });
        }

        const textBoxes = textContent.items.map(item => {
            const hasStr = "str" in item;
            return {
                x: hasStr ? item.transform?.[4] ?? 0 : 0,
                y: hasStr ? item.transform?.[5] ?? 0 : 0,
                width: hasStr && item.str.trim() ? item.width : 0,
                size: hasStr ? Math.hypot(item.transform?.[0] ?? 0, item.transform?.[1] ?? 0) || 10 : 10
            };
        });
        for (const note of notes) {
            const index = textContent.items.findIndex((item, i) => {
                const start = pageItemInfos[i]?.offset ?? -1;
                return "str" in item && start >= 0 && note.offset >= start && note.offset < start + item.str.length;
            });
            const anchor = textBoxes[index];
            if (!anchor) continue;
            const size = Math.max(7, 0.9 * anchor.size);
            const width = font.widthOfTextAtSize(note.text, size);
            const edges = currentPage.getCropBox();
            const spot = placeNote(anchor, textBoxes, width, size)
                ?? (note.needed ? placeInMargin(textBoxes, width, size, edges.y, edges.y + edges.height) : null);
            if (!spot) continue;
            currentPage.drawText(note.text, { ...spot, size, font, color: rgb(1, 0, 0) });
            stampedNotes.push({ page: pageIndex, text: note.text, offset: note.offset });
            // So the next note by the same number goes somewhere else.
            textBoxes.push({ ...spot, width, size });
        }
    }

    const isMissingNote = notes.some(note => note.needed && !note.noRetry && !stampedNotes.some(stamped => stamped.offset === note.offset && stamped.text === note.text));
    if (isMissingNote && !keepAllRows) return stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, patternResults, true);
    // In a stretch that was worked out as a whole, a number that isn't placed was
    // left alone on purpose, unless it didn't add up. One that was placed should
    // have been stamped.
    const placedOffsets = new Set(placedTargets.map((target: Target) => target.offset));
    const isKept = (offset: number) => !placedOffsets.has(offset) && !leftAsPrinted.includes(offset) && settled.some(({ start, end }) => offset >= start && offset < end);
    const patternGauge = { sts: Number(patternResults.stitches_per_4in), rows: Number(patternResults.rows_per_4in) };
    const knitterGauge = { sts: knitterGaugeSts, rows: knitterGaugeRow };
    const missed = findMissedNumbers(matchContext, new Set(stamps.map(stamp => stamp.numberOffset)), patternGauge, knitterGauge, isKept)
        ?.map(number => {
            const section = sectionList[fullRanges.find(([, range]) => range.start >= 0 && number.offset >= range.start && number.offset < range.end)?.[0] ?? -1];
            return {
                ...number,
                suggestion: keepSuggestion(number, section),
                page: pageTextInfoArrays.findLastIndex(items => items.some(item => item.offset >= 0 && item.offset <= number.offset)) + 1,
                sectionName: section?.name ?? ""
            };
        }) ?? null;
    const words = wordsAround(matchContext);
    const changes = [...new Map(stamps.map(stamp => [stamp.numberOffset, stamp])).values()]
        .sort((a, b) => a.numberOffset - b.numberOffset)
        .map(({ sectionName, page, originalNumber, rescaledNumber, numberOffset }) => {
            const { text, textIndex } = words(numberOffset, originalNumber);
            return { section: sectionName, page, was: originalNumber, now: String(rescaledNumber), words: text, at: textIndex };
        });
    return { pdfBytes: await pdfDoc.save(), stamps, notes: stampedNotes, missed, changes };
}
