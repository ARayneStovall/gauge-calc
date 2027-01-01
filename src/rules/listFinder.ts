import { FEWEST_SIZES } from "./links.js";

// Lists of a garment's parts, found by how they're laid out and what they add
// up to, not by a set wording:
//   "front – 67 (70, 73) sts, 3 raglan sts, left sleeve – 51 (54, 57) sts, ..."
//   "78 (86, 98) sts on the front panel, 2 raglan sts, 70 (78, 90) sts on ..."
// Counts one after another in a sentence, each size list beside the name of a
// part, all named on the same side. The words in between can be anything. It's
// only a list if its parts make a total printed nearby in every size, or, with
// no total, if matching parts (the two sleeves, the front and back) are the
// same in every size.

export interface Item {
    offset: number;
    value: number;
    listStart: number;
    listEnd: number;
    // By size; the same number throughout if it has no size list. Null where
    // the list isn't for every size.
    values: number[] | null;
    listed: boolean;
}

export interface FoundList {
    numbers: Array<Item & { parts: string[]; weight: number; fixed: boolean }>;
    total: Item | undefined;
}

const PART = /\b(front|back|sleeve|shoulder|edge)s?\b/gi;
const SIDES = /\b(?:each|per|both)\b/i;
const MOST_BETWEEN = 70;
const MOST_NUMBERS = 14;
const TOTAL_BEFORE = 600;
const TOTAL_AFTER = 120;
// The end of a sentence, but not "sts." before a lower-case word.
const SENTENCE_END = /[.;!?](?=\s+[A-Z(*[]|\s*$)/;
// Not counts of stitches in a list.
const NOT_STITCHES = /^[\s)\]]*(?:(?:more\s+|additional\s+)?(?:times?|rows?|rounds?|rnds?)\b|cm\b|mm\b|inch|in\.|["”%])/i;
const ROW_BEFORE = /\b(?:rows?|rounds?|rnds?|sizes?|step|page|every|sts?\s+before)\s*[([]?$/i;
// Steps that change the count part way through.
const CHANGES = /\b(?:repeat|until|increas\w*|decreas\w*|inc|dec|cast\s+on|co|pick(?:ed)?\s+up|bind\s+off|bo|m1\w*|k2tog|ssk|measures?|hold(?:er)?|rest|waste|scrap)\b/i;

const varies = (item: Item) => item.listed && new Set(item.values).size > 1;
const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);

// The parts named in some words: the nearest to the number, and with "front
// and back" both.
function named(words: string, side: "before" | "after"): string[] {
    const found = [...words.matchAll(PART)];
    const at = side === "after" ? found[0] : found.at(-1);
    if (!at) return [];
    const other = side === "after" ? found[1] : found.at(-2);
    const joined = other && /^\s*(?:and|&|\/)\s*$/i.test(side === "after" ? words.slice(at.index + at[0].length, other.index) : words.slice(other.index + other[0].length, at.index));
    return [at, ...joined ? [other] : []].map(m => m[1]!.toLowerCase());
}

export function findListsByLayout(text: string, items: Item[], isUsed: (item: Item) => boolean): FoundList[] {
    const usable = items.filter(item => item.values && !isUsed(item)
        && !NOT_STITCHES.test(text.slice(item.listEnd, item.listEnd + 20)) && !ROW_BEFORE.test(text.slice(Math.max(0, item.listStart - 16), item.listStart)));
    const stretches: Item[][] = [];
    for (const item of usable) {
        const last = stretches.at(-1)?.at(-1);
        const between = last && text.slice(last.listEnd, item.listStart);
        if (between !== undefined && between.length <= MOST_BETWEEN && !/\d/.test(between) && !SENTENCE_END.test(between) && !CHANGES.test(between)) stretches.at(-1)!.push(item);
        else stretches.push([item]);
    }
    return stretches.flatMap((stretch): FoundList[] => {
        const moving = stretch.filter(varies);
        if (moving.length < 2 || stretch.length > MOST_NUMBERS || stretch[0]!.values!.length < FEWEST_SIZES) return [];
        // The words belonging to each number, on either side of it.
        const wordsOf = (i: number, side: "before" | "after") => {
            const item = stretch[i]!;
            if (side === "before") {
                const words = text.slice(i ? stretch[i - 1]!.listEnd : Math.max(0, item.listStart - 40), item.listStart);
                return words.split(new RegExp(SENTENCE_END.source, "g")).at(-1)!;
            }
            return text.slice(item.listEnd, stretch[i + 1]?.listStart ?? item.listEnd + 40).split(SENTENCE_END)[0]!;
        };
        const sides = (["before", "after"] as const).filter(side => stretch.every((item, i) => !varies(item) || named(wordsOf(i, side), side).length));
        // Named on both sides: no telling which name is whose.
        if (sides.length !== 1) return [];
        const side = sides[0]!;
        const parts = stretch.map((item, i) => {
            if (!varies(item)) return { ...item, parts: ["raglan"], weight: 1, fixed: true };
            const words = wordsOf(i, side), names = named(words, side);
            const isEach = names.length === 1 && (SIDES.test(words) || new RegExp(String.raw`\b${names[0]}s\b`, "i").test(words));
            return { ...item, parts: names, weight: names.length * (isEach ? 2 : 1), fixed: false };
        });
        const sums = (list: typeof parts) => stretch[0]!.values!.map((_, s) => list.reduce((sum, n) => sum + n.weight * n.values![s]!, 0));
        const start = stretch[0]!.listStart, end = stretch.at(-1)!.listEnd;
        const totals = items.filter(item => varies(item) && !stretch.includes(item) && new Set(item.values).size >= 3
            && ((item.listEnd <= start && start - item.listEnd <= TOTAL_BEFORE) || (item.listStart >= end && item.listStart - end <= TOTAL_AFTER)))
            .sort((a, b) => Math.abs(a.offset - start) - Math.abs(b.offset - start));
        const totalOf = (list: typeof parts) => { const made = sums(list); return totals.find(item => same(item.values!, made)); };
        // Or without the fixed numbers after the last part, which can be about
        // the list, not in it ("... 28 sts (back), 4 raglan sts in all").
        const last = parts.findLastIndex(n => !n.fixed);
        for (const list of [parts, parts.slice(0, last + 1)]) {
            const total = totalOf(list);
            if (total) return [{ numbers: list, total }];
        }
        // No total: the parts that come in pairs are the same in every size.
        const pairs = parts.filter(n => !n.fixed).some((a, i, list) => list.slice(i + 1).some(b => a.parts.length === 1 && b.parts.length === 1 && same(a.values!, b.values!)));
        const names = new Set(parts.filter(n => !n.fixed).flatMap(n => n.parts));
        return pairs && moving.length >= 3 && names.size >= 2 ? [{ numbers: parts, total: undefined }] : [];
    });
}
