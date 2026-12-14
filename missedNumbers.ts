// Finds the numbers a knitter still has to work out: the ones for their size
// that are left at the pattern's gauge once everything else has been stamped.
//
// It goes by the pattern's size lists, not by the parse. A section the parse
// read can still have numbers nothing looked for (short rows, a split into front
// and sleeves), and a section it missed has all of them. A number printed
// outside a size list isn't checked, so an empty result means "nothing left in
// the size lists", not "nothing left". A pattern with no sizes can't be checked.

import { isSizeOrMeasurement, isStitchInstruction, ROW_UNIT_REGEX, STITCH_UNIT_REGEX, type MatchContext, type SizeListSlot } from "./matchRules.js";
import type { Gauge } from "./placements.js";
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
}

interface OwnNumber {
    offset: number;
    original: string;
    listStart: number;
    listEnd: number;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface PartHeading {
    end: number;
    // How many sizes the part is for, and which of them is the knitter's (0 if none).
    length: number;
    slot: number;
}

// "XXL (3XL, 4XL, 5XL, 6XL):" and "Adult sizes:" start a part for some sizes,
// with lists only that long.
function findPartHeadings(text: string, resolved: ResolvedSize): PartHeading[] {
    const headings: PartHeading[] = [];
    const lower = resolved.labels.map(label => label.toLowerCase());
    // Number sizes ("1 (2) 3") look like any other list, so only names count.
    if (resolved.labels.every(label => /^[A-Z0-9]*[A-Z]+$/i.test(label) || /\s/.test(label)) && new Set(lower).size === lower.length) {
        const label = `(?:${[...resolved.labels].sort((a, b) => b.length - a.length).map(escapeRegex).join("|")})`;
        for (const match of text.matchAll(new RegExp(String.raw`(?<![\w-])${label}(?:[\s,()]+${label})+\s*\)?(?:\s+only)?\s*[^:.()]{0,25}:`, "gi"))) {
            const named = [...match[0].matchAll(new RegExp(String.raw`(?<![\w-])${label}(?![\w-])`, "gi"))].map(m => lower.indexOf(m[0].toLowerCase()));
            headings.push({ end: match.index + match[0].length, length: named.length, slot: named.indexOf(resolved.position - 1) + 1 });
        }
    }
    for (const { headerText, localPosition, subsetSize } of findSizeSubsetClauses(text, resolved)) {
        for (let at = text.indexOf(headerText); at !== -1; at = text.indexOf(headerText, at + 1)) {
            headings.push({ end: at + headerText.length, length: subsetSize, slot: localPosition ?? 0 });
        }
    }
    return headings.sort((a, b) => a.end - b.end);
}

// The knitter's number in every size list.
function findOwnNumbers(text: string, slots: Map<number, SizeListSlot>, resolved: ResolvedSize): OwnNumber[] {
    const headings = findPartHeadings(text, resolved);
    const own: OwnNumber[] = [];
    for (const [offset, { slot, length, listStart, listEnd }] of slots) {
        let position = resolved.position;
        if (length !== resolved.totalSizes) {
            const heading = headings.filter(h => h.end <= listStart).at(-1);
            if (!heading || heading.length !== length) continue;
            position = heading.slot;
        }
        if (slot === position) own.push({ offset, original: /^\d+(?:\.\d+)?/.exec(text.slice(offset))![0], listStart, listEnd });
    }
    // "90-92 (90-92, 98-100)": the dashes keep these from being read as a list.
    for (const list of text.matchAll(/(?<![\d-])\d+-\d+(?:[\s,()]+\d+-\d+)+(?![\d-])/g)) {
        const ranges = [...list[0].matchAll(/\d+-\d+/g)];
        const range = ranges[resolved.position - 1];
        if (ranges.length !== resolved.totalSizes || !range) continue;
        own.push({ offset: list.index + range.index, original: range[0], listStart: list.index, listEnd: list.index + list[0].length });
    }
    return own.sort((a, b) => a.offset - b.offset);
}

// Lower case only: in capitals, "M" is often a marker.
const YARN_REGEX = /^[\s)\]]*(?:extra\s+)?(?:skeins?|balls?|hanks?|g|grams?|m|met(?:er|re)s?|yards?|yds?)\b/;
const MEASURES_REGEX = /\bmeasur(?:es?|ing)(?:\s+(?:at\s+least|approx(?:imately|\.)?|about|around))?\s*:?\s*$/i;

// Lists that stay as printed at any gauge: lengths, yarn, and the sizes
// themselves ("Sizes 1 (2) 3 (4) only").
function isNotACount(text: string, { listStart, listEnd }: OwnNumber): boolean {
    const before = text.slice(Math.max(0, listStart - 45), listStart);
    const after = text.slice(listEnd, listEnd + 30);
    return /\d\.\d/.test(text.slice(listStart, listEnd))
        || isSizeOrMeasurement(text, listStart, listEnd)
        || YARN_REGEX.test(after)
        || /\bsizes?:?\s*$/i.test(before)
        || MEASURES_REGEX.test(before)
        // "work in garter stitch for 2 (2, 3).": a length with its unit left out.
        || (/\bfor\s*$/i.test(before) && /^[\s)\]]*\./.test(after))
        // "*P 6 (7), k1* rep": one repeat of a stitch pattern. The gauge changes
        // how many repeats there are, not what's in one.
        || (/\*\s*[a-z]+\s*$/i.test(before) && /^[^*.]*\*\s*(?:rep|to\b|around)/i.test(text.slice(listEnd, listEnd + 80)));
}

const TIMES_REGEX = /^[\s)\]]*(?:(?:more|additional|further|extra)\s+)?(?:ti|�)mes?\b/i;

function kindOf(text: string, { listStart, listEnd }: OwnNumber): MissedKind {
    const before = text.slice(Math.max(0, listStart - 40), listStart);
    const after = text.slice(listEnd, listEnd + 50);
    if (TIMES_REGEX.test(after) || /\)\s*x\s*$/i.test(before)) return "times";
    if (ROW_UNIT_REGEX.test(after) || /\bevery\s*$/i.test(before) || /\b(?:rows|rounds|rnds)\s+\d+\s*[-–]\s*$/i.test(before)) return "rows";
    if (STITCH_UNIT_REGEX.test(after) || /^[\s)\]]*(?:[a-z]+\s+){1,3}(?:sts|s(?:ti|�)tches)\b/i.test(after) || isStitchInstruction(text, listStart, listEnd)) return "stitches";
    return "other";
}

// Counts that follow from the ones before them. Short rows that go 13, 15, 17
// add 2 each time at any gauge, but scaled one by one they'd go 20, 24, 27.
const DEPENDENT_REGEX = /\b(?:m1\w*|make\s+one|inc(?:r(?:eas\w*)?)?|dec(?:r(?:eas\w*)?)?|\w*tog\w*|ssk|ssp|skp|kfb|pfb|yo|turn|wrap\w*|shap\w*|rep|repeat\w*|until|remain\w*|every|ds(?:es)?|double\s+stitch|short\s+rows?|(?:ti|�)mes)\b|\*/i;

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

function canSuggest(text: string, kind: MissedKind, number: OwnNumber): boolean {
    if (kind !== "stitches" || number.original.includes("-")) return false;
    const sentence = sentenceAround(text, number.listStart, number.listEnd);
    return !DEPENDENT_REGEX.test(text.slice(sentence.start, sentence.end));
}

// Whether scaling would leave it as it is, so there's nothing to work out.
function staysTheSame(original: string, kind: MissedKind, pattern: Gauge, knitter: Gauge): boolean {
    const ratios = { stitches: [knitter.sts / pattern.sts], rows: [knitter.rows / pattern.rows] };
    const used = kind === "stitches" ? ratios.stitches : kind === "rows" ? ratios.rows : [...ratios.stitches, ...ratios.rows];
    return original.split("-").map(Number).every(count => used.every(ratio => Math.round(count * ratio) === count));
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

// `stamped` has the offset of every number that was redrawn, changed or not.
// Null if the pattern has no size list to go by.
export function findMissedNumbers(context: MatchContext, stamped: Set<number>, pattern: Gauge, knitter: Gauge): MissedNumber[] | null {
    const { patternText: text, resolved } = context;
    if (!resolved || ![pattern.sts, pattern.rows, knitter.sts, knitter.rows].every(gauge => gauge > 0)) return null;
    const own = findOwnNumbers(text, context.slots, resolved);
    return own.flatMap(number => {
        const { offset, original } = number;
        const isStamped = stamped.has(offset) || (original.includes("-") && stamped.has(offset + original.indexOf("-") + 1));
        if (isStamped || Number(original) === 0 || isNotACount(text, number)) return [];
        const kind = kindOf(text, number);
        if (staysTheSame(original, kind, pattern, knitter)) return [];
        const suggestion = canSuggest(text, kind, number) ? Math.round(Number(original) * knitter.sts / pattern.sts) : null;
        return [{ offset, original, kind, ...describe(text, number, own), suggestion }];
    });
}
