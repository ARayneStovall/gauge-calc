// Resolves a knitter's preferredSizeLabel (e.g. "S") to a concrete 1-indexed
// position in the pattern's own size list — deterministically, in code,
// rather than asking the LLM to find and count a bracketed size list itself.
// Repeated review of real extraction failures showed the model miscounting
// bracket positions (especially in patterns with no letter labels, just
// plain numbers) far more reliably than it should for a task that's really
// just "find this list, count to this label" — exactly the kind of counting
// task deterministic code does perfectly and an LLM does inconsistently.

import { findSizeListSlots } from "./matchRules.js";
import type { MatchContext } from "./matchRules.js";

const FEWEST_AGREEING_COUNTS = 3;

// Finds a size position from the parser's stitch counts when the pattern uses
// no recognizable size labels. The same count must identify the same slot in
// at least three size lists.
export function sizeFromCounts(context: MatchContext, counts: number[]): { position: number; totalSizes: number } | null {
    const tally = new Map<string, Set<number>>();
    for (const [offset, { slot, length }] of context.slots) {
        const value = Number(/^\d+/.exec(context.patternText.slice(offset, offset + 6))?.[0]);
        if (!counts.includes(value)) continue;
        const key = `${slot}/${length}`;
        const values = tally.get(key) ?? new Set<number>();
        values.add(value);
        tally.set(key, values);
    }
    const ranked = [...tally].sort((a, b) => b[1].size - a[1].size);
    const [best, second] = ranked;
    if (!best || best[1].size < FEWEST_AGREEING_COUNTS || best[1].size === second?.[1].size) return null;
    const [position, totalSizes] = best[0].split("/").map(Number) as [number, number];
    return { position, totalSizes };
}

export interface ResolvedSize {
    position: number;
    totalSizes: number;
    labels: string[];
    matchedLabel: string | null;
    // Maps a category word (e.g. "adult") to the 0-indexed position in
    // `labels` where that category's own label run began — only present when
    // the size list itself declared the split inline (e.g. "...8-10 yrs,
    // Adult XS, S, SM, ..."). Lets findSizeSubsetClauses resolve a later
    // "Adult sizes:" clause against the same split point.
    categoryMarkers?: Record<string, number> | undefined;
    // Where the "Sizing" heading ends, if the list is a run of sizes straight
    // after one. Then no "size" before it is the list or a clause, and the
    // first one after it can be a clause (see findSizeSubsetClauses). A
    // "Sizing:" list in words leaves this out and is treated as before.
    sizingHeadingEnd?: number;
}

// One subset-scoping clause found in the pattern body (e.g. "Sizes 1, 3, 6, 7
// only:", "ALL SIZES EXCEPT XL:", "Adult sizes:") — see findSizeSubsetClauses.
export interface SubsetClause {
    headerText: string;
    isMember: boolean;
    localPosition: number | null;
    subsetSize: number;
}

// Matches the vocabulary of size labels actually seen across sample patterns:
// plain numbers (1, 2, 3...), X-prefixed S/L (XXS, XS, S, L, XL, XXL...), M,
// numeric-prefixed XL sizes (2XL, 3XL...), and compound in-between sizes (SM,
// ML — e.g. "XS, S, SM, M, ML, L, XL, XXL"). Deliberately narrow — a token
// that doesn't look like a size label ends the list, which is what lets scanning
// stop cleanly before trailing text like "To Fit:" or "MEASUREMENTS". Without
// SM/ML here, a list using them truncated after just "XS, S" (a tank's real
// list) and fell back to a longer but wrong run elsewhere in the text
// (the "To Fit Bust" measurement numbers) — SM/ML were previously only
// recognized by the separate prose-list strategy below, not this one.
// Some patterns shorten 2XL to 2L ("XXS (XS, S, M, L, XL, 2L, 3XL, 4XL)"), and
// others to 2X, going on from 1X ("S, M, L, XL, 1X").
const SIZE_LABEL_REGEX = /^(?:\d{1,2}|X{0,3}S|M|X{0,3}L|\d{1,2}X{1,2}L|[2-6]L|SM|ML)$/i;
// Only with a capital: "1x (2x, 3x)" counts repeats.
const NUMBERED_X_REGEX = /^[1-6]X$/;
// Sizes written out, on their own or among the letters ("Extra Small (Small,
// Medium, Large, 1X)"). Only capitalized: "small and large" is prose.
const SIZE_WORD_REGEX = /^(?:(?:(?:Extra|EXTRA)[\u0001-])?(?:Small|SMALL|Large|LARGE)|Medium|MEDIUM)$/;

function isSizeLabel(token: string): boolean {
    return SIZE_LABEL_REGEX.test(token) || NUMBERED_X_REGEX.test(token) || SIZE_WORD_REGEX.test(token);
}

// Keeps "Extra Small" in one piece when a list is split at its spaces.
function joinSizeWords(text: string): string {
    return text.replace(/\b(Extra|EXTRA)\s+(?=(?:Small|SMALL|Large|LARGE)\b)/g, "$1\u0001");
}

// pdfjs occasionally splits one word across two text items with a stray space
// in between (the same font-kerning artifact documented in pipeline/sectionRanges.ts),
// e.g. "Size" extracted as "Si ze". Tolerating optional internal whitespace
// in the keyword itself catches that without needing a second pass.
const SIZE_KEYWORD_REGEX = /\bs\s*i\s*z\s*e\s*s?\b/gi;
// The main list can also follow a "Sizing" heading ("Sizing (XS) S (M) L (XL)
// To fit..."), but only when the sizes start straight after it: "Sizing chart:
// 30 32 34 36 38 40 42 in" isn't a list of sizes.
const SIZE_LIST_KEYWORD_REGEX = /\bs\s*i\s*z\s*(?:e\s*s?|i\s*n\s*g)\b/gi;

// Two letter sizes joined by a slash, read as one combined size: "(XXS/XS) S
// (M/L) XL/2XL" is four sizes when the pattern's lists have four numbers.
function isCombinedSize(token: string): boolean {
    const parts = token.split("/");
    return parts.length === 2 && parts.every(part => isSizeLabel(part) && !/^\d+$/.test(part));
}

function extractLabelRun(windowText: string, joinCombinedSizes = false, startAtOnce = false): string[] {
    // Square brackets group sizes the same way round ones do ("XS (S M L) [XL
    // XXL XXXL]"). A note in brackets right after the keyword is prose, not
    // sizes: "Sizes: (Intended to fit with some positive ease.) XS (S M L)".
    // Unless all it holds are sizes: "Sizes: (Small, Medium, Large)".
    const stripped = joinSizeWords(windowText)
        .replace(/^\s*:?\s*\((?=[^()]*[a-z]{3})([^()]{0,250})\)/, (note: string, inside: string) =>
            inside.split(/[,\s/]+/).filter(Boolean).every(isSizeLabel) ? note : " ")
        .replace(/[([]/g, " ( ")
        .replace(/[)\]]/g, " ) ");
    // A combined size can end the sentence ("XL/2XL."): the full stop then ends
    // the list.
    const tokens = stripped.split(/[,\s]+/)
        .flatMap(token => {
            const bare = token.replace(/[.;:]+$/, "");
            if (!joinCombinedSizes || !isCombinedSize(bare.replace(/["”″]$/, ""))) return token.split("/");
            return bare === token ? [token] : [bare, "."];
        })
        .filter(Boolean);
    const labels: string[] = [];
    let skipped = 0;
    const maxSkipped = startAtOnce ? 0 : 6;
    let openBrackets = 0;
    // Once the run starts, it must stay consistently all-numeric or
    // all-letter-based — a lone stray digit (e.g. a page-number artifact
    // that slipped past extractPatternText, or vice versa) shouldn't be
    // able to extend or contaminate a list of the other kind.
    let runIsNumeric: boolean | null = null;
    for (const rawToken of tokens) {
        if (rawToken === "(") { openBrackets++; continue; }
        if (rawToken === ")") { openBrackets = Math.max(0, openBrackets - 1); continue; }
        // Sizes named by a measurement can end in an inch mark, which ends the
        // list ("31 (33.25, 36) [48, 52]\" at bust") once it has two sizes. A
        // lone one before the list is skipped ("Sizes to fit 32\" chest: XS").
        const token = rawToken.replace(/["”″]$/, "");
        const endsList = token !== rawToken;
        const isNumeric = /^\d+$/.test(token);
        // Sizes named by a measurement can go on in decimals ("31 (33.25, 36,
        // 38.5)"), but only in a list of measurements: inside a bracket, every
        // size so far 20 or more, and growing. A decimal can't start a list
        // ("4.5 mm"), or follow a needle size ("US 7 (4.5 mm)"), numbered sizes
        // ("1 (2, 3, 4) 32.5") or a closed list ("36 (40, 44) 91.5 cm").
        const isMeasurement: boolean = runIsNumeric === true && openBrackets > 0 && /^\d{1,2}\.\d{1,2}$/.test(token)
            && labels.every(label => Number(label) >= 20) && Number(token) > Number(labels[labels.length - 1]);
        if (endsList && labels.length === 0 && skipped < maxSkipped) {
            skipped++;
        } else if (isMeasurement || ((isSizeLabel(token) || isCombinedSize(token)) && (runIsNumeric === null || runIsNumeric === isNumeric))) {
            labels.push(token.replace(/\u0001/g, " "));
            runIsNumeric = isMeasurement || isNumeric;
            if (endsList) break;
        } else if (labels.length === 0 && skipped < maxSkipped) {
            // Tolerate a few leading non-label tokens (e.g. "&", "FINISHED",
            // "MEASUREMENTS", or a stray "Si"/"ze" fragment from a second,
            // noisier match of the same keyword) before the real list starts.
            skipped++;
        } else {
            break;
        }
    }
    return labels;
}

interface LabelRun {
    labels: string[];
    sizingHeadingEnd: number | null;
}

function hasSizeWords(labels: string[]): boolean {
    return labels.some(label => label.split("/").some(part => SIZE_WORD_REGEX.test(part.replace(" ", "\u0001"))));
}

// Scans every occurrence of "size"/"sizes"/"sizing" in the text (not just the
// first — the first hit is frequently unrelated body prose, e.g. "this pattern
// comes in multiple sizes...") and keeps whichever occurrence's following text
// parses into the longest run of size-label-shaped tokens. After "Sizing" the
// sizes have to start at once, and the run only counts if the pattern prints
// lists that long: "Sizing 30 32 34 ... in bust" is a row of measurements.
function longestLabelRun(patternText: string, joinCombinedSizes: boolean): LabelRun {
    let best: LabelRun = { labels: [], sizingHeadingEnd: null };
    let match: RegExpExecArray | null;
    SIZE_LIST_KEYWORD_REGEX.lastIndex = 0;
    while ((match = SIZE_LIST_KEYWORD_REGEX.exec(patternText)) !== null) {
        const windowStart = match.index + match[0].length;
        const isSizing = /g$/i.test(match[0]);
        const window = patternText.slice(windowStart, windowStart + 300);
        const labels = isSizing ? extractLabelRun(window.replace(/^\s*:/, ""), joinCombinedSizes, true) : extractLabelRun(window, joinCombinedSizes);
        if (labels.length <= best.labels.length) continue;
        // Words for sizes can be prose too ("Adult Small/Medium"), so they're
        // checked the same way.
        if ((isSizing || hasSizeWords(labels)) && !isUsedInPattern(patternText, labels.length)) continue;
        best = { labels, sizingHeadingEnd: isSizing ? windowStart : null };
    }
    return best;
}

// Sizes joined by a slash ("XXS/XS") are read as one size only when the
// pattern's own lists have that many numbers and not as many as the sizes
// read apart; otherwise a slash separates sizes, as it always did. A longer
// joined run after "Sizing" wins outright: longestLabelRun has already checked
// it against the pattern's lists, and the run read apart failed that check.
function findSizeLabelList(patternText: string): LabelRun | null {
    const apart = longestLabelRun(patternText, false);
    const joined = longestLabelRun(patternText, true);
    let best = apart;
    if (joined.labels.length >= 2 && joined.labels.length !== apart.labels.length) {
        const listCounts = countListsByLength(patternText);
        const isUsed = (length: number) => (listCounts.get(length) ?? 0) >= FEWEST_MATCHING_LISTS;
        const isCheckedSizing = joined.sizingHeadingEnd !== null && joined.labels.length > apart.labels.length;
        if (isCheckedSizing || (isUsed(joined.labels.length) && !isUsed(apart.labels.length))) best = joined;
    }
    return best.labels.length >= 2 ? best : null;
}

// A second detection strategy for patterns that disclose sizes only via a
// measurements table — e.g. "S – 7” M – 8” L – 9”" — with no "size"/"sizes"
// keyword anywhere nearby for findSizeLabelList to anchor on at all
// (one sock pattern is exactly this: its only size list is under a "FINISHED
// MEASUREMENTS (FOOT CIRCUMFERENCE)" heading). Looks for a run of at least
// two adjacent "LABEL - measurement" pairs and returns the labels in order.
const MEASUREMENT_PAIR_REGEX = /(?<![\w])(\d{1,2}X{1,2}L|X{0,3}[SML])\s*[-–]\s*\d+(?:\.\d+)?/gi;

function findMeasurementTableLabelList(patternText: string): string[] | null {
    const matches = [...patternText.matchAll(MEASUREMENT_PAIR_REGEX)];
    if (matches.length < 2) return null;

    // Adjacent pairs sit right next to each other in the text (just a little
    // whitespace between); a bigger gap means a new, unrelated run started —
    // keep whichever run is longest.
    let bestRun: string[] = [];
    let currentRun: string[] = [];
    let lastEnd = -1;
    for (const m of matches) {
        const start = m.index!;
        if (lastEnd !== -1 && start - lastEnd > 15) {
            if (currentRun.length > bestRun.length) bestRun = currentRun;
            currentRun = [];
        }
        currentRun.push(m[1]!);
        lastEnd = start + m[0].length;
    }
    if (currentRun.length > bestRun.length) bestRun = currentRun;

    return bestRun.length >= 2 ? bestRun : null;
}

// A third detection strategy for patterns (e.g. some designers) that state
// their full size list as prose right after a "sizing:" heading, mixing
// word-based child-size ranges ("0-6 mo", "1-2 yrs") with standard and
// compound adult letter labels ("XS, S, SM, M, ML, L, XL..."). Neither
// earlier strategy can parse this: findSizeLabelList's token vocabulary has
// no notion of a two-word age range, and there's no "LABEL - measurement"
// table to anchor on. Requires the colon immediately after "sizing" (no
// intervening word) so this doesn't fire on "sizing notes:" or "sizing
// table:" headings elsewhere in the same patterns, which aren't the list.
const SIZING_HEADING_REGEX = /\bsizing\s*:/gi;

// A single size-list token: a word-based child/baby age range, a named
// child-size word (some patterns label sizes "Newborn (Baby, Toddler,
// Child, Adult S, M, L)" instead of age ranges), a compound adult label
// (SM, ML — sits between the standard letters in this vocabulary), or the
// same plain-letter/numeric-prefixed vocabulary as SIZE_LABEL_REGEX above.
const PROSE_SIZE_TOKEN_REGEX = /^(?:\d{1,2}\s*-\s*\d{1,2}\s*(?:months?|mos?|years?|yrs?)|\d{1,2}X{1,2}L|SM|ML|X{0,3}S|M|X{0,3}L|Newborn|Preemie|Infant|Baby|Toddler|Child|Kids?|Youth|Teen)$/i;

function extractProseLabelRun(windowText: string): { labels: string[]; categoryMarkers: Record<string, number> } {
    // Parens are just visual grouping around the same comma-separated list
    // ("0-6 mo (6-12 mo, 1-2 yrs, ...)"), so folding them into commas lets a
    // single comma-split produce the right tokens without losing the age
    // ranges' internal spaces the way whitespace-splitting would.
    const tokens = windowText.replace(/[()]/g, ",").split(",").map(t => t.trim()).filter(Boolean);
    const labels: string[] = [];
    const categoryMarkers: Record<string, number> = {};
    for (const token of tokens) {
        // "Adult"/"Child" sometimes prefixes the first label of that
        // category inline ("8-10 yrs, Adult XS, S, ...") as a category
        // marker, not a size — recorded (not just stripped) so a later
        // "Adult sizes:"/"Child sizes:" body clause can be resolved against
        // the same split point.
        const categoryMatch = token.match(/^(adult|child)\s+(.+)$/i);
        const candidate = categoryMatch ? categoryMatch[2]! : token;
        if (PROSE_SIZE_TOKEN_REGEX.test(candidate)) {
            if (categoryMatch) categoryMarkers[categoryMatch[1]!.toLowerCase()] = labels.length;
            labels.push(candidate);
        } else {
            break;
        }
    }
    return { labels, categoryMarkers };
}

function findProseSizeLabelList(patternText: string): { labels: string[]; categoryMarkers: Record<string, number> } | null {
    let best: { labels: string[]; categoryMarkers: Record<string, number> } = { labels: [], categoryMarkers: {} };
    let match: RegExpExecArray | null;
    SIZING_HEADING_REGEX.lastIndex = 0;
    while ((match = SIZING_HEADING_REGEX.exec(patternText)) !== null) {
        const windowStart = match.index + match[0].length;
        const window = patternText.slice(windowStart, windowStart + 400);
        const result = extractProseLabelRun(window);
        if (result.labels.length > best.labels.length) best = result;
    }
    return best.labels.length >= 2 ? best : null;
}

// A last strategy for "Sizes:" lists in words none of the others know, tried
// only when they all find nothing:
// - lettered sizes ("A (B, C, D) (E, F, G)"), which have to run in order from
//   A, since a single letter could be anything;
// - baby and child ages ("NB (6 Month, 12 Month)").
const SIZES_HEADING_REGEX = /\bsizes?\s*:/gi;
const AGE_LABEL_REGEX = /^(?:NB|newborn|preemie|\d{1,2}(?:\s*-\s*\d{1,2})?\s*(?:months?|mos?|years?|yrs?))(?![\w-])/i;

function findNamedSizeLabelList(patternText: string): string[] | null {
    let best: string[] = [];
    for (const heading of patternText.matchAll(SIZES_HEADING_REGEX)) {
        const start = heading.index + heading[0].length;
        const tokens = patternText.slice(start, start + 300).replace(/[()]/g, ",").split(/[,/]/).map(t => t.trim()).filter(Boolean);
        for (const labelAt of [
            (token: string, i: number) => (new RegExp(`^${String.fromCharCode(65 + i)}(?![\\w-])`).exec(token)?.[0]),
            (token: string) => AGE_LABEL_REGEX.exec(token)?.[0],
        ]) {
            const labels: string[] = [];
            for (const token of tokens) {
                const label = labels.length < 26 ? labelAt(token, labels.length) : undefined;
                if (!label) break;
                labels.push(label);
                // The list's last size can run straight into the next sentence.
                if (label.length < token.length) break;
            }
            if (labels.length > best.length) best = labels;
        }
    }
    return best.length >= 2 ? best : null;
}

// Sizes named in words, close after a sizes heading: "SIZES ... Baby (Toddler,
// Kid, Adult Small/Medium, Adult Large) To fit". Words like these could be any
// prose, so a list only counts when the instructions print size lists of the
// same length (see isUsedInPattern). Tried after every other strategy. The
// heading is "SIZE"/"SIZES" in capitals or "Size(s):", never a needle or hook
// size, whose window can run into the yarn ("Malabrigo Rios (Pollen, Teal)").
// The first size is the one word just before the bracket, so a heading in
// capitals before it ("SIZE GUIDE Baby (Toddler, ...)") stays out.
const WORD_SIZE_REGEX = /(?<![A-Za-z/-])([A-Z][A-Za-z/-]*) ?\(([^()]{3,160})\)/g;
const WORD_SIZE_LABEL = /^[A-Z][A-Za-z/-]*(?: [A-Za-z/-]+){0,2}$/;
const WORD_SIZE_HEADING = /\bSIZES?\b|\b[Ss]izes?\s*:/g;

function findWordSizeLabelList(patternText: string): string[] | null {
    let listCounts: ReadonlyMap<number, number> | undefined;
    for (const keyword of patternText.matchAll(WORD_SIZE_HEADING)) {
        if (/\b(?:needle|hook)\s*$/i.test(patternText.slice(Math.max(0, keyword.index - 12), keyword.index))) continue;
        const start = keyword.index + keyword[0].length;
        const window = patternText.slice(start, start + 300);
        for (const match of window.matchAll(WORD_SIZE_REGEX)) {
            const labels = [match[1]!, ...match[2]!.split(",").map(label => label.trim())];
            if (labels.length < 3 || !labels.every(label => WORD_SIZE_LABEL.test(label))) continue;
            listCounts ??= countListsByLength(patternText);
            if ((listCounts.get(labels.length) ?? 0) >= FEWEST_MATCHING_LISTS) return labels;
        }
    }
    return null;
}

// One spelling for the same size: "6 months" and "6 Month", "newborn" and "NB",
// "2XL", "XXL" and "2L", "size E" and "E". Each half of a combined size
// ("XL/2XL") is spelled the same way.
function normalizeLabel(label: string): string {
    if (label.includes("/")) return label.split("/").map(normalizeLabel).join("/");
    return label.toLowerCase().trim()
        .replace(/^size\s+/, "")
        // \u0001 is the space joinSizeWords holds.
        .replace(/[\s\u0001]+/g, "")
        // "Medium" is the size "M".
        .replace(/^(?:(extra)-?)?(small|large)$/, (_, extra: string | undefined, word: string) => `${extra ? "x" : ""}${word[0]}`)
        .replace(/^medium$/, "m")
        .replace(/(\d)(?:months?|mos?)$/, "$1mo")
        .replace(/(\d)(?:years?|yrs?)$/, "$1yr")
        .replace(/^newborn$/, "nb")
        .replace(/^(\d)l$/, "$1xl")
        .replace(/^(x{2,})([sl])$/, (_, xs: string, end: string) => `${xs.length}x${end}`);
}

interface SizeList {
    labels: string[];
    categoryMarkers?: Record<string, number> | undefined;
    named: boolean;
    sizingHeadingEnd?: number | undefined;
}

// The pattern's sizes, in order, or null if no list can be read. `named` marks
// the last strategy's, which resolveSizePosition treats more carefully.
function findSizeList(patternText: string): SizeList | null {
    // Tried first: a "sizing:" heading is a stronger, more specific signal of
    // the pattern's authoritative full size list than a bare "size"/"sizes"
    // mention anywhere in the text (findSizeLabelList's anchor). Without this
    // ordering, a scoped conditional clause elsewhere — e.g. "Sizes XL (XXL,
    // 3XL, 4XL, 5XL, 6XL) only:" — can out-rank the real list simply by being
    // a longer label run than whatever a looser "size" match happens to find,
    // even though it only covers a subset of the pattern's sizes.
    const proseResult = findProseSizeLabelList(patternText);
    if (proseResult) return { labels: proseResult.labels, categoryMarkers: proseResult.categoryMarkers, named: false };
    const labelList = findSizeLabelList(patternText);
    // "Small/Medium" can be a piece of a longer list of named sizes ("Kid,
    // Adult Small/Medium, Adult Large").
    const longerNamed = labelList && hasSizeWords(labelList.labels) ? findWordSizeLabelList(patternText) : null;
    if (longerNamed && longerNamed.length > labelList!.labels.length) return { labels: longerNamed, named: true };
    if (labelList) return { labels: labelList.labels, named: false, sizingHeadingEnd: labelList.sizingHeadingEnd ?? undefined };
    const table = findMeasurementTableLabelList(patternText);
    if (table) return { labels: table, named: false };
    const named = findNamedSizeLabelList(patternText) ?? findWordSizeLabelList(patternText);
    return named && { labels: named, named: true };
}

// The "adult" or "child" a size is listed under, when the pattern marks where
// each begins ("Child S (M, L, Adult S, M, L)").
function categoryAt(list: SizeList, index: number): string | null {
    const started = Object.entries(list.categoryMarkers ?? {}).filter(([, start]) => start <= index);
    return started.sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// Where a size is in the list: more than one place if the pattern uses the
// label twice and it's given without "Adult" or "Child".
function findLabelIndexes(list: SizeList, size: string): number[] {
    const all = list.labels.map((_, i) => i);
    const matching = (label: string) => all.filter(i => normalizeLabel(list.labels[i]!) === normalizeLabel(label));
    const exact = matching(size);
    if (exact.length > 0) return exact;
    const [, category, label] = /^\s*(?:size\s+)?(adult|child)\s+(.+)$/i.exec(size) ?? [];
    if (!category || !label) return [];
    // Only adult sizes go without saying: a pattern that never mentions
    // children has no "Child S".
    const adultOnly = !list.categoryMarkers || Object.keys(list.categoryMarkers).length === 0;
    if (adultOnly) return category.toLowerCase() === "adult" ? matching(label) : [];
    return matching(label).filter(i => categoryAt(list, i) === category.toLowerCase());
}

// Fewest size lists in the instructions as long as the list of sizes before
// it's trusted enough to turn a knitter away. "US size 7/8 needles" can look
// like two sizes, but then nothing else in the pattern comes in twos.
const FEWEST_MATCHING_LISTS = 2;

// How many size lists of each length the pattern prints. Kept for the last
// text asked about, since one request asks several times about the same one.
let lastListCounts: { patternText: string; counts: ReadonlyMap<number, number> } | null = null;

function countListsByLength(patternText: string): ReadonlyMap<number, number> {
    if (lastListCounts?.patternText === patternText) return lastListCounts.counts;
    const counts = countListsByLengthUncached(patternText);
    lastListCounts = { patternText, counts };
    return counts;
}

function countListsByLengthUncached(patternText: string): Map<number, number> {
    const starts = new Map<number, Set<number>>();
    for (const slot of findSizeListSlots(patternText).values()) {
        if (!starts.has(slot.length)) starts.set(slot.length, new Set());
        starts.get(slot.length)!.add(slot.listStart);
    }
    return new Map([...starts].map(([length, lists]) => [length, lists.size]));
}

function isUsedInPattern(patternText: string, totalSizes: number): boolean {
    return (countListsByLength(patternText).get(totalSizes) ?? 0) >= FEWEST_MATCHING_LISTS;
}

// The sizes to choose from when `size` isn't one of the pattern's, or could be
// two of them. Null if it's clear, or the pattern has no list to check against.
// Stricter than resolveSizePosition, which falls back to a position or the
// middle size so the test scripts can run one size over every pattern: a
// knitter shouldn't get another size without being told.
export function sizesToChooseFrom(patternText: string, size: string): string[] | null {
    const list = findSizeList(patternText);
    if (!list || findLabelIndexes(list, size).length === 1 || !isUsedInPattern(patternText, list.labels.length)) return null;
    const names = list.labels.map((label, i) => {
        const category = categoryAt(list, i);
        const isRepeated = list.labels.filter(other => normalizeLabel(other) === normalizeLabel(label)).length > 1;
        return isRepeated && category ? `${category[0]!.toUpperCase()}${category.slice(1)} ${label}` : label;
    });
    // Sizes that can't be told apart can't be chosen between.
    return new Set(names.map(normalizeLabel)).size === names.length ? names : null;
}

// Returns null when no confident size list can be parsed by any strategy —
// callers should fall back to the existing label-based prompting behavior
// in that case rather than force a guess.
export function resolveSizePosition(patternText: string, preferredSizeLabel: string): ResolvedSize | null {
    const list = findSizeList(patternText);
    if (!list) return null;
    const { labels, categoryMarkers } = list;
    const sizingHeading = list.sizingHeadingEnd !== undefined ? { sizingHeadingEnd: list.sizingHeadingEnd } : {};

    const exactIndex = findLabelIndexes(list, preferredSizeLabel)[0] ?? -1;
    if (exactIndex !== -1) {
        return { position: exactIndex + 1, totalSizes: labels.length, labels, matchedLabel: labels[exactIndex]!, categoryMarkers, ...sizingHeading };
    }

    if (/^\d+$/.test(preferredSizeLabel)) {
        const asPosition = Number(preferredSizeLabel);
        if (asPosition >= 1 && asPosition <= labels.length) {
            return { position: asPosition, totalSizes: labels.length, labels, matchedLabel: null, categoryMarkers, ...sizingHeading };
        }
    }

    // "S" says nothing about a size called "C" or "6 Month".
    if (list.named) return null;

    const middlePosition = Math.ceil(labels.length / 2);
    return { position: middlePosition, totalSizes: labels.length, labels, matchedLabel: null, categoryMarkers, ...sizingHeading };
}

// Tokenizes a subset-scoping clause's body the same way extractLabelRun does
// for the pattern's main size list, but also tolerates "-"/"–" as an
// excluded-position placeholder (kept as its own marker, not a real label —
// e.g. "Sizes 1 (2) - (-) 5 (-) 7 (8) – Only" marks which of the 8 sizes
// aren't in this subset) and drops "and"/"&" list connectors rather than
// letting them end the run the way an unrecognized token normally would.
function extractSubsetTokens(clauseBody: string, labels: string[]): string[] {
    const stripped = joinSizeWords(clauseBody).replace(/[()[\]]/g, " ");
    // Splitting on ":" too matters for a header with no space before it
    // ("for sizes 1, 3, 6, 7: work p2tog...") — otherwise "7:" fails the
    // label regex (which requires an exact match, no trailing punctuation)
    // and truncates the run one token early.
    // A slash separates sizes, unless the pair is one of the pattern's own
    // combined sizes ("Sizes M/L and XL/2XL only").
    const combined = new Set(labels.filter(label => label.includes("/")).map(normalizeLabel));
    const tokens = stripped.split(/[,\s:]+/)
        .flatMap(token => combined.has(normalizeLabel(token)) ? [token] : token.split("/"))
        .filter(Boolean).filter(t => !/^(?:and|&)$/i.test(t));
    const result: string[] = [];
    let runIsNumeric: boolean | null = null;
    for (const token of tokens) {
        // Only the plain ASCII hyphen is a placeholder — the en dash is
        // reserved for the "– Only"/"– measurement" phrase separator that
        // follows the real token run (e.g. "7 (8) – Only"), which must end
        // the run rather than be swept in as one more excluded slot.
        if (token === "-") {
            result.push("-");
            continue;
        }
        const isNumeric = /^\d+$/.test(token);
        // A decimal size counts when the pattern's own list has it ("Sizes 31
        // (36) [38.5] only").
        const isDecimalLabel: boolean = /^\d+\.\d+$/.test(token) && labels.includes(token) && runIsNumeric !== false;
        if (isDecimalLabel || ((isSizeLabel(token) || combined.has(normalizeLabel(token))) && (runIsNumeric === null || runIsNumeric === isNumeric))) {
            result.push(token.replace(/\u0001/g, " "));
            runIsNumeric = isDecimalLabel || isNumeric;
        } else {
            break;
        }
    }
    return result;
}

const EXCEPT_CLAUSE_REGEX = /\ball\s+sizes?\s+except\s+([^:.\n]{1,80})/gi;
const CATEGORY_HEADING_REGEX = /\b(adult|child)\s+sizes?\s*:/gi;

// Finds every size-restricted clause in the pattern body (as opposed to the
// pattern's own main size declaration, already resolved into `resolved`) and
// determines, for each, whether the knitter's resolved size is a member of
// that specific subset — and if so, its 1-indexed position within just that
// subset's own membership order, which is what any bracket scoped to that
// clause should actually use instead of the pattern-wide position. Handles
// the three most syntactically reliable formats found across real sample
// patterns (comma-enumerated "Sizes X, Y, Z only"/"for sizes X, Y, Z:",
// dash-placeholder "Sizes 1 (2) - (-) 5 (-) 7 (8) – Only", "ALL SIZES EXCEPT
// X", and named category prefixes like "Adult sizes:" when the main list
// parse recorded that split point). Clause phrasings that don't match any of
// these are left alone rather than guessed at — deliberately: the point of
// resolving sizes in code at all is to avoid asking the model to do
// unreliable counting, so a clause type not confidently parseable here
// should get no guidance rather than a shaky prompt-only guess.
export function findSizeSubsetClauses(patternText: string, resolved: ResolvedSize): SubsetClause[] {
    const { labels, position: globalPosition, totalSizes, categoryMarkers } = resolved;
    const knitterLabel = labels[globalPosition - 1] ?? null;
    const clauses: SubsetClause[] = [];
    const seenHeaders = new Set<string>();

    // "ALL SIZES EXCEPT X[, Y...]" — subset is every label except the
    // excluded one(s).
    let exceptMatch: RegExpExecArray | null;
    EXCEPT_CLAUSE_REGEX.lastIndex = 0;
    while ((exceptMatch = EXCEPT_CLAUSE_REGEX.exec(patternText)) !== null) {
        const excludedTokens = extractSubsetTokens(exceptMatch[1]!, labels).filter(t => t !== "-");
        if (excludedTokens.length === 0) continue;
        const headerText = exceptMatch[0].trim();
        if (seenHeaders.has(headerText)) continue;
        seenHeaders.add(headerText);

        const excludedSet = new Set(excludedTokens.map(normalizeLabel));
        const subsetMembers = labels.filter(l => !excludedSet.has(normalizeLabel(l)));
        const isMember = knitterLabel !== null && !excludedSet.has(normalizeLabel(knitterLabel));
        const localIndex = isMember ? subsetMembers.findIndex(l => normalizeLabel(l) === normalizeLabel(knitterLabel!)) : -1;
        clauses.push({ headerText, isMember: localIndex !== -1, localPosition: localIndex !== -1 ? localIndex + 1 : null, subsetSize: subsetMembers.length });
    }

    // Comma-enumerated or dash-placeholder "Sizes ... only"/"for sizes ...:"
    // clauses. The pattern's own main size declaration also matches this
    // keyword, so the first occurrence is skipped. After a "Sizing" heading
    // followed straight away by a run of sizes,
    // every occurrence before the heading is skipped instead ("Finished size
    // 30 (34, 38) in chest. Sizing: ..."), and the first one after it counts.
    // A dash-aligned clause is expected to have
    // exactly `totalSizes` tokens (it pads every
    // excluded slot with a placeholder to stay aligned with the full list),
    // so the "must be shorter than the whole pattern" guard only applies to
    // the plain-enumerated case below — applying it before checking for
    // dashes would reject every legitimate dash-aligned clause too.
    let match: RegExpExecArray | null;
    SIZE_KEYWORD_REGEX.lastIndex = 0;
    let occurrence = 0;
    while ((match = SIZE_KEYWORD_REGEX.exec(patternText)) !== null) {
        occurrence++;
        const { sizingHeadingEnd } = resolved;
        if (sizingHeadingEnd === undefined ? occurrence === 1 : match.index < sizingHeadingEnd) continue;

        const windowStart = match.index + match[0].length;
        const window = patternText.slice(windowStart, windowStart + 150);
        const tokens = extractSubsetTokens(window, labels);
        // A single-label clause ("Size 5 only") is only accepted when "only"
        // immediately follows that one label — without that check, a lone
        // stray label-shaped token near any unrelated "size" mention could
        // masquerade as a real restrictive clause. Multi-token clauses don't
        // need this extra check since two-plus label-shaped tokens in a row
        // right after "size(s)" is already a strong enough signal on its own.
        const isConfirmedSingle = tokens.length === 1 && new RegExp(`^\\s*${tokens[0]}\\s*only\\b`, "i").test(window);
        if (tokens.length < 2 && !isConfirmedSingle) continue;

        // Trim the header down to just the clause itself (stopping right
        // after "only" or at the next colon) rather than a fixed character
        // count, which would otherwise sweep in whatever instruction text
        // happens to follow — this string is what gets quoted verbatim in
        // the prompt as the text to watch for.
        const rawHeaderWindow = patternText.slice(match.index, match.index + 100);
        const onlyIdx = rawHeaderWindow.search(/only\b/i);
        const colonIdx = rawHeaderWindow.indexOf(":");
        const headerEnd = onlyIdx !== -1 ? onlyIdx + 4 : colonIdx !== -1 ? colonIdx + 1 : Math.min(60, rawHeaderWindow.length);
        const headerText = rawHeaderWindow.slice(0, headerEnd).trim();
        if (seenHeaders.has(headerText)) continue;

        const hasDashes = tokens.includes("-");
        if (hasDashes && tokens.length === totalSizes) {
            // Dash-aligned to the full list: the token sitting at the
            // knitter's own global position tells us directly whether
            // they're excluded, and counting the non-dash tokens up to and
            // including that slot gives the local position.
            const ownToken = tokens[globalPosition - 1];
            const isMember = ownToken !== undefined && ownToken !== "-";
            const localPosition = isMember ? tokens.slice(0, globalPosition).filter(t => t !== "-").length : null;
            seenHeaders.add(headerText);
            clauses.push({ headerText, isMember, localPosition, subsetSize: tokens.filter(t => t !== "-").length });
        } else if (!hasDashes && tokens.length < totalSizes) {
            // Plain enumerated subset — membership by literal label match,
            // since this list only names its own members (no placeholders
            // marking the pattern's other sizes). Must be strictly shorter
            // than the full list, or this is the main declaration re-matched.
            // Spelled as the list is matched, so "XL/XXL" names "XL/2XL".
            const isMember = knitterLabel !== null && tokens.some(t => normalizeLabel(t) === normalizeLabel(knitterLabel));
            const localIndex = isMember ? tokens.findIndex(t => normalizeLabel(t) === normalizeLabel(knitterLabel!)) : -1;
            seenHeaders.add(headerText);
            clauses.push({ headerText, isMember: localIndex !== -1, localPosition: localIndex !== -1 ? localIndex + 1 : null, subsetSize: tokens.length });
        }
    }

    // Named category prefix/suffix ("Adult sizes:"/"Child sizes:"), only
    // when the main label-list parse recorded where that category began.
    // Every sample seen uses this format as a simple contiguous split of the
    // ascending list at that marker — "adult" means the marker through the
    // end, any other category name found means everything before it.
    if (categoryMarkers) {
        let catMatch: RegExpExecArray | null;
        CATEGORY_HEADING_REGEX.lastIndex = 0;
        while ((catMatch = CATEGORY_HEADING_REGEX.exec(patternText)) !== null) {
            const categoryWord = catMatch[1]!.toLowerCase();
            const markerIndex = categoryMarkers[categoryWord];
            if (markerIndex === undefined) continue;
            const headerText = catMatch[0].trim();
            if (seenHeaders.has(headerText)) continue;
            seenHeaders.add(headerText);

            const isAdultCategory = categoryWord === "adult";
            const subsetSize = isAdultCategory ? labels.length - markerIndex : markerIndex;
            const isMember = isAdultCategory ? globalPosition - 1 >= markerIndex : globalPosition - 1 < markerIndex;
            const localPosition = isMember ? (isAdultCategory ? globalPosition - markerIndex : globalPosition) : null;
            clauses.push({ headerText, isMember, localPosition, subsetSize });
        }
    }

    return clauses;
}
