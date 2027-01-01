// Finds likely stitch/row counts that remain at the pattern's gauge. Size-list
// counts are resolved to the knitter's slot; count-like numbers outside lists
// are flagged for the knitter to check.

import { isOrdinal, isRowLabel, isSizeOrMeasurement, isStitchInstruction, ROW_UNIT_REGEX, STITCH_UNIT_REGEX, WORKED_ROWS_REGEX, knitterSlot, type MatchContext, type PartHeading, type SizeListSlot } from "./matchRules.js";
import type { Gauge } from "../types.js";
import { NUMBER_WORD, readNumber } from "./numberWords.js";
import { findSizeSubsetClauses, type ResolvedSize } from "./resolveSize.js";

export type MissedKind = "stitches" | "rows" | "times" | "other";

export interface MissedNumber {
    // Where the number is in the pattern's text, as printed ("60", or "90-92").
    offset: number;
    original: string;
    kind: MissedKind;
    // The words around it, with each size list cut down to the knitter's number,
    // and where the missed one is in them.
    text: string;
    textIndex: number;
    // A rough count to start from, or null where scaling one number on its own
    // would mislead (see canSuggest).
    suggestion: number | null;
    // The part has a stitch repeat, which the rough count may not fit.
    fitRepeat?: boolean;
    // A count that doesn't usually change with gauge (see usuallyStays).
    same?: boolean;
}

interface OwnNumber {
    offset: number;
    original: string;
    listStart: number;
    listEnd: number;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// "XXL (3XL, 4XL, 5XL, 6XL):" and "Adult sizes:" start a part for some sizes,
// with lists only that long.
export function findPartHeadings(text: string, resolved: ResolvedSize): PartHeading[] {
    const headings: PartHeading[] = [];
    const lower = resolved.labels.map(label => label.toLowerCase());
    // Number sizes ("1 (2) 3") look like any other list, so only names count.
    // Combined sizes ("M/L") count as names.
    if (resolved.labels.every(label => /^[A-Z0-9]*[A-Z]+(?:\/[A-Z0-9]*[A-Z]+)?$/i.test(label) || /\s/.test(label)) && new Set(lower).size === lower.length) {
        const label = `(?:${[...resolved.labels].sort((a, b) => b.length - a.length).map(escapeRegex).join("|")})`;
        for (const match of text.matchAll(new RegExp(String.raw`(?<![\w-])${label}(?:[\s,()]+${label})+\s*\)?(?:\s+only)?\s*[^:.()]{0,25}:`, "gi"))) {
            const named = [...match[0].matchAll(new RegExp(String.raw`(?<![\w-])${label}(?![\w-])`, "gi"))].map(m => lower.indexOf(m[0].toLowerCase()));
            headings.push({ end: match.index + match[0].length, length: named.length, slot: named.indexOf(resolved.position - 1) + 1 });
        }
    }
    // "Sizes - (-) - (-) 5 (6) – (-) only": a place for every size, so it can be
    // read whatever the sizes are called.
    const size = `(?:${[...resolved.labels].sort((a, b) => b.length - a.length).map(escapeRegex).join("|")}|[-–X])`;
    for (const match of text.matchAll(new RegExp(String.raw`\bsizes?:?((?:[\s,()[\]]+${size}(?![\w]))+)[\s)\]]*(?:[-–]\s*)?only\b`, "gi"))) {
        const places = match[1]!.split(/[\s,()[\]]+(?=\S)/).map(place => place.replace(/[\s)\]]+$/, "")).filter(Boolean);
        // The dash before "only" isn't a place.
        if (places.length === resolved.totalSizes + 1 && /^[-–]$/.test(places.at(-1)!)) places.pop();
        if (places.length !== resolved.totalSizes || !places.some(place => /^[-–X]$/.test(place))) continue;
        const named = places.flatMap((place, i) => /^[-–X]$/.test(place) ? [] : [i]);
        headings.push({ end: match.index + match[0].length, length: named.length, slot: named.indexOf(resolved.position - 1) + 1 });
    }
    for (const { headerText, localPosition, subsetSize } of findSizeSubsetClauses(text, resolved)) {
        for (let at = text.indexOf(headerText); at !== -1; at = text.indexOf(headerText, at + 1)) {
            headings.push({ end: at + headerText.length, length: subsetSize, slot: localPosition ?? 0 });
        }
    }
    return headings.sort((a, b) => a.end - b.end);
}

// Labels further apart than this aren't one run of paragraphs.
const MOST_BLOCK_LENGTH = 400;

// The last size's paragraph has no label after it. It ends where it closes the
// way all the others do, with the counts aside: "# sts increased, # sts". The
// number in "k2" or "LL1" is part of the instruction, not a count.
function lastBlockEnd(text: string, at: number, others: string[]): number | null {
    const shapes = others.map(other => other.trim().replace(/[.,;:]+$/, "").replace(/\s+/g, " ").replace(/(?<![A-Za-z\d])\d+/g, "#"));
    let shared = shapes[0]!;
    while (shared && !shapes.every(shape => shape.endsWith(shared))) shared = shared.slice(1);
    const first = shared.indexOf("#");
    const ending = first === -1 ? "" : shared.slice(first);
    // "# sts" alone could be any count after it.
    if ((ending.match(/[a-z]+/gi)?.length ?? 0) < 2) return null;
    const pattern = ending.split("#").map(part => escapeRegex(part).replace(/ /g, String.raw`\s+`)).join(String.raw`\d+`);
    const found = new RegExp(pattern + String.raw`(?!\w)`).exec(text.slice(at, at + MOST_BLOCK_LENGTH));
    // Much longer than the others, and it has run on into what comes after.
    const length = found && found.index + found[0].length;
    return length !== null && length <= 1.5 * Math.max(...others.map(other => other.length)) ? at + length : null;
}

// Some patterns write an instruction out once for each size ("Size 1: ... Size
// 2: ...", "XS: ... S: ..."). The paragraphs for the other sizes aren't the
// knitter's to work out. Only a run with every size in order counts, so nothing
// is hidden on a guess.
function findOtherSizeBlocks(text: string, resolved: ResolvedSize | null): Array<{ start: number; end: number }> {
    if (!resolved || resolved.labels.length < 3) return [];
    const { labels, position } = resolved;
    const hits = labels.flatMap((label, size) => {
        // A number is a size only after "Size": "1:" alone could be anything.
        const before = /^\d/.test(label) ? String.raw`\bSizes?\s+` : String.raw`(?:\bSizes?\s+|(?<![\w/-]))`;
        return [...text.matchAll(new RegExp(before + escapeRegex(label) + String.raw`\s*:`, "g"))].map(match => ({ size, at: match.index }));
    }).sort((a, b) => a.at - b.at);
    const blocks: Array<{ start: number; end: number }> = [];
    for (let i = 0; i + labels.length <= hits.length; i++) {
        const run = hits.slice(i, i + labels.length);
        if (!run.every((hit, k) => hit.size === k && (k === 0 || hit.at - run[k - 1]!.at <= MOST_BLOCK_LENGTH))) continue;
        run.slice(0, -1).forEach(({ at }, k) => {
            if (k !== position - 1) blocks.push({ start: at, end: run[k + 1]!.at });
        });
        // The last one stays unless its end is clear.
        const last = run.at(-1)!.at;
        const end = position === labels.length ? null
            : lastBlockEnd(text, last, run.slice(0, -1).map((hit, k) => text.slice(hit.at, run[k + 1]!.at).replace(/^[^:]*:/, "")));
        if (end !== null) blocks.push({ start: last, end });
        i += labels.length - 1;
    }
    return blocks;
}

const isWithin = (blocks: Array<{ start: number; end: number }>, offset: number) => blocks.some(({ start, end }) => offset >= start && offset < end);

const RANGE_REGEX = /\d+[-–—]\d+/g;
const RANGE_LIST_REGEX = /(?<![\d–—-])\d+[-–—]\d+(?:[\s,()[\]]+\d+[-–—]\d+)+(?![\d–—-])/g;
const UNLISTED_COUNT_REGEX = /(?<![\d.A-Za-z])\d+(?:\.\d+)?(?:[-–—]\d+(?:\.\d+)?)?(?![\d.])/g;
// "nineteen more times": a repeat count written as a word.
const WORD_REPEAT_REGEX = new RegExp(String.raw`\b${NUMBER_WORD}(?=\s+(?:more|additional|further)\s+(?:ti|\uFFFD)mes?\b)`, "gi");
const isRange = (original: string) => /[-–—]/.test(original);

// The knitter's number in every size list.
function findOwnNumbers(text: string, slots: Map<number, SizeListSlot>, resolved: ResolvedSize, sectionStarts: number[] = []): OwnNumber[] {
    const headings = findPartHeadings(text, resolved);
    const own: OwnNumber[] = [];
    // "90-92 (94-96, 98-100)". With two sizes the middle of one ("92 (94") looks
    // like a size list too, so nothing inside these is read as one.
    const rangeLists = [...text.matchAll(RANGE_LIST_REGEX)].map(list => ({ list, start: list.index, end: list.index + list[0].length }));
    for (const { list, start, end } of rangeLists) {
        const ranges = [...list[0].matchAll(RANGE_REGEX)];
        const range = ranges[resolved.position - 1];
        if (ranges.length !== resolved.totalSizes || !range) continue;
        own.push({ offset: start + range.index, original: range[0], listStart: start, listEnd: end });
    }
    for (const [offset, { slot, length, listStart, listEnd }] of slots) {
        if (rangeLists.some(({ start, end }) => offset >= start && offset < end)) continue;
        if (slot === knitterSlot(resolved, headings, listStart, length, sectionStarts, text)) own.push({ offset, original: /^\d+(?:\.\d+)?/.exec(text.slice(offset))![0], listStart, listEnd });
    }
    return own.sort((a, b) => a.offset - b.offset);
}

// Lower case only: in capitals, "M" is often a marker.
const YARN_REGEX = /^[\s)\]]*(?:(?:extra|total)\s+)?(?:skeins?|balls?|hanks?|g|grams?|m|met(?:er|re)s?|yards?|yds?)\b/;
const MEASURES_REGEX = /\bmeasur(?:es?|ing)(?:\s+(?:at\s+least|approx(?:imately|\.)?|about|around))?\s*:?\s*$/i;

const LENGTH_REGEX = /^[\s)\]]*(?:(?:centi|milli)met(?:er|re)s?\b|in(?=\s*(?:[.,;)/]|$|(?:from|long|deep|wide|short|shorter|tall|around|above|below|past)\b)))/i;
// "Finished chest (cm): 80 (90)", "Yarn needed in grams: 200 (250)": the unit or
// what's measured comes first.
const UNIT_FIRST_REGEX = /(?:[([]\s*(?:cm|mm|in|inch(?:es)?|["”″])\s*[)\]]\s*[:–-]?|\b(?:chest|bust|waist|hips?|circ(?:umference)?|length|width|depth|height|yarn|yardage|cm|inches|grams?|met(?:er|re)s|yards|skeins|balls)\b(?:\s*\([^()]*\))?[^.:\d]{0,30}:\s*\(?|\b(?:finished|actual|to\s+fit)\s+(?:chest|bust|waist|hips?|circumference|length|width|size|measurements?)\b[^.\d]{0,15})\s*$/i;
// "Sizes 1 (2) 3", "Sizes - (-) - (-) 5 (6)".
const SIZES_REGEX = /\bsizes?\s*:?(?:[\s,()[\]–-]|X\b)*$/i;

// One repeat of a stitch pattern, like "*P 6 (7), k1* rep": the gauge changes
// how many repeats there are, not what's in one. Not an increase or decrease
// round ("*K 10 (12), k2tog* rep"), where it's the stitches between them. A pair
// of increases around a column ("*P 7, M1R, k1, M1L*") is part of the pattern.
const SHAPING_REGEX = /\b(?:m1\w*|make\s+one|inc\w*|dec\w*|\w+tog\w*|ssk|ssp|skp|kfb|pfb)\b/i;
const PAIRED_INCREASE_REGEX = /\bm1r\w*\b.*\bm1l\w*\b|\bm1l\w*\b.*\bm1r\w*\b/i;

function isPatternRepeat(text: string, listStart: number, listEnd: number): boolean {
    if (!/\*\s*[a-z]+\s*$/i.test(text.slice(Math.max(0, listStart - 20), listStart))) return false;
    const rest = /^([^*.]*)\*\s*(?:rep|to\b|around)/i.exec(text.slice(listEnd, listEnd + 80))?.[1];
    return rest !== undefined && (!SHAPING_REGEX.test(rest) || PAIRED_INCREASE_REGEX.test(rest));
}

const PAGE_REGEX = /\bpage\s*$/i;
// "D: 14 (15) E: 20 (22) F: 43", the letters on a schematic.
const SCHEMATIC_BEFORE_REGEX = /\b[A-H]:\s*(?:\+\/-\s*)?[\d.]+(?:\s*\([\d.,\s]*\))?\s+[A-H]:\s*$/;
const SCHEMATIC_AFTER_REGEX = /^[\s)\]]*[A-H]:/;
// The pattern's own gauge, only where the words plainly state one: compared
// against ("less than 10 cm in 16 stitches") or given as stitches and rows
// together. "Work 10 cm over 120 sts" is the garment.
const GAUGE_SPAN = String.raw`(?<!\d)(?:10\s*cm|4\s*(?:in(?:ch(?:es)?)?|["”]))\s+(?:in|over|=)\s+`;
const COMPARED_GAUGE_REGEX = new RegExp(String.raw`\b(?:less|more|fewer)\s+than\s+${GAUGE_SPAN}(?:\d+\s*(?:sts?|stitches)\s+(?:and|x|&)\s+)?$`, "i");
const GAUGE_ROWS_BEFORE_REGEX = new RegExp(String.raw`${GAUGE_SPAN}\d+\s*(?:sts?|stitches)\s+(?:and|x|&)\s+$`, "i");
const GAUGE_STITCHES_BEFORE_REGEX = new RegExp(`${GAUGE_SPAN}$`, "i");
const GAUGE_ROWS_AFTER_REGEX = /^\s*(?:sts?|stitches)\s+(?:and|x|&)\s+\d+\s*(?:rows?|rounds?|rnds?)\b/i;

function isOwnGauge(before: string, after: string): boolean {
    return (COMPARED_GAUGE_REGEX.test(before) && /^\s*(?:sts?|stitches|rows?|rounds?|rnds?)\b/i.test(after))
        || (GAUGE_ROWS_BEFORE_REGEX.test(before) && /^\s*(?:rows?|rounds?|rnds?)\b/i.test(after))
        || (GAUGE_STITCHES_BEFORE_REGEX.test(before) && GAUGE_ROWS_AFTER_REGEX.test(after));
}
// Only words that bring in a swatch: "after your swatch, cast on" is the garment.
const SWATCH_CAST_ON_REGEX = /(?:\bto\s+(?:(?:make|knit|work)\s+)?(?:(?:a|the|your)\s+)?(?:gauge\s+)?swatch\s*[,:]|\bfor\s+(?:a|the|your)\s+(?:gauge\s+)?swatch\s*[,:]|\bswatch\s*:)\s*cast\s+on\s*$/i;

// Lists that stay as printed at any gauge: lengths, yarn, and the sizes
// themselves ("Sizes 1 (2) 3 (4) only").
function isNotACount(text: string, { listStart, listEnd }: OwnNumber): boolean {
    const before = text.slice(Math.max(0, listStart - 60), listStart);
    const after = text.slice(listEnd, listEnd + 60);
    return /\d\.\d/.test(text.slice(listStart, listEnd))
        || isSizeOrMeasurement(text, listStart, listEnd)
        || LENGTH_REGEX.test(after)
        || YARN_REGEX.test(after)
        // "420 m / 50 g 5": the balls that size takes.
        || (/\/\s*\d+\s*g\s*$/i.test(before) && !STITCH_UNIT_REGEX.test(after) && !WORKED_ROWS_REGEX.test(after))
        || SIZES_REGEX.test(before)
        // "turn to the next page 120 sts remain" is a count.
        || (PAGE_REGEX.test(before) && !STITCH_UNIT_REGEX.test(after) && !WORKED_ROWS_REGEX.test(after))
        || (SCHEMATIC_BEFORE_REGEX.test(before) && SCHEMATIC_AFTER_REGEX.test(after))
        // One number for every size: a size list there is the knitter's to check.
        || (/^\d+$/.test(text.slice(listStart, listEnd)) && (SWATCH_CAST_ON_REGEX.test(before) || isOwnGauge(before, after)))
        || MEASURES_REGEX.test(before)
        // "Back width: 60 (64) sts" is a count after all.
        || (UNIT_FIRST_REGEX.test(before) && !STITCH_UNIT_REGEX.test(after) && !WORKED_ROWS_REGEX.test(after))
        // "work in garter stitch for 2 (2, 3).": a length with its unit left out.
        || (/\bfor\s*$/i.test(before) && /^[\s)\]]*\./.test(after))
        || isPatternRepeat(text, listStart, listEnd);
}

// "58 sc", "58 ch1-sps", "a starting chain of 233".
const CROCHET_REGEX = /^[\s)\]]*(?:sc|hdc|dc|tr|dtr|ch\d*(?:-sps?)?|chains?)\b/i;
const CHAIN_REGEX = /\bch(?:ain)?(?:\s+of)?\s*$/i;
// Stitches called something else: "[60 for each sleeve, 84 at back]", "7 DSes".
const PIECE_REGEX = /^[\s)\]]*(?:(?:for|at)\s+(?:(?:each|both|the)\s+)?(?:sleeves?|fronts?|back)\b|DS(?:es)?\b)/i;

const TIMES_REGEX = /^[\s)\]]*(?:(?:more|additional|further|extra)\s+)?(?:ti|�)mes?\b/i;

function kindOf(text: string, { listStart, listEnd }: OwnNumber): MissedKind {
    const before = text.slice(Math.max(0, listStart - 40), listStart);
    const after = text.slice(listEnd, listEnd + 50);
    if (TIMES_REGEX.test(after) || /\)\s*x\s*$/i.test(before)) return "times";
    if (ROW_UNIT_REGEX.test(after) || WORKED_ROWS_REGEX.test(after) || /\bevery\s*$/i.test(before) || /\b(?:rows?|rounds?|rnds?)\s+(?:\d+\s*[-–]\s*)?$/i.test(before)) return "rows";
    if (STITCH_UNIT_REGEX.test(after) || /^[\s)\]]*(?:[a-z]+\s+){1,3}(?:sts|s(?:ti|�)tches)\b/i.test(after) || isStitchInstruction(text, listStart, listEnd)) return "stitches";
    if (CROCHET_REGEX.test(after) || CHAIN_REGEX.test(before) || PIECE_REGEX.test(after)) return "stitches";
    return "other";
}

// Counts that follow from the ones before them. Short rows that go 13, 15, 17
// add 2 each time at any gauge, but scaled one by one they'd go 20, 24, 27.
const DEPENDENT_REGEX = /\b(?:m1\w*|make\s+one|inc(?:r(?:eas\w*)?)?|dec(?:r(?:eas\w*)?)?|\w*tog\w*|ssk|ssp|skp|kfb|pfb|yo|turn|wrap\w*|shap\w*|rep|repeat\w*|until|remain\w*|every|ds(?:es)?|double\s+stitch|short\s+rows?|(?:ti|�)mes)\b|\*/i;

// Some patterns name their markers M1, M2 and so on, which isn't "make 1".
// M1R and M1L don't match, so they still count as increases.
const NAMES_MARKERS_REGEX = /\b(?:[Pp]lace|[Mm]arkers?)\s+M[2-9]\b/;
const MARKER_NAME_REGEX = /\bM\d+\b/g;

// Words that only say where to work, though they're also used for shaping:
// "until the last st", "one in every cast on stitch", "3 sts from every 5
// rows", "pick up the remaining 2 sts".
const PLACE_WORDS_REGEX = /\b(?:until\s+(?:the\s+)?last(?=(?:\s+\d+)?\s+(?:sts?|stitch(?:es)?)\b)|(?<=\b(?:one|1)(?:\s+(?:sts?|stitch))?\s+)in(?:to)?\s+every(?=(?:\s+(?:initial|cast[- ]on))*\s+(?:sts?|stitch)\b)|from\s+every(?=\s+\d+(?:\s+\w+)?\s+rows?\b)|(?:knit|k|work|pick(?:ing)?\s+up)\s+(?:the\s+)?remaining)\b/gi;

// "Row 2 (WS):", "Short row 1:": what comes after is an instruction of its own.
const ROW_HEADING = String.raw`(?:rows?|rounds?|rnds?|r)\s*\d+[^.:]{0,20}:`;
const SENTENCE_START_REGEX = new RegExp(String.raw`[.!?]\s+(?=[A-Z[(])|\b${ROW_HEADING}\s*`, "gi");
const SENTENCE_END_REGEX = new RegExp(String.raw`[.!?](?:\s|$)|\s(?:short\s+)?${ROW_HEADING}`, "i");

// The sentence around a number, or most of one that's very long.
function sentenceAround(text: string, start: number, end: number): { start: number; end: number } {
    const before = text.slice(Math.max(0, start - 250), start);
    const breaks = [...before.matchAll(SENTENCE_START_REGEX)];
    const last = breaks.at(-1);
    const after = text.slice(end, end + 250);
    const stop = after.search(SENTENCE_END_REGEX);
    return { start: start - before.length + (last ? last.index + last[0].length : 0), end: end + (stop === -1 ? after.length : stop) };
}

// "3 sts from every 5 rows" is a rate, which holds while both gauges change
// alike, so the number in it isn't one to scale.
const PICK_UP_RATE_REGEX = /^[\s)\]]*(?:[a-z]+\s+){0,3}from\s+every\s+\d+(?:\s+\w+)?\s+rows?\b/i;
// The same for "7 sts per 8 sts", on both sides of "per".
const RATE_AFTER_REGEX = /^[\s)\]]*(?:sts?|stitches)\s+(?:per|for\s+every)\s+(?:every\s+)?\d/i;
const RATIO_AFTER_REGEX = /^[\s)\]]*(?:sts?|stitches)\s+(?:per|for\s+every)\s+(?:every\s+)?\d+\s*(?:sts?|stitches|rows?|rounds?)\b/i;
const RATE_BEFORE_REGEX = /\d[\s)\]]*(?:sts?|stitches)\s+(?:per|for\s+every)\s+(?:every\s+)?$/i;
// "10 cm in 16 stitches" is a gauge, and a swatch is knitted to check one.
const GAUGE_BEFORE_REGEX = /\d\s*(?:cm|in(?:ch(?:es)?)?|["”])[\s)\]]*(?:in|over|across|=)\s+$/i;
const SWATCH_REGEX = /\bswatch/i;

// Short rows step the same few stitches at any gauge: "K5, turn", "to 7 sts
// before the last DS", "5 sts after the last turn".
const TURN_AFTER_REGEX = /^[\s)\]]*(?:(?:sts?|stitches)\b)?\s*,?\s*(?:and\s+)?turn\b/i;
const PAST_TURN_REGEX = /^[\s)\]]*(?:sts?|stitches)\s+(?:before|past|after|beyond)\s+(?:the\s+)?(?:last|previous)\s+(?:ds|turn|wrap|w&t)\b/i;
const PAST_MARKER_REGEX = /^[\s)\]]*(?:sts?|stitches)\s+past\s+the\s+\d+(?:st|nd|rd|th)\s+marker\b/i;
// "turn" alone doesn't make a short row: "BO 6 sts, turn" ends any flat row.
const SHORT_ROW_REGEX = /\b(?:short[- ]rows?|DS(?:es)?|GSR|w&t|wrap(?:ped)?)\b/i;
const CAST_BEFORE_REGEX = /\b(?:bo|co|bind\s+off|cast\s+(?:on|off))(?:\s+(?:the\s+)?next)?\s*$/i;
// What one round adds or takes off: "(8 sts increased)".
const ROUND_CHANGE_REGEX = /^\s*(?:sts?|stitches)\s+(?:(?:have\s+been|were|are)\s+)?(?:increased|decreased|inc['’]d|dec['’]d)\b/i;
// A count is one round's only where the wording shows it: a numbered row or
// round that increases or decreases, with nothing between its heading and the
// count that could mean more than one. Anything else is left to work out.
const ONE_ROUND_REGEX = /\b(?:row|round|rnd)\s*(?:\d+|[A-Z]\b)(?:\s*\(\d+\)\s*\d+)?(?:\s*\([^)]*\))*\s*:/gi;
const SHAPES_REGEX = /\b(?:m1\w*|lli|rli|ll1|inc\w*|dec\w*|yo|kfb|pfb|\w*tog|ssk|ssp)\b/i;
// "*K1, M1, rep from * 3 more times" repeats within the round, where the "*" it
// goes back to is in the same instruction.
const OPENING_STAR_REGEX = /(?:^|[\s,:])\*(?!\s*rep)\s*[a-z[(]/i;
const WITHIN_ROUND_REGEX = /\b(?:rep(?:eat)?\s+)?from\s*\*(?:[^().,;]{0,30}?\b(?:times|twice|thrice|more(?:\s+times)?)\b)?/gi;
const END_OF_ROUND_REGEX = /\bend\s+of\s+(?:the\s+)?(?:row|round|rnd)\b/gi;
const MORE_ROUNDS_REGEX = /\b(?:rows?|rounds?|rnds?|times|twice|thrice|again|rep|repeat)\b/i;

// Whether the bracket opening at the end of `before` counts one round's stitches.
function isOneRound(before: string): boolean {
    const heading = [...before.matchAll(ONE_ROUND_REGEX)].at(-1);
    if (!heading) return false;
    let words = before.slice(heading.index + heading[0].length, -1);
    if (OPENING_STAR_REGEX.test(words)) words = words.replace(WITHIN_ROUND_REGEX, "");
    return SHAPES_REGEX.test(words) && !MORE_ROUNDS_REGEX.test(words.replace(END_OF_ROUND_REGEX, ""));
}
// An edge count is the stitches at the end of a row, and the pattern proves it
// by naming them: "until 7 sts remain, K1, P1, K1, P1, K1, P2". Those are the
// same at any gauge.
const EDGE_REGEX = /(?<lead>(?:until|to)\s+(?:(?:the\s+)?last\s+)?)(?<count>\d+)(?<tail>\s*(?:sts?|stitches)\b(?:\s+(?:remain(?:ing)?|rem|left)\b|\s+before\s+(?:the\s+)?(?:end\b|marker\b|m\b))?(?:\s+of\s+(?:the\s+)?(?:row|round|rnd)\b)?)[\s,:]*(?:then\s+)?(?:work\s+)?/gid;
// A longer stretch is more than an edge, and may well be a share of the width.
const MOST_EDGE = 16;
const STITCH_REGEX = /^(?:sl(?:ip)?\s*\d*(?:\s+(?:p|k|purl|knit)wise)?(?:\s+wy(?:if|ib))?|[kp]\d+(?:tog)?(?:\s*tbl)?|[kp]2?tog(?:\s*tbl)?|[kp]tbl|ss[kp]|kfb|pfb|yo|m1[lr]?|[sp]m)(?![a-z0-9])/i;
const BRACKET_REGEX = /^(?:\[([^\][]*)\]|\(([^()]*)\))\s*(\d+)\s*times\b/id;
// Words that would add stitches to the ones already read.
const MORE_STITCHES_REGEX = /^(?:\*|rep\b|[kp](?![a-z])|[kp]\d|sl|ss[kp]|kfb|pfb|yo|m1|sk|c\d|lli|rli|[[(]\s*(?:[kp]\d|sl|yo|m1|ss[kp]))/i;
// Where a row's instructions start: "Row 2 (WS):", "RS:".
const ROW_START_REGEX = /(?:\b(?:RS|WS)\b\)?|\b(?:row|round|rnd)\s*\d+[^.:]{0,20}):\s*/gi;

// How many stitches one instruction works, counting what it uses up.
function stitchesIn(instruction: string): number | null {
    if (!STITCH_REGEX.test(instruction)) return null;
    const token = instruction.toLowerCase();
    if (/^(?:yo|m1[lr]?|[sp]m)$/.test(token)) return 0;
    if (/^ss[kp]$/.test(token)) return 2;
    return Number(/^(?:sl(?:ip)?\s*|[kp])(\d+)/.exec(token)?.[1] ?? 1);
}

// The instructions `words` opens with: the stitches they work, and where each
// "[p1, k1tbl] 6 times" has its count.
function readStitches(words: string): { stitches: number; length: number; times: number[] } {
    let at = 0, stitches = 0;
    const times: number[] = [];
    for (;;) {
        const rest = words.slice(at);
        const bracket = BRACKET_REGEX.exec(rest);
        const one = bracket ? null : STITCH_REGEX.exec(rest)?.[0];
        if (bracket) {
            const inside = (bracket[1] ?? bracket[2]!).split(",").map(part => stitchesIn(part.trim()));
            if (inside.some(count => count === null)) break;
            stitches += (inside as number[]).reduce((sum, count) => sum + count, 0) * Number(bracket[3]);
            times.push(at + bracket.indices![3]![0]);
            at += bracket[0].length;
        } else if (one) {
            stitches += stitchesIn(one)!;
            at += one.length;
        } else break;
        at += /^[\s,]*/.exec(words.slice(at))![0].length;
    }
    return { stitches, length: at, times };
}

// Whether the number at `at` counts an edge, or the repeats that make one up.
function isEdgeCount(text: string, at: number): boolean {
    const from = Math.max(0, at - 300);
    const words = text.slice(from, at + 200);
    const place = at - from;
    const rows = [...words.matchAll(ROW_START_REGEX)].map(row => row.index + row[0].length);
    const rowOf = (offset: number) => rows.filter(start => start <= offset).at(-1);
    for (const edge of words.matchAll(EDGE_REGEX)) {
        const size = Number(edge.groups!.count);
        // "Knit to 3 sts" alone doesn't say they're the last ones.
        if (size > MOST_EDGE || !/last/i.test(edge.groups!.lead!) && !/remain|rem\b|left|before/i.test(edge.groups!.tail!)) continue;
        const start = edge.index + edge[0].length;
        const worked = readStitches(words.slice(start));
        if (worked.stitches !== size || MORE_STITCHES_REGEX.test(words.slice(start + worked.length))) continue;
        if (edge.indices!.groups!.count![0] === place || worked.times.some(time => start + time === place)) return true;
        // The same edge at the start of the row: "Sl1, [p1, k1tbl] 5 times, p1".
        const row = rowOf(edge.index);
        if (row === undefined || row !== rowOf(place)) continue;
        const opening = readStitches(words.slice(row));
        if (opening.stitches === size && opening.times.some(time => row + time === place)) return true;
    }
    return false;
}

// How wide or tall a chart's repeat is comes from the chart: "the pattern repeat
// consists of 24 sts", "one chevron repeat (20 sts x 8 rnds)".
const REPEAT_WIDTH_REGEX = /\b(?:pattern|chart|stitch|lace|chevron|cable)\s+repeat(?:\s+for\s+[\w\s-]{0,30}?)?\s*(?:consists\s+of|is|of|\()\s*$/i;
const REPEAT_HEIGHT_REGEX = /\brepeat\s*\(\s*\d+\s*sts?\s*x\s*$/i;
const MARKED_REPEAT_REGEX = /^\s*marked\s+(?:sts?|stitches)\s+are\s+(?:worked|repeated)\b/i;

function isRepeatSize(before: string, after: string): boolean {
    return (REPEAT_WIDTH_REGEX.test(before) && /^\s*(?:sts?|stitches)\b/i.test(after))
        || (REPEAT_HEIGHT_REGEX.test(before) && /^\s*(?:rows?|rounds?|rnds?)\b/i.test(after))
        || MARKED_REPEAT_REGEX.test(after);
}

// The most stitches either of those is taken to be.
const MOST_FIXED = 8;

// Whether a count is one that doesn't usually change with gauge: a short row's
// step, what one round adds, a pick-up ratio, an edge or a chart's repeat. The
// knitter is told so rather than to work it out.
function usuallyStays(text: string, { original, listStart, listEnd }: OwnNumber): boolean {
    const after = text.slice(listEnd, listEnd + 60);
    const before = text.slice(Math.max(0, listStart - 100), listStart);
    // "7 sts per 8 sts" and "3 sts from every 5 rows", on both sides.
    if (RATIO_AFTER_REGEX.test(after) || (RATE_BEFORE_REGEX.test(before) && /^\s*(?:sts?|stitches|rows?|rounds?)\b/i.test(after))) return true;
    if (PICK_UP_RATE_REGEX.test(after) || (/\d[^.]{0,20}\bfrom\s+every\s*$/i.test(before) && /^\s*(?:[a-z]+\s+)?rows?\b/i.test(after))) return true;
    if (!isRange(original) && (isRepeatSize(before, after) || isEdgeCount(text, listStart))) return true;
    if (isRange(original) || Number(original) > MOST_FIXED) return false;
    if (/\($/.test(before) && ROUND_CHANGE_REGEX.test(after)) return isOneRound(text.slice(Math.max(0, listStart - 400), listStart));
    const isStep = TURN_AFTER_REGEX.test(after) || PAST_TURN_REGEX.test(after) || PAST_MARKER_REGEX.test(after);
    if (!isStep || CAST_BEFORE_REGEX.test(before)) return false;
    return PAST_TURN_REGEX.test(after) || SHORT_ROW_REGEX.test(text.slice(Math.max(0, listStart - 200), listEnd + 100));
}

function canSuggest(text: string, kind: MissedKind, number: OwnNumber): boolean {
    if (kind !== "stitches" || isRange(number.original)) return false;
    // A crochet round's totals follow from its repeats.
    if (CROCHET_REGEX.test(text.slice(number.listEnd, number.listEnd + 20)) || CHAIN_REGEX.test(text.slice(Math.max(0, number.listStart - 20), number.listStart))) return false;
    const after = text.slice(number.listEnd, number.listEnd + 60);
    const before = text.slice(Math.max(0, number.listStart - 30), number.listStart);
    if (PICK_UP_RATE_REGEX.test(after) || RATE_AFTER_REGEX.test(after) || RATE_BEFORE_REGEX.test(before) || GAUGE_BEFORE_REGEX.test(before)) return false;
    const sentence = sentenceAround(text, number.listStart, number.listEnd);
    let words = text.slice(sentence.start, sentence.end);
    if (NAMES_MARKERS_REGEX.test(text)) words = words.replace(MARKER_NAME_REGEX, "marker");
    return !SWATCH_REGEX.test(words) && !DEPENDENT_REGEX.test(words.replace(PLACE_WORDS_REGEX, " "));
}

// Whether scaling would leave it as it is, so there's nothing to work out. A
// gauge the pattern doesn't give is 0, which never counts as the same.
function staysTheSame(original: string, kind: MissedKind, pattern: Gauge, knitter: Gauge): boolean {
    const ratios = { stitches: [knitter.sts / pattern.sts], rows: [knitter.rows / pattern.rows] };
    const used = kind === "stitches" ? ratios.stitches : kind === "rows" ? ratios.rows : [...ratios.stitches, ...ratios.rows];
    return original.split(/[-–—]/).map(Number).every(count => used.every(ratio => Math.round(count * ratio) === count));
}

// How many times a shaping instruction is repeated follows from the stitches it
// has to add or take off, so one that differs by size is worth checking even
// where scaling it alone would give the same number.
const REPEATS_SHAPING_REGEX = /\b(?:m1\w*|make\s+one|inc(?:r(?:eas\w*)?)?|dec(?:r(?:eas\w*)?)?|(?!altogether\b)\w+tog\w*|ssk|ssp|skp|kfb|pfb)\b/i;
// "(k2, p2)" is stitches being repeated; "(RS)" or "(p. 4)" is an aside.
const STITCH_GROUP_REGEX = /^[\s*]*(?:[kp](?!\.)\d*(?:tog)?|knit|purl|sl(?:ip)?\s*\d*|yo|m1[lr]?|[sp]m|ss[kp]|kfb|pfb)(?![a-z])/i;
const ROWS_NAMED_REGEX = /\b(?:rows?|rounds?|rnds?)\b/i;

function repeatsShaping(text: string, kind: MissedKind, { listStart, listEnd }: OwnNumber): boolean {
    if (kind !== "times" || new Set(text.slice(listStart, listEnd).match(/\d+/g)).size < 2) return false;
    // "M1L, [k2, p2] 3 times, M1R": only what's in the brackets is repeated.
    const bracket = /(?:\[([^\][]*)\]|\(([^()]*)\))\s*$/.exec(text.slice(Math.max(0, listStart - 120), listStart));
    const group = bracket?.[1] ?? bracket?.[2];
    if (group !== undefined && STITCH_GROUP_REGEX.test(group) && !ROWS_NAMED_REGEX.test(group)) return REPEATS_SHAPING_REGEX.test(group);
    const sentence = sentenceAround(text, listStart, listEnd);
    return REPEATS_SHAPING_REGEX.test(text.slice(sentence.start, sentence.end));
}

const BEFORE = 60;
const AFTER = 45;

// "place 51 (54) 57 (60) 62 (65) sleeve stitches" as "place 60 sleeve stitches".
function describe(text: string, number: OwnNumber, all: OwnNumber[]): { text: string; textIndex: number } {
    const sentence = sentenceAround(text, number.listStart, number.listEnd);
    let from = Math.max(sentence.start, number.listStart - BEFORE);
    let to = Math.min(sentence.end, number.listEnd + AFTER);
    // Whole words and whole lists only.
    if (from > sentence.start) from += Math.max(0, text.slice(from, number.listStart).search(/\s/));
    if (to < sentence.end) to = number.listEnd + Math.max(0, text.slice(number.listEnd, to).search(/\s\S*$/));
    for (const { listStart, listEnd } of all) {
        if (listStart < from && listEnd > from && listEnd < number.listStart) from = listEnd;
        if (listStart < to && listEnd > to && listStart > number.listEnd) to = listStart;
    }
    let result = "";
    let textIndex = 0;
    let at = from;
    for (const own of all) {
        if (own.listStart < at || own.listEnd > to) continue;
        const list = text.slice(own.listStart, own.listEnd);
        const opened = [...list].reduce((depth, c) => depth + (/[([]/.test(c) ? 1 : /[)\]]/.test(c) ? -1 : 0), 0);
        result += text.slice(at, own.listStart).replace(opened < 0 ? /[([]\s*$/ : /$^/, "");
        if (own === number) textIndex = result.length;
        result += own.original;
        at = own.listEnd + (opened > 0 ? /^\s*[)\]]?/.exec(text.slice(own.listEnd))![0].trimEnd().length : 0);
    }
    result += text.slice(Math.min(at, to), to);
    const head = result.slice(0, textIndex).replace(/\s+/g, " ").replace(/^[\s).,;:\]]+/, "");
    return { text: head + result.slice(textIndex).replace(/\s+/g, " ").trimEnd(), textIndex: head.length };
}

const CLUTTER_REGEX = /(?:https?:\/\/|www\.)\S+\s*|\s\|\s/g;

// Page headers and links can run into the first sentence on a page, so the words
// start after the last one before the number.
function cutClutter({ text, textIndex }: { text: string; textIndex: number }): { text: string; textIndex: number } {
    const clutter = [...text.slice(0, textIndex).matchAll(CLUTTER_REGEX)].at(-1);
    const cut = clutter ? clutter.index + clutter[0].length : 0;
    return { text: text.slice(cut), textIndex: textIndex - cut };
}

// The words around any number in the pattern, for the results page. A number in
// the knitter's place in a size list gets the same words as a missed one would.
export function wordsAround(context: MatchContext): (offset: number, original: string) => { text: string; textIndex: number } {
    const { patternText: text, resolved } = context;
    const own = resolved ? findOwnNumbers(text, context.slots, resolved, context.sectionStarts) : [];
    return (offset, original) => {
        const number = own.find(n => offset >= n.offset && offset < n.offset + n.original.length);
        const alone = { offset, original, listStart: offset, listEnd: offset + original.length };
        const words = number ? describe(text, number, own) : describe(text, alone, [alone]);
        return cutClutter({ text: words.text, textIndex: words.textIndex + (number ? offset - number.offset : 0) });
    };
}

// `stamped` has the offset of every number that was redrawn, changed or not, and
// `kept` says which others were left as they are on purpose. Null if the pattern
// has no size list to go by.
export function findMissedNumbers(context: MatchContext, stamped: Set<number>, pattern: Gauge, knitter: Gauge, kept: (offset: number) => boolean = () => false): MissedNumber[] | null {
    const { patternText: text, resolved } = context;
    if (!resolved) return null;
    const own = findOwnNumbers(text, context.slots, resolved, context.sectionStarts);
    const otherSizes = findOtherSizeBlocks(text, resolved);
    return own.flatMap(number => {
        if (Number(number.original) === 0 || isWithin(otherSizes, number.offset) || isNotACount(text, number)) return [];
        // Both ends of a range have to be done. If one is, the other's reported.
        const second = number.original.search(/[-–—]/) + 1;
        const ends = second > 0 ? [0, second] : [0];
        const left = ends.filter(at => !stamped.has(number.offset + at) && !kept(number.offset + at));
        if (left.length === 0) return [];
        const at = left[0]!;
        const original = left.length === ends.length ? number.original : number.original.split(/[-–—]/)[at === 0 ? 0 : 1]!;
        const kind = kindOf(text, number);
        const unchanged = staysTheSame(original, kind, pattern, knitter);
        if (unchanged && !repeatsShaping(text, kind, number)) return [];
        const same = usuallyStays(text, number);
        const suggestion = !same && pattern.sts > 0 && canSuggest(text, kind, number) ? Math.round(Number(original) * knitter.sts / pattern.sts) : null;
        const words = describe(text, number, own);
        return [{ offset: number.offset + at, original, kind, ...cutClutter({ text: words.text, textIndex: words.textIndex + at }), suggestion, ...(same && { same }) }];
    });
}

// Unlike the size-list pass, this doesn't need a parse or a resolved size. It
// only flags numbers whose nearby wording identifies them as counts.
export function findUnlistedMissedNumbers(context: MatchContext, stamped: Set<number>, pattern: Gauge, knitter: Gauge, kept: (offset: number) => boolean = () => false): MissedNumber[] {
    const { patternText: text, slots, resolved } = context;
    const listed = resolved ? findOwnNumbers(text, slots, resolved, context.sectionStarts) : [];
    const listRanges = new Map<number, number>();
    for (const { listStart, listEnd } of slots.values()) listRanges.set(listStart, listEnd);
    for (const match of text.matchAll(RANGE_LIST_REGEX)) listRanges.set(match.index, match.index + match[0].length);
    const headings = resolved ? findPartHeadings(text, resolved) : [];
    const unlisted: Array<{ number: OwnNumber; kind: MissedKind; left: number[] }> = [];

    for (const match of text.matchAll(UNLISTED_COUNT_REGEX)) {
        const offset = match.index;
        const original = match[0];
        if ([...listRanges].some(([start, end]) => offset >= start && offset < end)) continue;
        const number = { offset, original, listStart: offset, listEnd: offset + original.length };
        // Under a heading for other sizes ("XL (XXL) cuff:"), it isn't the knitter's.
        const heading = headings.filter(h => h.end <= offset).at(-1);
        if (resolved && heading && knitterSlot(resolved, headings, offset, heading.length, context.sectionStarts, text) === 0) continue;
        if (isRowLabel(text, offset, number.listEnd) || isNotACount(text, number) || isGaugeCount(text, number) || isBareSizeList(text, number)) continue;
        const kind = kindOf(text, number);
        if (kind === "other" || isOrdinal(text, number.listEnd, original)) continue;
        // A range ("20-24") is two numbers, each stamped or kept on its own.
        const second = original.search(/[-–—]/) + 1;
        const left = (second > 0 ? [0, second] : [0]).filter(at => !stamped.has(offset + at) && !kept(offset + at));
        if (left.length) unlisted.push({ number, kind, left });
    }

    // No stage works these out, so the knitter is told of one still as printed.
    for (const { 0: original, index: offset } of text.matchAll(WORD_REPEAT_REGEX)) {
        if (stamped.has(offset) || kept(offset) || staysTheSame(String(readNumber(original)), "times", pattern, knitter)) continue;
        unlisted.push({ number: { offset, original, listStart: offset, listEnd: offset + original.length }, kind: "times", left: [0] });
    }
    unlisted.sort((a, b) => a.number.offset - b.number.offset);

    const all = [...listed, ...unlisted.map(({ number }) => number)].sort((a, b) => a.offset - b.offset);
    const otherSizes = findOtherSizeBlocks(text, resolved);
    return unlisted.flatMap(({ number, kind, left }) => {
        if (isWithin(otherSizes, number.offset)) return [];
        const at = left[0]!;
        // A range, not a hyphenated word like "twenty-nine".
        const isWhole = left.length === (/\d[-–—]\d/.test(number.original) ? 2 : 1);
        const original = isWhole ? number.original : number.original.split(/[-–—]/)[at === 0 ? 0 : 1]!;
        if (staysTheSame(original, kind, pattern, knitter)) return [];
        const same = usuallyStays(text, number);
        const suggestion = !same && pattern.sts > 0 && canSuggest(text, kind, number) ? Math.round(Number(original) * knitter.sts / pattern.sts) : null;
        const words = describe(text, number, all);
        return [{ offset: number.offset + at, original, kind, ...cutClutter({ text: words.text, textIndex: words.textIndex + at }), suggestion, ...(same && { same }) }];
    });
}

// A list of sizes without brackets ("56, 60, 64 sts", "56/60/64"): one number
// of it can look like a count, but which one is the knitter's depends on a size
// we may not know.
function isBareSizeList(text: string, number: OwnNumber): boolean {
    return /\d\s*(?:,|\/|or|and)\s*$/i.test(text.slice(Math.max(0, number.listStart - 6), number.listStart))
        || /^\s*(?:,|\/|or|and)\s*\d/i.test(text.slice(number.listEnd, number.listEnd + 8));
}

function isGaugeCount(text: string, number: OwnNumber): boolean {
    const { start, end } = sentenceAround(text, number.listStart, number.listEnd);
    const sentence = text.slice(start, end);
    return /\b(?:gauge|tension)\b/i.test(sentence)
        && /\b(?:sts?|stitches|rows?|rounds?)\b/i.test(sentence);
}

// A rough count is a plain conversion, never rounded to the part's repeat: most
// missed numbers are a share of a part ("place 60 sleeve stitches", "bind off
// 10"), and rounding those can bend them far off, even back to the pattern's own
// number. Where there's a repeat, the knitter is told to fit it.
export function needsRepeatFit(number: Pick<MissedNumber, "suggestion">, section: { repeat_multiple?: unknown } | undefined): boolean {
    return number.suggestion !== null && (Number(section?.repeat_multiple ?? 1) || 1) > 1;
}
