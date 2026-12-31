import type { SectionRanges, WorkingSection } from "../types.js";
import type { PageTops } from "./pdfText.js";
import type { MatchContext } from "../rules/matchRules.js";
import { findPrintedOffset } from "./printedNumbers.js";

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
// a word that needs an object. Every heading match across the sample patterns is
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
// seen across the sample patterns: double spaces collapsed ("44, 52,  60"),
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

const CONTINUED_REGEX = /^\s*\(?\s*(?:cont(?:['’]d|\.|inued\b))/i;

// Where a section's heading starts, searching only within [from, to): the
// last match that reads as a heading, since the heading sits closest above
// the section's own text, or else the last match of any kind. A "CONT'D"
// heading only carries an earlier one on, so with `preferOriginal` that one is
// taken if it's there.
function findHeadingBefore(patternText: string, name: string, from: number, to: number, preferOriginal: boolean): { start: number; end: number } | null {
    const pattern = headingPattern(name);
    if (!pattern || to <= from) return null;
    let last: { start: number; end: number } | null = null;
    let lastHeading: { start: number; end: number } | null = null;
    pattern.lastIndex = from;
    for (let m = pattern.exec(patternText); m && m.index + m[0].length <= to; m = pattern.exec(patternText)) {
        last = { start: m.index, end: m.index + m[0].length };
        const carriedOn = preferOriginal && CONTINUED_REGEX.test(patternText.slice(last.end, last.end + 14));
        if (looksLikeHeading(patternText, name, last.start, last.end) && !(carriedOn && lastHeading)) lastHeading = last;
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
//
// With `pageTops`, a heading at the top of its page covers the whole page, and
// a "CONT'D" heading gives way to the original. That's only used to list
// missed numbers: rescaling the numbers this takes in, without the ones that add up to
// them, can leave a page that contradicts itself.
export function computeSectionRanges(patternText: string, sections: WorkingSection[], pageTops?: PageTops): SectionRanges {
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
            // of order (sock E's toe comes before its gusset, in the next
            // column). Its heading is looked for back to the section before it
            // on the page, and has to read as one, since that stretch can
            // mention any part of the pattern.
            const outOfOrder = start < searchCursor;
            const from = outOfOrder ? Math.max(0, ...[...claimedStarts].filter(s => s < start).map(s => s + 1)) : searchCursor;
            const heading = findHeadingBefore(patternText, name, from, start, pageTops !== undefined);
            if (heading && (!outOfOrder || looksLikeHeading(patternText, name, heading.start, heading.end))) {
                // A heading at the top of its page covers the whole page.
                const pageStart = pageTops?.get(heading.start);
                start = pageStart === undefined ? heading.start : Math.max(from, pageStart);
                anchorLength = heading.end - start;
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

// How far above its first heading a section's cast-on can be.
const CAST_ON_REACH = 300;
const CAST_ON_REGEX = /\b(?:[Cc]ast(?:ing)? on|CAST ON|CO)\b/g;

// A pattern can cast on before its first heading ("BEGIN: cast on 294 sts. Hem:
// work in rib"), which leaves the count in no section. A section starts at
// that cast-on if no other section has it and it prints the section's count.
// A section doesn't take it if its repeat doesn't divide by that of another with
// the same count (a ribbed brim placed elsewhere): its rounding wouldn't fit.
export function startAtCastOn(sections: WorkingSection[], ranges: SectionRanges, context: MatchContext): void {
    for (const [index, range] of ranges) {
        const count = Number(sections[index]?.stitch_count);
        if (range.start <= 0) continue;
        const repeat = Number(sections[index]?.repeat_multiple ?? 1) || 1;
        if (sections.some(other => Number(other.stitch_count) === count && repeat % (Number(other.repeat_multiple ?? 1) || 1) !== 0)) continue;
        const from = Math.max(0, range.start - CAST_ON_REACH,
            ...[...ranges.values()].filter(other => other.start >= 0 && other.start < range.start).map(other => other.end));
        if (from >= range.start) continue;
        const above = context.patternText.slice(from, range.start);
        const mentions = [...above.matchAll(CAST_ON_REGEX)];
        // A "cast on" with no number after it ("using the long-tail cast on") only names the method.
        const castOn = mentions.filter((mention, i) => /\d/.test(above.slice(mention.index, mentions[i + 1]?.index))).at(-1);
        if (!castOn) continue;
        const start = from + castOn.index;
        if (findPrintedOffset(count, "stitches", { start, end: range.start }, context) === undefined) continue;
        ranges.set(index, { ...range, start });
        context.sectionStarts = context.sectionStarts?.map(other => other === range.start ? start : other) ?? [];
    }
}
