// Decides whether one occurrence of a target number in the pattern text is
// really that target, or just the same digits in a different role. Every
// check works on absolute offsets into the flattened patternText rather than
// on a single pdfjs text item, since pdfjs sometimes splits one number
// across two items ("22" arriving as "2" + "2") and an item on its own can't
// show what's next to it.
//
// Measured against stamps from a full test:patterns run before these rules
// existed: 27% of stamps landed on another size's number in a size list
// (rows were worst, at 71 of 79), and none of the 143 shaping-interval stamps
// landed on an actual interval.

import type { ResolvedSize } from "./resolveSize.js";

export interface SizeListSlot {
    // 1-indexed position of this number within its size list.
    slot: number;
    // How many positions the list has, counting "-"/"X" placeholders.
    length: number;
    listStart: number;
    listEnd: number;
}

export interface MatchContext {
    patternText: string;
    slots: Map<number, SizeListSlot>;
    resolved: ResolvedSize | null;
    // Offsets of numbers already already handled, which
    // nothing else may match.
    taken?: Set<number>;
    // Set when the page has no room for the note a 0 needs, so rows can't be
    // left out.
    keepAllRows?: boolean;
    // Stretches after a total that was moved off its gauge count to agree with
    // its repeats (see loneTotals.ts), and by how much: totals later in the
    // stretch are built on it, so they move by as much.
    totalShifts?: Array<{ start: number; end: number; by: number }>;
    // Where parts for only some sizes start (see findPartHeadings), the size
    // they were read for, and where the pattern's sections start: a part ends
    // with its section. Reading another size's numbers doesn't use them.
    partHeadings?: PartHeading[];
    partHeadingsFor?: { position: number; totalSizes: number } | undefined;
    sectionStarts?: number[];
    // Totals a count's repeats have to reach (see repeatSteps.ts): a part
    // list adding up to one is split for its new value.
    stepFixes?: Map<number, number>;
}

export interface PartHeading {
    end: number;
    // How many sizes the part is for, and which of them is the knitter's (0 if none).
    length: number;
    slot: number;
}

// Wording that a list has a part of its own ("Smallest 3 sizes only:"), so
// the part before it has ended.
const SIZE_WORDING = /\b(?:only|sizes?|smallest|largest|smaller|larger)\b/i;

// The most text between a part's heading and the start of the section it's
// for ("XL (2XL, 3XL) only: Sleeves Cast on ..."): a name, with no numbers.
const HEADING_TO_SECTION = /^[^\d]{0,40}$/;

// Which place in a size list is the knitter's: in a shorter list, the one the
// part it's in gives ("XXL (3XL, 4XL):" ... "12 (14, 16)"), or 0 for none. A
// part ends where a new section starts, if those are given, except the one its
// heading names just before it starts, and where other wording about sizes
// comes before the list.
export function knitterSlot(resolved: ResolvedSize, headings: PartHeading[], listStart: number, length: number, sectionStarts: number[] = [], text = ""): number {
    if (length === resolved.totalSizes) return resolved.position;
    const heading = headings.filter(h => h.end <= listStart).at(-1);
    if (!heading) return 0;
    if (SIZE_WORDING.test(text.slice(heading.end, listStart))) return 0;
    const named = (start: number) => text !== "" && HEADING_TO_SECTION.test(text.slice(heading.end, start));
    if (sectionStarts.some(start => start >= heading.end && start <= listStart && !named(start))) return 0;
    return heading.length === length ? heading.slot : 0;
}

// Claiming numbers for one stage, so the stages after it and the general rules
// leave them alone. alignSections lists who claims what, in order.
export function claim(context: MatchContext, offsets: Iterable<number>): void {
    context.taken ??= new Set();
    for (const offset of offsets) context.taken.add(offset);
}

// Every number in each stretch of text.
export function claimRanges(context: MatchContext, ranges: Iterable<{ start: number; end: number }>): void {
    for (const { start, end } of ranges) {
        claim(context, [...context.patternText.slice(start, end).matchAll(/\d+/g)].map(m => start + m.index));
    }
}

// The whole size list each number is in: in "2 (3, 3, 4)" the other 3 is
// another size's.
export function claimSizeLists(context: MatchContext, offsets: Iterable<number>): void {
    const lists = new Set([...offsets].map(offset => context.slots.get(offset)?.listStart));
    claim(context, [...context.slots].filter(([, slot]) => lists.has(slot.listStart)).map(([offset]) => offset));
}

export function isClaimed(context: MatchContext, offset: number): boolean {
    return context.taken?.has(offset) ?? false;
}

// A number, a decimal, or an ordinal ("4th" in "every 4th (4th, 6th) round").
const NUMBER_TOKEN = /\d+(?:\.\d+)?(?:st|nd|rd|th)?/y;
// Placeholders some patterns use for sizes a value doesn't apply to:
// "27 (-, -, 39, 37)" or "X (9) X (11) 13 (X)". They hold a position, so
// they count toward the list's length and alignment.
const PLACEHOLDER_TOKEN = /(?:-|–|X)(?![\w-])/y;
const SEPARATOR = /[\s,()[\]]*/y;
// Inside brackets, some patterns separate sizes with slashes instead of commas:
// "CO 202 (242 / 242 / 282 / 282), 322 (362 / 402 / 402 / 442) sts". Only a
// slash with spaces on both sides: "7 (7 1/2, 8)" has a fraction, not sizes.
// And only in a run of three or more numbers or dashes ("(- / 30 / - / 14)"),
// since two can be prose or a spaced fraction: "a cropped (3 / 4 length)
// sleeve", "7 (7 1 / 2, 8)".
const SLASH_SEPARATOR = /\s+\/\s+/y;
const SLASH_RUN = /\s+\/\s+(?:\d+(?:\.\d+)?|[-–X](?![\w-]))\s+\/\s+(?:\d|[-–X](?![\w-]))/y;

// How many brackets are still open after these separators, counting one the
// list started inside.
function openBrackets(separators: string[], startsInBracket: boolean): number {
    let depth = startsInBracket ? 1 : 0;
    for (const separator of separators) {
        for (const char of separator) {
            if (char === "(" || char === "[") depth++;
            else if ((char === ")" || char === "]") && depth > 0) depth--;
        }
    }
    return depth;
}

function readToken(text: string, at: number): { text: string; isNumber: boolean } | null {
    NUMBER_TOKEN.lastIndex = at;
    const number = NUMBER_TOKEN.exec(text);
    if (number) return { text: number[0], isNumber: true };
    PLACEHOLDER_TOKEN.lastIndex = at;
    const placeholder = PLACEHOLDER_TOKEN.exec(text);
    return placeholder ? { text: placeholder[0], isNumber: false } : null;
}

function precededByOpenBracket(text: string, at: number): boolean {
    return /[([]\s*$/.test(text.slice(Math.max(0, at - 3), at));
}

// Finds every bracketed size list ("56 (64, 72)", "38 (42) 48 (52)",
// "(192) 204 (218)", "16 (18, 20) (28, 30)") and records each number's slot.
// A run of numbers only counts as a size list if a bracket joins its first
// number to the rest, or the run opens with a bracket. That keeps prose
// like "Repeat Rounds 1 & 2, 6 (6, 7, 8)" from pulling the "2" into the
// list and shifting every slot after it by one.
export function findSizeListSlots(text: string): Map<number, SizeListSlot> {
    const slots = new Map<number, SizeListSlot>();
    const startRegex = /(?<![0-9.])\d/g;
    let start: RegExpExecArray | null;
    while ((start = startRegex.exec(text)) !== null) {
        const tokens: Array<{ start: number; text: string; isNumber: boolean }> = [];
        const separators: string[] = [];
        let at = start.index;
        while (true) {
            const token = readToken(text, at);
            if (!token) break;
            tokens.push({ start: at, ...token });
            at += token.text.length;
            SLASH_RUN.lastIndex = at;
            const inSlashRun = (separators.length > 0 && separators[separators.length - 1]!.includes("/")) || SLASH_RUN.test(text);
            SLASH_SEPARATOR.lastIndex = at;
            const slash = inSlashRun && openBrackets(separators, precededByOpenBracket(text, start.index)) > 0 ? SLASH_SEPARATOR.exec(text) : null;
            SEPARATOR.lastIndex = at;
            const separator = slash ? slash[0] : SEPARATOR.exec(text)![0];
            const next = separator ? readToken(text, at + separator.length) : null;
            if (!next) break;
            separators.push(separator);
            at += separator.length;
        }

        // A trailing placeholder only belongs to the list when a bracket
        // closes it ("(-)"); otherwise it's a dash in the prose, like the
        // one in "7 (8) – Only".
        while (tokens.length > 1 && !tokens[tokens.length - 1]!.isNumber) {
            const last = tokens[tokens.length - 1]!;
            if (/^\s*[)\]]/.test(text.slice(last.start + last.text.length))) break;
            tokens.pop();
            separators.pop();
        }
        while (tokens.length > 1 && !/[([]/.test(separators[0]!) && !precededByOpenBracket(text, tokens[0]!.start)) {
            tokens.shift();
            separators.shift();
        }
        // A page number the text runs straight into isn't a size: "Page 4
        // [109 (123, 129) (149, 155) sts:". Only into a square bracket that
        // opens a list with brackets of its own: in "page 4 (5, 6, 7)" or
        // "page 4 [5, 6, 7]" the page changes by size and the 4 is one.
        if (tokens.length > 2 && tokens[0]!.isNumber && /\bpage\s*$/i.test(text.slice(Math.max(0, tokens[0]!.start - 6), tokens[0]!.start))
            && /^\s*\[\s*$/.test(separators[0]!) && separators.slice(1).some(s => /[([]/.test(s))) {
            tokens.shift();
            separators.shift();
        }
        // Lists can open with a placeholder ("X (9) X (11) 13 (X)"), which the
        // digit-based scan above starts after. Take it in only when a bracket
        // joins it to the list, so a dash in the prose before a list
        // ("measurements – 5 (6, 7)") doesn't shift every slot by one.
        let leading: RegExpExecArray | null;
        while ((leading = /(?:^|[\s,([])(-|–|X)([\s,()[\]]*[([][\s,()[\]]*)$/.exec(text.slice(Math.max(0, tokens[0]!.start - 12), tokens[0]!.start))) !== null) {
            const placeholderStart = tokens[0]!.start - leading[2]!.length - leading[1]!.length;
            tokens.unshift({ start: placeholderStart, text: leading[1]!, isNumber: false });
            separators.unshift(leading[2]!);
        }

        const lastToken = tokens[tokens.length - 1]!;
        const listEnd = lastToken.start + lastToken.text.length;
        const isSizeList = tokens.length >= 2 && (separators.some(s => /[([]/.test(s)) || precededByOpenBracket(text, tokens[0]!.start));
        if (isSizeList) {
            tokens.forEach((token, i) => {
                if (token.isNumber) slots.set(token.start, { slot: i + 1, length: tokens.length, listStart: tokens[0]!.start, listEnd });
            });
        }
        startRegex.lastIndex = Math.max(listEnd, start.index + 1);
    }

    // Some patterns separate sizes with slashes instead ("cast on
    // 120/130/140/150/160 sts"). Three or more numbers are required, since
    // two is usually a fraction ("1/2 inch"). Slashes inside a bracketed list
    // were read with it above.
    const slashListRegex = /(?<![\d./])\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?){2,}(?![\d/])/g;
    let slashList: RegExpExecArray | null;
    while ((slashList = slashListRegex.exec(text)) !== null) {
        const numbers = [...slashList[0].matchAll(/\d+(?:\.\d+)?/g)];
        const listStart = slashList.index;
        if (numbers.some(number => (slots.get(listStart + number.index!)?.length ?? 0) > numbers.length)) continue;
        const listEnd = slashList.index + slashList[0].length;
        numbers.forEach((number, i) => {
            slots.set(listStart + number.index!, { slot: i + 1, length: numbers.length, listStart, listEnd });
        });
    }
    return slots;
}

// The digits at `offset` form a whole number: no digit or decimal part on
// either side ("1" isn't in "11", "8" isn't in "8.5"), and not buried inside
// a word ("2" in "k2tog", "8" in a URL like "ff_U8l2F"). One letter neighbor
// is fine: "K19(22,25)" is a real count, as is "4th".
function isWholeNumberAt(text: string, offset: number, numberText: string): boolean {
    if (text.slice(offset, offset + numberText.length) !== numberText) return false;
    const before = text.slice(Math.max(0, offset - 2), offset);
    const after = text.slice(offset + numberText.length, offset + numberText.length + 2);
    if (/\d$/.test(before) || /^\d/.test(after)) return false;
    if (/\d\.$/.test(before) || /^\.\d/.test(after)) return false;
    const letterBefore = /[A-Za-z_]$/.test(before);
    const letterAfter = /^[A-Za-z_]/.test(after) && !/^(?:st|nd|rd|th)\b/i.test(text.slice(offset + numberText.length, offset + numberText.length + 3));
    return !(letterBefore && letterAfter);
}

// Shaping counts aren't printed with a label of their own, so they only
// count where the sentence is clearly about repeats:
// - event count: "N more times", "another N (...) times", "a total of N"
// - interval: "every N" / "every Nth"
// - plain rows between shaping rows: "Work N rounds" after a decrease or
//   increase round is described, and the "these N rounds" they repeat with
// Anywhere else, the same small number is far more likely a row label
// ("Row 2"), a stitch instruction ("k2tog") or a measurement.
// Not a label ("Work 6 Rounds:") or a range of them ("rounds 1-6").
const PLAIN_ROWS_AFTER_REGEX = /^[\s)\]]*(?:more\s+|plain\s+|even\s+)?(?:rounds?|rows?|rnds?)\b(?!\s*:)(?!\s*\d+\s*[-\u2013])/i;
// "dec", "decs", "decrease", "decreased", "decreasing", "increases"; not
// "inches" or "including".
const SHAPING_WORD_REGEX = /\b(?:dec|inc)(?:s|reases?|reased|reasing)?\b/i;
// How far back the decrease or increase round has to be described.
const SHAPING_ROW_REACH = 300;

function isInRepeatContext(text: string, start: number, end: number, type: string): boolean {
    const before = text.slice(Math.max(0, start - 25), start);
    const after = text.slice(end, end + 30);
    if (type === "shaping_event_count" || type === "heel_repeat") {
        return /^[\s)\]]*(?:more\s+|additional\s+|further\s+|extra\s+)?(?:ti|\uFFFD)mes\b/i.test(after)
            || /\btotal\s+of\s*$/i.test(before);
    }
    if (type === "shaping_interval") {
        return /\bevery\s*$/i.test(before);
    }
    // "Work these 7 rounds 8 times": the plain rounds and the shaping round.
    if (type === "shaping_repeat_rows") {
        return /\b(?:these|last)\s*$/i.test(before) && PLAIN_ROWS_AFTER_REGEX.test(after);
    }
    if (type === "shaping_plain_rows") {
        return /\b(?:work|knit)\s*$/i.test(before)
            && PLAIN_ROWS_AFTER_REGEX.test(after)
            && SHAPING_WORD_REGEX.test(text.slice(Math.max(0, start - SHAPING_ROW_REACH), start));
    }
    return true;
}

// A count followed directly by its unit says what it counts: "28 (32, 36)
// rows" can't be a stitch count, even in a section that also has 28 stitches.
// Without this both new numbers were drawn on top of each other. U+FFFD is a
// ligature the PDF's font can't decode ("s\uFFFDtches"). A row label starting
// the next instruction ("34 (38, 42) Rows:", "56 Round 1:") isn't a unit.
export const ROW_UNIT_REGEX = /^[\s)\]]*(?:rows?|rounds?|rnds?)\b(?!\s*[:\d])/i;
export const STITCH_UNIT_REGEX = /^[\s)\]]*(?:sts?|s(?:ti|\uFFFD)tch(?:es)?)\b/i;

function hasOtherUnit(text: string, end: number, type: string): boolean {
    const after = text.slice(end, end + 25);
    if (type === "stitches" || type === "heel_stitches") return ROW_UNIT_REGEX.test(after);
    if (type === "rows") return STITCH_UNIT_REGEX.test(after);
    return false;
}

function isPickup(text: string, start: number, end: number): boolean {
    return /\b(?:pick(?:ed)?\s+up(?:\s+and\s+knit)?|k\s?tbl(?:\s+the)?(?:\s+next)?)\s*$/i.test(text.slice(Math.max(0, start - 30), start))
        || /^[\s)\]]*(?:more\s+)?(?:(?:sts|s(?:ti|\uFFFD)tches)\s+)?picked\s+up\b/i.test(text.slice(end, end + 35));
}

// "Shift beginning of round (BOR): remove marker, k15": the stitches knit to get
// from the middle of a sock's sole to its side.
function isRoundShift(text: string, start: number): boolean {
    return /\b(?:shift|move)\s+(?:the\s+)?(?:beginning\s+of\s+(?:the\s+)?round|BOR)\b[^.]{0,40}\bk(?:nit)?\s*$/i.test(text.slice(Math.max(0, start - 90), start));
}

// Needle sizes and measurements are never counts: "4 mm [US6] needles", "US
// size 8", "#8 needles", "18.5 (19) cm", "8” from the cuff", "8½". Changing one
// would put the knitter on the wrong needles or the wrong length.
const NEEDLE_SIZE_REGEX = /(?:\b(?:US|UK)|\bsize|\bno\.|#)\s*$/i;
const FRACTION = String.raw`(?:[¼½¾⅓⅔⅛⅜⅝⅞]|[-\s]\d\/\d)`;
const MEASUREMENT_REGEX = new RegExp(String.raw`^(?:${FRACTION}|[\s)\]]*(?:mm\b|cm\b|inch(?:es)?\b|in\.|["”″]|''|’’))`, "i");
// The name of a size to make: "4XL", "6-12 mo", "2-4 yrs", "12 Month". Not "2x",
// which can mean twice, or "900 XL", where a table's next row starts.
const SIZE_NAME_REGEX = /^(?:X+[SL]\b|(?:\s?[-–]\s?\d+)?\s?(?:mos?|mths?|months?|yrs?|years?)\b)/i;

// "K to 2 stitches before M4": a marker's name, or "M1" for make one. Not "M 4"
// or "S36, M40, L44", which can be size M and a count.
const MARKER_NAME_REGEX = /(?:^|[^A-Za-z])M$/i;

export function isSizeOrMeasurement(text: string, start: number, end: number): boolean {
    return SIZE_NAME_REGEX.test(text.slice(end, end + 16)) || NEEDLE_SIZE_REGEX.test(text.slice(Math.max(0, start - 8), start)) || MEASUREMENT_REGEX.test(text.slice(end, end + 12));
}

// "Round 5:", "Row 6- ", "back to row 4": which row it is, not how many. A
// range ("Rounds 2-12") can set a section's length, so its end isn't a label
// (but see below), and neither is the row a section is worked to ("through
// Round 36", "until you have completed Row 78") unless that's part of a repeat.
// In "Work Rounds 1-2 a total of 8 times" they only say which rounds, so both
// are labels.
const WORKED_TO_REGEX = /\b(?:through|until|complet(?:e|ed|ing)|end(?:ing)?\s+(?:with|after|on))\s+(?:[a-z]+\s+){0,4}(?:row|round|rnd)s?\s*$/i;
// "Rows 3, 4 and 12", "Rounds 1-4 and 9-12", "Row 1 to 12". After a single "round",
// only a range: in "round 1 and 12 sts" the 12 is something else.
const UNIT = String.raw`(?:(?:row|round|rnd)s?\s+)?`;
const ROW_LIST_REGEX = new RegExp(String.raw`\b(?:(?:rows|rounds|rnds)\s+\d+(?:\s*(?:,\s*(?:(?:and|&)\s*)?|[–—&-]|(?:and|to|through)\b)\s*${UNIT}\d+)+|(?:row|round|rnd)\s+\d+\s*(?:[–—-]|(?:to|through)\b)\s*\d+)`, "gi");
// "Work Rounds 1-2, 12 times", "rounds 1 and 2, 40 sts": a count after the list.
const COUNT_UNIT_REGEX = /^[\s)\]]*(?:more\b|(?:ti|�)mes\b|rows?\b|rounds?\b|rnds?\b)/i;

// "WS Rows 1-5" or "Rows 1-5 (WS)" is every other row, so its end isn't a length.
const ONE_SIDE_REGEX = /\b(?:RS|WS)\)?\s*$/i;
const SIDE_AFTER_REGEX = /^\s*\(\s*(?:RS|WS)\s*\)/i;
// "RS and WS Rows 1-5" is every row.
const BOTH_SIDES_REGEX = /\b(?:RS|WS)\s*(?:\/|&|and)\s*(?:RS|WS)\)?\s*$/i;

// Whether a number is in a list or range of rows that's only mentioned. Undefined
// if it isn't in one.
function isListedRow(text: string, start: number, end: number): boolean | undefined {
    const from = Math.max(0, start - 80);
    const list = [...text.slice(from, end + 40).matchAll(ROW_LIST_REGEX)].find(m => from + m.index < start && from + m.index + m[0].length >= end);
    if (!list) return undefined;
    const after = text.slice(end, end + 40);
    const listStart = from + list.index;
    if (listStart + list[0].length > end) return true;
    if (COUNT_UNIT_REGEX.test(after) || STITCH_UNIT_REGEX.test(after)) return undefined;
    // "Rounds 2-12: knit" is eleven rounds written out, not a mention of them.
    const range = /^([a-z]+\s+)\d+\s*(?:[–—-]|to\b|through\b)\s*\d+$/i.exec(list[0]);
    if (range && /^\s*(?:\([^)]*\)\s*)?:/.test(after)) {
        const before = text.slice(Math.max(0, listStart - 16), listStart);
        return (ONE_SIDE_REGEX.test(before) && !BOTH_SIDES_REGEX.test(before)) || SIDE_AFTER_REGEX.test(after);
    }
    return !(range && isWorkedTo(text.slice(Math.max(0, listStart - 60), listStart) + range[1]));
}

function isWorkedTo(before: string): boolean {
    return WORKED_TO_REGEX.test(before) && !/\brep(?:eat)?\b[^.]*$/i.test(before);
}

export function isRowLabel(text: string, start: number, end: number): boolean {
    const listed = isListedRow(text, start, end);
    if (listed !== undefined) return listed;
    const before = text.slice(Math.max(0, start - 60), start);
    if (!/\b(?:row|round|rnd)\s*$/i.test(before)) return false;
    return !isWorkedTo(before) || /^\s*:/.test(text.slice(end, end + 3));
}

// "K3, P to the last 3 sts, K3", "cast on 48": stitches being worked, so never a
// row count, unless the unit says so ("knit 28 (32) rows", "knit 12 more rounds").
const STITCH_INSTRUCTION_REGEX = /(?:^|[^A-Za-z])(?:k|p|knit|purl|sl|slip|co|bo|cast\s+on|bind\s+off)\s*$/i;
export const WORKED_ROWS_REGEX = /^[\s)\]]*(?:(?:more|additional|further|extra|plain|even|straight|full|garter|stockinette|stocking|reverse|rib|ribbed|ribbing|stitch)\s+){0,4}(?:rows?|rounds?|rnds?)\b(?!\s*[:\d])/i;

export function isStitchInstruction(text: string, start: number, end: number): boolean {
    return STITCH_INSTRUCTION_REGEX.test(text.slice(Math.max(0, start - 12), start)) && !WORKED_ROWS_REGEX.test(text.slice(end, end + 60));
}

// "Just before the 4th buttonhole": which one it is, not how many. Superscripts
// come out of the PDF with a space ("4 th"). Patterns misprint these ("84nd"),
// so only "st" goes by the number: "21st" is one, "48st" and "21 st" are stitches.
export function isOrdinal(text: string, end: number, numberText: string): boolean {
    const after = text.slice(end, end + 4);
    return /^\s?(?:nd|rd|th)\b/i.test(after) || (/^st\b/i.test(after) && /(?:^|[^1])1$/.test(numberText));
}

// Whether a size list's number is the knitter's: its slot in a list of every
// size, or in a shorter list after a heading that says which sizes it's for.
export function isKnittersSlot(context: MatchContext, slot: SizeListSlot): boolean {
    const { resolved } = context;
    if (!resolved) return false;
    const forThisSize = !context.partHeadingsFor || (context.partHeadingsFor.position === resolved.position && context.partHeadingsFor.totalSizes === resolved.totalSizes);
    return slot.slot === knitterSlot(resolved, forThisSize ? context.partHeadings ?? [] : [], slot.listStart, slot.length, context.sectionStarts, context.patternText);
}

export function isAcceptableMatch(context: MatchContext, offset: number, numberText: string, type: string): boolean {
    const { patternText, slots, resolved } = context;
    if (isClaimed(context, offset)) return false;
    if (offset < 0 || !isWholeNumberAt(patternText, offset, numberText)) return false;

    const slot = slots.get(offset);
    // Without a resolved size there's no way to tell which slot is the
    // knitter's, so list positions aren't checked at all (same as before
    // these rules). Lists that don't cover every size (subset clauses like
    // "Sizes 1, 3, 6, 7 only:") count only after a heading that says which
    // sizes they're for: a missed stamp beats one on another size's number.
    if (slot && resolved && !isKnittersSlot(context, slot)) return false;

    // A heel and its gusset have many small numbers, so they only count in the
    // knitter's slot of a size list. Anywhere else they're too easily
    // something different, like a row number or the 21 in a "2007-21" footer.
    // Short rows are often the same for every size ("Sl1, p5, p2tog"), so those
    // go by the "p" or "k" right before the number instead.
    if (type === "heel_row") {
        if (!/(?:^|[^A-Za-z])[pk]$/i.test(patternText.slice(Math.max(0, (slot?.listStart ?? offset) - 2), slot?.listStart ?? offset))) return false;
    } else if ((type.startsWith("heel_") || type === "round_shift" || type === "listed") && !(slot && resolved)) return false;

    if (!slot && isRowLabel(patternText, offset, offset + numberText.length)) return false;
    const start = slot ? slot.listStart : offset;
    const end = slot ? slot.listEnd : offset + numberText.length;
    if (numberText.length === 1 && MARKER_NAME_REGEX.test(patternText.slice(Math.max(0, start - 2), start))) return false;
    if (isSizeOrMeasurement(patternText, start, end) || hasOtherUnit(patternText, end, type)) return false;
    if (type === "rows" && isStitchInstruction(patternText, start, end)) return false;
    if ((type === "rows" || type === "stitches") && isOrdinal(patternText, offset + numberText.length, numberText)) return false;
    // Picked-up stitches can match another count in one size and not the next
    // (16 picked up beside a 16-stitch heel), so they're told apart by wording.
    if (type === "heel_pickup" && !isPickup(patternText, start, end)) return false;
    if (type === "heel_stitches" && isPickup(patternText, start, end)) return false;
    if (type === "round_shift" && !isRoundShift(patternText, start)) return false;
    if (type === "heel_stitches" && isRoundShift(patternText, start)) return false;
    if (type === "heel_rows" && !ROW_UNIT_REGEX.test(patternText.slice(end, end + 25))) return false;
    return isInRepeatContext(patternText, start, end, type);
}

// "2 more times", "an additional 2 (3, 4) times": on top of one already worked.
export function isMoreTimes(context: MatchContext, offset: number, numberText: string): boolean {
    const slot = context.slots.get(offset);
    const before = context.patternText.slice(0, slot?.listStart ?? offset).slice(-20);
    const after = context.patternText.slice(slot?.listEnd ?? offset + numberText.length).slice(0, 30);
    return /^[\s)\]]*(?:more|additional|further|extra)\s+(?:ti|\uFFFD)mes\b/i.test(after)
        || (/\b(?:another|additional|further|extra)\s*$/i.test(before) && /^[\s)\]]*(?:ti|\uFFFD)mes\b/i.test(after));
}

// Returns the index within `str` (a text item starting at `itemOffset` in
// patternText) of the first occurrence of numberText that passes
// isAcceptableMatch, or -1. Checks every occurrence, not just the first:
// in "29 (33, 33, 33, 37)" the knitter's 33 may be the second or third one.
export function findAcceptableNumberIndex(str: string, itemOffset: number, numberText: string, type: string, context: MatchContext, from = 0): number {
    if (itemOffset < 0) return -1;
    while (true) {
        const index = str.indexOf(numberText, from);
        if (index === -1) return -1;
        if (isAcceptableMatch(context, itemOffset + index, numberText, type)) return index;
        from = index + 1;
    }
}
