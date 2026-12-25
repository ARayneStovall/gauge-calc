// Works out a knitter's stitch and repeat counts from the pattern's own
// arithmetic. Size lists tied together in every size (relations.ts) are solved
// as one group: whole numbers that keep every tie true, fit the stitch
// repeats, and come closest to the gauge conversion. It knows no garment and no
// designer's wording beyond a number's unit. Nothing is stamped from it yet.
import { findAcceptableNumberIndex, isSizeOrMeasurement, isStitchInstruction, ROW_UNIT_REGEX, STITCH_UNIT_REGEX, type MatchContext } from "./matchRules.js";
import { candidates, findRelations, KEY, type SizeList, type Tuple } from "./relations.js";
import { integerRange } from "./solver.js";

type Kind = "stitches" | "times" | "other" | "unknown";

interface Place { offset: number; text: string; kind: Kind }

export interface Answer { offset: number; from: number; to: number; kind: "stitches" | "times" }

export interface Solution {
    answers: Answer[];
    // Numbers in a group with no good answer, left as printed.
    unsolved: number[];
    groups: number;
}

// A difference this small is edge or seam stitches, which don't change with
// the gauge. A larger one is a width, which does.
const KEPT_AS_IS = 8;
// Search steps before a group is given up on.
const MOST_STEPS = 200_000;

const TIMES_REGEX = /^[\s)\]]*(?:more\s+|additional\s+|further\s+|extra\s+)?(?:ti|\uFFFD)mes\b/i;

function kindAt(context: MatchContext, offset: number, list: SizeList | null, text: string): Kind {
    const { patternText, slots } = context;
    const slot = list ? slots.get(offset) : undefined;
    const start = slot?.listStart ?? offset;
    const end = slot?.listEnd ?? offset + text.length;
    const after = patternText.slice(end, end + 30);
    if (TIMES_REGEX.test(after)) return "times";
    if (ROW_UNIT_REGEX.test(after) || isSizeOrMeasurement(patternText, start, end)) return "other";
    if (STITCH_UNIT_REGEX.test(after) || isStitchInstruction(patternText, start, end)) return "stitches";
    return "unknown";
}

// Where a number is printed for the knitter's size, and what the words there
// say it counts.
function placesOf(context: MatchContext, tuple: Tuple, position: number): Place[] {
    const at = (offset: number, list: SizeList | null): Place => {
        const text = /^\d+/.exec(context.patternText.slice(offset, offset + 12))![0];
        return { offset, text, kind: kindAt(context, offset, list, text) };
    };
    return [...tuple.lists.map(list => at(list.offsets[position - 1]!, list)), ...tuple.plain.map(offset => at(offset, null))];
}

interface Node {
    value: number;
    places: Place[];
    kind: Kind;
    // The same in every size.
    constant: boolean;
}

interface Tie { members: Array<{ node: string; coefficient: number }>; constant: number }

// What a number counts: what most of its places say.
function kindOf(places: Place[]): Kind {
    const count = (kind: Kind) => places.filter(p => p.kind === kind).length;
    const [stitches, times, other] = [count("stitches"), count("times"), count("other")];
    if (!stitches && !times && !other) return "unknown";
    if (other > stitches && other > times) return "other";
    return times > stitches ? "times" : "stitches";
}

// `known` is what something else has already worked out, by offset. It stands: a
// group whose ties can't agree with it is left as printed.
export function solveRelations(context: MatchContext, ratio: number, multipleOf: (value: number) => number, known: Map<number, number> = new Map()): Solution {
    const solution: Solution = { answers: [], unsolved: [], groups: 0 };
    const relations = findRelations(context);
    if (!relations.length || !(ratio > 0)) return solution;
    const position = context.resolved!.position;
    const tuples = candidates(context, context.resolved!.totalSizes);

    const nodes = new Map<string, Node>();
    const ties: Tie[] = relations.map(({ terms, constant }) => ({
        constant,
        members: terms.map(({ values, coefficient }) => {
            const key = KEY(values);
            if (!nodes.has(key)) {
                const places = placesOf(context, tuples.get(key)!, position);
                nodes.set(key, { value: values[position - 1]!, places, kind: kindOf(places), constant: values.every(v => v === values[0]) });
            }
            return { node: key, coefficient };
        }),
    }));

    // A number with no unit of its own counts what the numbers tied to it do:
    // two apart by a constant are alike, and in a = b + m*c + k, c is how many
    // times unless m is 1.
    for (let changed = true; changed;) {
        changed = false;
        for (const { members } of ties) {
            const found = members.map(m => ({ ...m, node: nodes.get(m.node)! }));
            const alike = found.filter(m => Math.abs(m.coefficient) === 1);
            if (!alike.some(m => m.node.kind === "stitches")) continue;
            for (const { node, coefficient } of found) {
                if (node.kind !== "unknown") continue;
                node.kind = Math.abs(coefficient) === 1 ? "stitches" : "times";
                changed = true;
            }
        }
    }

    // A tie with rows or a measurement in it is someone else's to work out.
    // A number the same in every size stays unless its words say it's stitches.
    const fixed = (node: Node) => node.constant && !node.places.some(p => p.kind === "stitches");
    const used = ties.filter(({ members }) => members.every(m => ["stitches", "times"].includes(nodes.get(m.node)!.kind))
        && members.some(m => nodes.get(m.node)!.kind === "stitches" && !fixed(nodes.get(m.node)!)));

    for (const group of groupsOf(used, key => !fixed(nodes.get(key)!))) {
        solution.groups++;
        const keys = [...new Set(group.flatMap(t => t.members.map(m => m.node)))].filter(key => !fixed(nodes.get(key)!));
        const values = solveGroup(group, keys, nodes, ratio, multipleOf, known);
        for (const key of keys) {
            const node = nodes.get(key)!;
            const kind = node.kind as "stitches" | "times";
            for (const { offset, text, kind: here } of node.places) {
                // A plain number is only this one where its own words say so:
                // the same digits turn up all over a pattern.
                const listed = context.slots.has(offset);
                if (here !== kind && (here !== "unknown" || !listed)) continue;
                if (findAcceptableNumberIndex(text, offset, text, kind === "times" ? "shaping_event_count" : "stitches", context) !== 0) continue;
                const to = values?.get(key);
                if (to === undefined) solution.unsolved.push(offset);
                else solution.answers.push({ offset, from: node.value, to, kind });
            }
        }
    }
    return solution;
}

// Ties that share a number that can change are solved together.
function groupsOf(ties: Tie[], changes: (node: string) => boolean): Tie[][] {
    const parent = new Map<string, string>();
    const root = (key: string): string => {
        const up = parent.get(key) ?? key;
        return up === key ? key : root(up);
    };
    for (const { members } of ties) {
        const keys = members.map(m => m.node).filter(changes);
        for (const key of keys.slice(1)) parent.set(root(key), root(keys[0]!));
    }
    const groups = new Map<string, Tie[]>();
    for (const tie of ties) {
        const key = root(tie.members.map(m => m.node).find(changes)!);
        groups.set(key, [...(groups.get(key) ?? []), tie]);
    }
    return [...groups.values()];
}

function solveGroup(ties: Tie[], keys: string[], nodes: Map<string, Node>, ratio: number, multipleOf: (value: number) => number, known: Map<number, number>): Map<string, number> | null {
    const options = new Map<string, Array<{ value: number; error: number }>>();
    for (const key of keys) {
        const { value, kind, places } = nodes.get(key)!;
        const given = places.map(p => known.get(p.offset)).find(v => v !== undefined);
        if (given !== undefined) {
            options.set(key, [{ value: given, error: 0 }]);
            continue;
        }
        const ideal = value * ratio;
        const multiple = kind === "stitches" ? Math.max(1, multipleOf(value)) : 1;
        // A repeat count follows the stitches it adds, so it has no size of
        // its own to be near: it only breaks ties.
        const weight = kind === "stitches" ? 1 : 0.01;
        options.set(key, integerRange(ideal, Math.max(3, multiple, ideal * 0.1), kind === "times" || value === 0 ? 0 : 1)
            .filter(v => (v - value) % multiple === 0)
            .map(v => {
                // Half a stitch's worth against turning odd into even: a count
                // is odd or even for a reason (a centre stitch, a matched pair).
                const off = Math.abs(v - ideal) + (kind === "stitches" && (v - value) % 2 !== 0 ? 0.5 : 0);
                return { value: v, error: weight * (off / Math.max(ideal, 4)) ** 2  };
            })
            .sort((a, b) => a.error - b.error));
    }

    // The numbers in most ties first, so a dead end shows early.
    const count = (key: string) => ties.filter(t => t.members.some(m => m.node === key)).length;
    const order: string[] = [];
    const left = new Set(keys);
    while (left.size) {
        const near = (key: string) => ties.filter(t => t.members.some(m => m.node === key) && t.members.some(m => order.includes(m.node))).length;
        const next = [...left].sort((a, b) => near(b) - near(a) || count(b) - count(a))[0]!;
        order.push(next);
        left.delete(next);
    }
    // Each tie is checked once its last number is chosen.
    const due = order.map((key, i) => ties.filter(t => t.members.some(m => m.node === key) && t.members.every(m => !keys.includes(m.node) || order.indexOf(m.node) <= i)));

    const chosen = new Map<string, number>();
    const holds = ({ members, constant }: Tie) => {
        const total = members.reduce((sum, m) => sum + m.coefficient * (chosen.get(m.node) ?? nodes.get(m.node)!.value), 0);
        return Math.abs(constant) <= KEPT_AS_IS ? total === constant : Math.abs(total - constant * ratio) <= 1;
    };
    let best: Map<string, number> | null = null;
    let bestError = Infinity;
    let steps = 0;
    const search = (i: number, error: number) => {
        if (i === order.length) {
            best = new Map(chosen);
            bestError = error;
            return;
        }
        const key = order[i]!;
        for (const option of options.get(key)!) {
            if (error + option.error >= bestError || ++steps > MOST_STEPS) break;
            chosen.set(key, option.value);
            if (due[i]!.every(holds)) search(i + 1, error + option.error);
            chosen.delete(key);
        }
    };
    search(0, 0);
    return best;
}
