import type { MatchContext } from "./matchRules.js";

// What ties a pattern's size lists together. A relation that holds in every
// size comes from the pattern itself, whatever the words around the numbers
// say and whatever the garment is.

// One size list as printed: its number for each size, null where the size has
// a dash, and where each number is in the text.
export interface SizeList {
    values: Array<number | null>;
    offsets: Array<number | null>;
    start: number;
}

// A run of numbers, one per size, and everywhere it is printed: as size lists,
// or, if it is the same for every size, as a plain number.
export interface Tuple {
    values: number[];
    lists: SizeList[];
    plain: number[];
}

export const KEY = (values: number[]) => values.join(",");

export function collectSizeLists(context: MatchContext): SizeList[] {
    const byStart = new Map<number, Array<[number, number]>>();
    const lengths = new Map<number, number>();
    for (const [offset, slot] of context.slots) {
        const group = byStart.get(slot.listStart) ?? [];
        group.push([slot.slot, offset]);
        byStart.set(slot.listStart, group);
        lengths.set(slot.listStart, slot.length);
    }
    const lists: SizeList[] = [];
    for (const [start, group] of byStart) {
        const length = lengths.get(start)!;
        const values: Array<number | null> = Array(length).fill(null);
        const offsets: Array<number | null> = Array(length).fill(null);
        for (const [slot, offset] of group) {
            const digits = /^\d+(?:\.\d+)?/.exec(context.patternText.slice(offset, offset + 12));
            if (!digits) continue;
            values[slot - 1] = Number(digits[0]);
            offsets[slot - 1] = offset;
        }
        lists.push({ values, offsets, start });
    }
    return lists.sort((a, b) => a.start - b.start);
}

// Every whole number in the text that isn't part of a size list, by value.
function plainNumbers(context: MatchContext): Map<number, number[]> {
    const found = new Map<number, number[]>();
    for (const match of context.patternText.matchAll(/(?<![\d.])\d+(?![\d.]|\s*[x×/])/g)) {
        if (context.slots.has(match.index)) continue;
        const value = Number(match[0]);
        found.set(value, [...(found.get(value) ?? []), match.index]);
    }
    return found;
}

// What the pattern can say for each size: its size lists that give a whole
// number for every size, and its plain numbers as the same for every size. The
// same run printed in several places is one candidate.
export function candidates(context: MatchContext, sizes: number): Map<string, Tuple> {
    const tuples = new Map<string, Tuple>();
    const tupleFor = (values: number[]) => {
        const key = KEY(values);
        const tuple = tuples.get(key) ?? { values, lists: [], plain: [] };
        tuples.set(key, tuple);
        return tuple;
    };
    for (const list of collectSizeLists(context)) {
        if (list.values.length !== sizes || list.values.some(v => v === null || !Number.isInteger(v))) continue;
        tupleFor(list.values as number[]).lists.push(list);
    }
    for (const [value, offsets] of plainNumbers(context)) {
        if (value < 2 || value > 1000) continue;
        tupleFor(Array(sizes).fill(value)).plain.push(...offsets);
    }
    return tuples;
}

// The same lists with each one's sizes moved along by a different amount, so
// each is as it was but they no longer go together. A yoke whose numbers add
// up because they belong together stops adding up. A coincidence doesn't, or at
// least happens as often: that is what chance looks like for this pattern.
export function scrambled(tuples: Map<string, Tuple>, turn: number): Map<string, Tuple> {
    const moved = new Map<string, Tuple>();
    let i = 0;
    for (const tuple of tuples.values()) {
        const sizes = tuple.values.length;
        const by = 1 + ((i++ + turn) % (sizes - 1));
        const values = tuple.values.map((_, k) => tuple.values[(k + by) % sizes]!);
        const existing = moved.get(KEY(values));
        if (existing) { existing.lists.push(...tuple.lists); existing.plain.push(...tuple.plain); } else moved.set(KEY(values), { values, lists: [...tuple.lists], plain: [...tuple.plain] });
    }
    return moved;
}

// A relation as an equation: the sum of each term's number times its
// multiplier is the constant, the same in every size. Each term is one of the
// places the number is printed.
export interface Term { list: SizeList; values: number[]; coefficient: number }
export interface Relation { terms: Term[]; constant: number }

// The fewest sizes before a relation is believed.
export const FEWEST_SIZES = 5;
// How far apart in the text two numbers can be and still belong together.
const NEAR = 800;
// The stitches, or times, one of a third number can stand for.
const MULTIPLIERS = [1, -1, 2, -2, 4, -4, 8, -8];
// A kind of relation is believed only if scrambled lists make this small a
// share as many.
const MOST_BY_CHANCE = 0.25;
const SCRAMBLES = 5;

const same = (values: number[]) => values.every(v => v === values[0]);

// The places to take each tuple's number from: the closest together, if any
// are close enough.
function nearest(tuples: Tuple[]): SizeList[] | null {
    let best: { lists: SizeList[]; span: number } | null = null;
    for (const first of tuples[0]!.lists) {
        const lists = [first, ...tuples.slice(1).map(t => t.lists.reduce((a, b) => Math.abs(b.start - first.start) < Math.abs(a.start - first.start) ? b : a))];
        const starts = lists.map(l => l.start);
        const span = Math.max(...starts) - Math.min(...starts);
        if (span <= NEAR && (!best || span < best.span)) best = { lists, span };
    }
    return best?.lists ?? null;
}

// Every relation between two numbers (a = b + k) or three (a = b + m*c + k).
// Three are only looked for among numbers no two of which are already related.
export function enumerateRelations(tuples: Map<string, Tuple>): Relation[] {
    const growing = [...tuples.values()].filter(t => t.lists.length && !same(t.values));
    const found = new Map<string, Relation>();
    const keep = (members: number[], coefficients: number[], constant: number) => {
        const lists = nearest(members.map(i => growing[i]!));
        if (!lists) return;
        // The same equation written from another of its numbers is one relation.
        const order = members.map((_, i) => i).sort((a, b) => members[a]! - members[b]!);
        const sign = Math.sign(coefficients[order[0]!]!);
        const key = [...order.map(i => `${members[i]}:${sign * coefficients[i]!}`), sign * constant].join(" ");
        found.set(key, { constant, terms: members.map((m, i) => ({ list: lists[i]!, values: growing[m]!.values, coefficient: coefficients[i]! })) });
    };

    const paired = new Set<string>();
    const pair = (i: number, j: number) => i < j ? `${i} ${j}` : `${j} ${i}`;
    for (let i = 0; i < growing.length; i++) {
        for (let j = i + 1; j < growing.length; j++) {
            const difference = growing[i]!.values.map((v, k) => v - growing[j]!.values[k]!);
            if (!same(difference) || !nearest([growing[i]!, growing[j]!])) continue;
            paired.add(pair(i, j));
            keep([i, j], [1, -1], difference[0]!);
        }
    }
    for (let i = 0; i < growing.length; i++) {
        for (let j = 0; j < growing.length; j++) {
            if (j === i || paired.has(pair(i, j))) continue;
            const difference = growing[i]!.values.map((v, k) => v - growing[j]!.values[k]!);
            for (let c = 0; c < growing.length; c++) {
                if (c === i || c === j || paired.has(pair(i, c)) || paired.has(pair(j, c))) continue;
                for (const m of MULTIPLIERS) {
                    const constant = difference[0]! - m * growing[c]!.values[0]!;
                    if (difference.every((d, k) => d - m * growing[c]!.values[k]! === constant)) keep([i, j, c], [1, -1, -m], constant);
                }
            }
        }
    }
    return [...found.values()];
}

// The relations worth believing: enough sizes, and many more than the same
// lists make when each is moved along by a size.
export function findRelations(context: MatchContext): Relation[] {
    const sizes = context.resolved?.totalSizes ?? 0;
    if (sizes < FEWEST_SIZES) return [];
    const tuples = candidates(context, sizes);
    const real = enumerateRelations(tuples);
    const chance = [...Array(SCRAMBLES).keys()].flatMap(turn => enumerateRelations(scrambled(tuples, turn)));
    const count = (relations: Relation[], terms: number) => relations.filter(r => r.terms.length === terms).length;
    const believed = [2, 3].filter(terms => count(chance, terms) / SCRAMBLES <= MOST_BY_CHANCE * count(real, terms));
    return real.filter(r => believed.includes(r.terms.length));
}

export interface RelationScore {
    held: number;
    broken: Relation[];
    // None of its numbers changed, so it holds without saying anything.
    untouched: number;
}

// Which relations still hold with the knitter's numbers. `newValue` is what
// was stamped at a place in the text, if anything. The constant can stay as it
// is (rounds written out, say) or be rescaled with the stitches (`ratio`, give
// or take 2); with no constant, the numbers have to add up exactly.
export function scoreRelations(relations: Relation[], position: number, ratio: number, newValue: (offset: number) => number | undefined): RelationScore {
    const score: RelationScore = { held: 0, broken: [], untouched: 0 };
    const k = position - 1;
    for (const relation of relations) {
        let changed = false;
        let total = 0;
        for (const { list, values, coefficient } of relation.terms) {
            const offset = list.offsets[k]!;
            const value = newValue(offset) ?? values[k]!;
            if (value !== values[k]) changed = true;
            total += coefficient * value;
        }
        const { constant } = relation;
        if (!changed) score.untouched++;
        else if (total === constant || (constant !== 0 && Math.abs(total - constant * ratio) <= 2)) score.held++;
        else score.broken.push(relation);
    }
    return score;
}
