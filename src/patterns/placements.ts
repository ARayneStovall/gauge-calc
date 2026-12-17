import { isAcceptableMatch, type MatchContext } from "../rules/matchRules.js";

// Reading a pattern's numbers by the wording around them, and collecting their
// replacements, for the parts of a pattern that are rescaled as a whole (see
// yoke.ts and vNeckYoke.ts).

export interface Gauge {
    sts: number;
    rows: number;
}

// A number at a known place on the page, and what replaces it.
export interface PlacedCount {
    offset: number;
    from: number;
    to: number;
    // Set for a number of times, which can come out as none.
    canBeZero?: boolean;
}

export interface Printed {
    value: number;
    offset: number;
}

const LIST = String.raw`(\d+(?:[\s,()]+\d+)+\)?)`;

// Every match of a phrase, as the knitter's number from each of its size lists.
// "#" stands for a list, and a space for any white space. Matches with a list
// that doesn't cover the knitter's size are skipped.
export function readPhrase(context: MatchContext, phrase: string): Printed[][] {
    const source = phrase.replaceAll(" ", String.raw`\s+`).replaceAll("#", String.raw`\s*${LIST}\s*`);
    const matches: Printed[][] = [];
    for (const match of context.patternText.matchAll(new RegExp(source, "dgi"))) {
        const printed = match.indices!.slice(1).map(group => group && knittersNumber(context, group[0], group[1]));
        if (printed.every(p => p)) matches.push(printed as Printed[]);
    }
    return matches;
}

function knittersNumber(context: MatchContext, start: number, end: number): Printed | null {
    for (const m of context.patternText.slice(start, end).matchAll(/\d+/g)) {
        if (isAcceptableMatch(context, start + m.index, m[0], "listed")) return { value: Number(m[0]), offset: start + m.index };
    }
    return null;
}

// Something to tell the knitter that no printed number can say, shown by the
// number at `offset`.
export interface YokeNote {
    offset: number;
    text: string;
    // The new number makes no sense without it, so with no room close by it goes
    // in the page's margin. With none there either, the rows are kept instead.
    needed?: boolean;
    // Keeping a yoke's rows can't make room for it, so a page without room
    // isn't worked out again for it.
    noRetry?: boolean;
}

// Fewer than this is too little depth to matter.
export const FEWEST_PLAIN_ROUNDS = 2;

// The stitches decide how many increase rounds there are, so a knitter with
// more rows to the inch finishes them before the yoke is deep enough. This is
// how many plain rounds make up the difference, or 0.
export function plainRoundsToAdd(rows: number, newRows: number, pattern: Gauge, knitter: Gauge): number {
    const missing = Math.round(rows * knitter.rows / pattern.rows - newRows);
    return missing >= FEWEST_PLAIN_ROUNDS ? missing : 0;
}

export interface YokeResult {
    placed: PlacedCount[];
    notes: YokeNote[];
    // New counts for the sections that sit on one of the yoke's totals.
    counts: Map<number, number>;
    // The part of the text those counts are for, when there can be other pieces.
    countsWithin?: { start: number; end: number };
    // Stretches of the text where every number has been dealt with, including
    // the ones that stay as they are ("K3, P to the last 3 sts").
    settled?: Array<{ start: number; end: number }>;
    // Numbers in those stretches that don't add up with the rest, left as printed
    // for the knitter to check.
    leftAsPrinted?: number[];
}

// Collects replacements, refusing the lot if a number isn't what the pattern's
// own arithmetic says it should be.
export class Placements {
    readonly placed: PlacedCount[] = [];
    ok = true;
    add(printed: Printed | undefined, expected: number, to: number): void {
        if (!printed || printed.value !== expected || !(to > 0)) this.ok = false;
        else this.placed.push({ offset: printed.offset, from: expected, to });
    }
    // For how many times some rows are worked. 0 needs a note to go with it.
    addTimes(printed: Printed | undefined, expected: number, to: number): void {
        if (to !== 0 || printed?.value !== expected) this.add(printed, expected, to);
        else this.placed.push({ offset: printed.offset, from: expected, to, canBeZero: true });
    }
}

export function result(placements: Placements, pairs: Array<[number, number]>, notes: YokeNote[] = []): YokeResult | null {
    if (!placements.ok) return null;
    const counts = new Map<number, number>();
    const conflicting = new Set<number>();
    for (const [from, to] of pairs) {
        if (counts.has(from) && counts.get(from) !== to) conflicting.add(from);
        counts.set(from, to);
    }
    conflicting.forEach(from => counts.delete(from));
    return { placed: placements.placed, notes, counts };
}

// The number in a phrase that prints the same one for every size.
export function readNumber(context: MatchContext, phrase: string): Printed | null {
    const match = new RegExp(phrase.replaceAll(" ", String.raw`\s+`), "di").exec(context.patternText);
    const group = match?.indices?.[1];
    return group ? { value: Number(match![1]), offset: group[0] } : null;
}

// "#" stands for a list with a number (or "-") for every size, and "@" for one
// number. Returns each as its place in the text.
export interface TextRange {
    start: number;
    end: number;
}
export function findInText(text: string, phrase: string, sizes: number, from = 0): { groups: TextRange[]; start: number; end: number } | null {
    const number = String.raw`(?<![\d.])(?:-|\d+(?:\.\d+)?)(?![\d.])`;
    const source = phrase.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`).replaceAll(" ", String.raw`\s+`)
        .replaceAll("#", String.raw`((?:[\s,()]*${number}){${sizes}}\)?)`).replaceAll("@", String.raw`(\d+)`);
    const regex = new RegExp(source, "dgi");
    regex.lastIndex = from;
    const match = regex.exec(text);
    return match && { groups: match.indices!.slice(1).map(group => ({ start: group![0], end: group![1] })), start: match.index, end: match.index + match[0].length };
}

// One size's number in a list, or the number itself. Undefined for a "-".
export function pick(text: string, { start, end }: TextRange, position: number): Printed | undefined {
    const all = [...text.slice(start, end).matchAll(/\d+(?:\.\d+)?|-/g)];
    const own = all.length === 1 ? all[0] : all[position - 1];
    return own && own[0] !== "-" ? { value: Number(own[0]), offset: start + own.index } : undefined;
}

// The number for every size in the list a number is from.
export function everySize(context: MatchContext, printed: Printed): number[] {
    const slot = context.slots.get(printed.offset);
    return slot ? [...context.patternText.slice(slot.listStart, slot.listEnd).matchAll(/\d+/g)].map(m => Number(m[0])) : [];
}

// "Sizes: XS (S, SM, M, L, XL, XXL)", for the parts that go by name.
export function sizeNames(text: string, sizes: number): string[] | null {
    const match = /\bSizes:\s*([A-Z\d]+\s*\([A-Z\d,\s]+\))/.exec(text);
    const names = match?.[1]!.match(/[A-Z\d]+/g);
    return names?.length === sizes ? names : null;
}
