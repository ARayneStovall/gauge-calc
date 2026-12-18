import type { Gauge, PlacedCount } from "../patterns/placements.js";
import type { SectionRanges, WorkingSection } from "../types.js";
import { STITCH_UNIT_REGEX, claim, claimSizeLists, isClaimed, type MatchContext } from "../rules/matchRules.js";
import { rescaleCount } from "../rules/rescale.js";
import { fitSectionShaping } from "./shaping.js";

// A total the pattern builds from a start and some repeats ("Cast on 44 (48,
// 52) sts ... Repeat Rows 1-2 another 7 (8, 9) times ... 78 (86, 94) sts"),
// where the parse didn't give the shaping in a form fitSectionShaping() can
// work out. Rescaled on its own, the total moves and the start and repeats
// don't, so the page no longer adds up.
//
// The pattern's own size lists say how they're related, without reading the
// instructions: total = start + k + b * repeats, with the same k and b in
// every size. Where that holds exactly in every size, the start and total
// follow the gauge and the repeats take up the difference, so the total lands
// where the repeats take it. Repeats that are the same in every size stay, and
// the total follows the start; a start that's the same in every size stays,
// and only the repeats change. Where no relation holds, the total is left as
// printed (and so listed as missed), since one that doesn't add up is worse.

// A size list with a number for every size.
export interface SizeList {
    start: number;
    end: number;
    // By size, null for a placeholder.
    values: Array<number | null>;
    // Where the knitter's number is.
    own: number;
}

// How a total is built, size by size: total = start + k + perRepeat * repeats
// + perExtra * extra. k is the same in every size, and so are the others'
// multipliers. A missing start is one that's the same in every size, and is
// part of k.
export interface Relation {
    start: SizeList[] | null;
    repeats: SizeList[] | null;
    perRepeat: number;
    extra: SizeList[] | null;
    perExtra: number;
}

// Sizes a relation has to hold in, so it isn't chance.
const FEWEST_SIZES = 4;
// The most stitches one repeat can add or take away.
const MOST_PER_REPEAT = 40;

// "7 (8, 9) times", "10 (10) 11 more times", "a total of 16 times".
const TIMES_AFTER = /^[\s)\]]*(?:(?:more|additional|further|extra)\s+)?(?:ti|\uFFFD)mes?\b/i;
// A start: "Cast on 44 (48) sts", "CO 80 (84)", "pick up 60 (64)".
const START_BEFORE = /\b(?:co|cast\s+on|pick\s+up(?:\s+and\s+knit)?|pu)\s*$/i;
// Wording that says the total is built from what comes before it: "2 sts
// inc'd", or repeats of rows that increase or decrease. Not repeats of plain
// rows ("Work Round 2 a total of 6 times" in rib), or "rep from * once more" or
// "one more time", a repeat within a row.
const STATED_CHANGE = /\b(?:inc|dec)r?['’]?d\b|\b(?:increased|decreased)\b/i;
const REPEAT_COUNT = /(?:\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))[\s)\]]*(?:(?:more|additional|further|extra)\s+)?(?:ti|\uFFFD)mes\b|\btwice\s+more\b/gi;
// Not "inches", "including" or "decorative".
const SHAPING_WORDS = /\b(?:m1\w*|make\s+(?:one|inc(?:r\w*)?)|inc(?:s|r\w*|['’]?d)?|dec(?:s|r\w*|['’]?d)?|kfb|pfb|\w*tog\w*|ssk|ssp|skp)\b/i;
// How far back the rows a repeat count repeats are looked for.
const REPEATED_ROWS = 250;

function isBuilt(text: string, start: number, end: number): boolean {
    const before = text.slice(start, end);
    if (STATED_CHANGE.test(before)) return true;
    return [...before.matchAll(REPEAT_COUNT)].some(m => SHAPING_WORDS.test(before.slice(Math.max(0, m.index - REPEATED_ROWS), m.index)));
}
// "Repeat Rows 1-2 until there are 78 (86) sts": the knitter works to the
// total, so it follows the gauge as it is.
const UNTIL_BEFORE = /\buntil\b[^.;:]{0,40}$/i;
// A section that opens by casting on starts from what it casts on.
const OWN_CAST_ON = /\b(?:co|cast\s+on)\s+\d/i;
const OPENING = 150;

// Every size list of counts with a place for every size, in text order. Not
// lengths ("10.5 (12)"), or a list with a placeholder in the knitter's place.
export function fullSizeLists(context: MatchContext): SizeList[] {
    const { resolved, patternText } = context;
    if (!resolved) return [];
    const lists = new Map<number, SizeList>();
    const lengths = new Set<number>();
    for (const [offset, slot] of context.slots) {
        if (slot.length !== resolved.totalSizes) continue;
        let list = lists.get(slot.listStart);
        if (!list) lists.set(slot.listStart, list = { start: slot.listStart, end: slot.listEnd, values: Array(slot.length).fill(null), own: -1 });
        const printed = /^\d+(?:\.\d+)?/.exec(patternText.slice(offset))![0];
        if (printed.includes(".")) lengths.add(slot.listStart);
        list.values[slot.slot - 1] = Number(printed);
        if (slot.slot === resolved.position) list.own = offset;
    }
    return [...lists.values()].filter(list => list.own >= 0 && !lengths.has(list.start)).sort((a, b) => a.start - b.start);
}

const sameValues = (a: SizeList, b: SizeList) => a.values.every((v, i) => v === b.values[i]);

// Lists with the same numbers are the same count printed again: one group.
function groupByValues(lists: SizeList[]): SizeList[][] {
    const groups: SizeList[][] = [];
    for (const list of lists) {
        const group = groups.find(g => sameValues(g[0]!, list));
        if (group) group.push(list);
        else groups.push([list]);
    }
    return groups;
}

// The multipliers that make total - start - b * repeats - b2 * extra the same
// in every size that has all four, or null. At least FEWEST_SIZES sizes.
// Repeats that are the same in every size fit with any multiplier, so they
// aren't repeats here (the start-only relation covers them).
function fit(total: SizeList, start: SizeList | null, repeats: SizeList | null, extra: SizeList | null): { perRepeat: number; perExtra: number } | null {
    const sizes = total.values.flatMap((t, i) => {
        const s = start ? start.values[i] : 0;
        const r = repeats ? repeats.values[i] : 0;
        const e = extra ? extra.values[i] : 0;
        return t === null || s === null || s === undefined || r === null || r === undefined || e === null || e === undefined ? [] : [{ t, s, r, e }];
    });
    if (sizes.length < FEWEST_SIZES) return null;
    if (repeats && new Set(sizes.map(({ r }) => r)).size === 1) return null;
    if (extra && new Set(sizes.map(({ e }) => e)).size === 1) return null;
    const perRepeats = repeats ? [...Array(2 * MOST_PER_REPEAT + 1).keys()].map(i => i - MOST_PER_REPEAT).filter(b => b !== 0) : [0];
    for (const perRepeat of perRepeats) {
        const left = sizes.map(({ t, s, r, e }) => ({ k: t - s - perRepeat * r, e }));
        // The extra's multiplier is the one two sizes with different extras
        // give: there's only one.
        let perExtra = 0;
        if (extra) {
            const a = left[0]!, b = left.find(({ e }) => e !== a.e)!;
            perExtra = (b.k - a.k) / (b.e - a.e);
            if (!Number.isInteger(perExtra) || perExtra === 0 || Math.abs(perExtra) > MOST_PER_REPEAT) continue;
        }
        if (new Set(left.map(({ k, e }) => k - perExtra * e)).size === 1) return { perRepeat, perExtra };
    }
    return null;
}

// How the total is built from the lists before it: the simplest relation that
// holds, or null if none does or two different ones do. Starts and repeats
// are lists grouped by their numbers.
export function findRelation(total: SizeList, starts: SizeList[][], repeats: SizeList[][]): Relation | null {
    // Relations that use the section's own repeats come first, and so do
    // simpler ones: a start a fixed distance from the total can be chance.
    const tiers: Array<Array<{ start: SizeList[] | null; repeats: SizeList[] | null; extra: SizeList[] | null }>> = [
        starts.flatMap(start => repeats.map(r => ({ start, repeats: r, extra: null }))),
        // The start is the same in every size.
        repeats.map(r => ({ start: null, repeats: r, extra: null })),
        // Two sets of repeats ("another 7 (8) times, then Row 1 another 1 (0) time").
        starts.flatMap(start => repeats.flatMap((r, i) => repeats.slice(i + 1).map(extra => ({ start, repeats: r, extra })))),
        repeats.flatMap((r, i) => repeats.slice(i + 1).map(extra => ({ start: null, repeats: r, extra }))),
        // Repeats that are the same in every size, so not a list.
        starts.map(start => ({ start, repeats: null, extra: null })),
    ];
    for (const tier of tiers) {
        const found: Relation[] = [];
        for (const { start, repeats: r, extra } of tier) {
            const multipliers = fit(total, start?.[0] ?? null, r?.[0] ?? null, extra?.[0] ?? null);
            if (!multipliers) continue;
            // A start the total equals in every size isn't building it.
            if (!r && start && sameValues(start[0]!, total)) continue;
            found.push({ start, repeats: r, extra, ...multipliers });
        }
        if (found.length === 1) return found[0]!;
        if (found.length > 1) return null;
    }
    return null;
}

export interface LoneTotals {
    placed: PlacedCount[];
    // Totals left as printed, since nothing showed how they're built.
    leftAsPrinted: number[];
}

const multipleOf = (section: WorkingSection) => Number(section.repeat_multiple ?? 1) || 1;

// Run before the part totals are settled and the shaping is worked out.
// Gives each lone total's section (and the sections after it on the same
// count) its new count, so the part lists and later sections follow it, and
// places the start and repeats. `exclude` gets the numbers placed here, so the
// part lists leave them alone.
export function alignLoneTotals(context: MatchContext, sections: WorkingSection[], ranges: SectionRanges, pattern: Gauge, knitter: Gauge, exclude: Set<number>): LoneTotals {
    const result: LoneTotals = { placed: [], leftAsPrinted: [] };
    if (!(pattern.sts > 0 && knitter.sts > 0) || !context.resolved) return result;
    const text = context.patternText;
    const all = fullSizeLists(context);
    const sectionAt = (offset: number) => [...ranges].find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const newCount = (section: WorkingSection) => section.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, Number(section.stitch_count), multipleOf(section), section.name ?? "", "stitches");
    const own = (list: SizeList) => list.values[context.resolved!.position - 1]!;

    sections.forEach((section, index) => {
        const total = Number(section.stitch_count);
        const range = ranges.get(index);
        if (!(total > 1) || !range || range.start < 0 || section.new_stitch_count !== undefined) return;
        if (section.heel_turns?.length || /\b(?:heel|toe|gusset)\b/i.test(section.name ?? "")) return;
        // Shaping that can be worked out is fitted as it is.
        if (fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows).some(phase => phase)) return;
        // Not lists an earlier section placed or left as printed.
        const lists = all.filter(list => !isClaimed(context, list.own) && !exclude.has(list.own));
        const totalList = lists.find(list => list.start >= range.start && list.end <= range.end && own(list) === total && new Set(list.values).size > 1);
        if (!totalList || !isBuilt(text, range.start, totalList.start)) return;

        // A start can be in the section before (a cast-on of its own), unless
        // this one opens by casting on; the repeats are in this one.
        const previous = ranges.get(index - 1);
        const castOn = OWN_CAST_ON.exec(text.slice(range.start, Math.min(totalList.start, range.start + OPENING)));
        const from = castOn ? range.start + castOn.index : previous && previous.start >= 0 && previous.start < range.start ? previous.start : range.start;
        const before = lists.filter(list => list.start >= from && list.end <= totalList.start && !sameValues(list, totalList));
        const starts = groupByValues(before.filter(list => STITCH_UNIT_REGEX.test(text.slice(list.end, list.end + 20)) || START_BEFORE.test(text.slice(Math.max(0, list.start - 25), list.start))));
        const repeats = groupByValues(before.filter(list => list.start >= range.start && TIMES_AFTER.test(text.slice(list.end, list.end + 30))));
        const relation = findRelation(totalList, starts, repeats);
        const rescaled = relation && rescaleRelation(relation, totalList, section, sections, sectionAt, pattern, knitter, own, newCount);
        if (!rescaled) {
            if (UNTIL_BEFORE.test(text.slice(Math.max(0, totalList.start - 60), totalList.start))) return;
            // Left as printed wherever it's printed in its section.
            const at = lists.filter(list => list.start >= range.start && list.end <= range.end && sameValues(list, totalList)).map(list => list.own);
            claim(context, at);
            result.leftAsPrinted.push(...at);
            return;
        }
        const by = rescaled.total - newCount(section);
        section.new_stitch_count = rescaled.total;
        let end = range.end;
        for (let next = index + 1; next < sections.length; next++) {
            const after = sections[next]!;
            if (Number(after.stitch_count) !== total || after.shaping_phases?.length || after.new_stitch_count !== undefined) break;
            after.new_stitch_count = rescaled.total;
            end = Math.max(end, ranges.get(next)?.end ?? end);
        }
        // Totals printed later in the section, or the ones on its count, are
        // built on this one.
        if (by !== 0) (context.totalShifts ??= []).push({ start: totalList.end, end, by });
        if (rescaled.startSection) rescaled.startSection.new_stitch_count = rescaled.start;
        const placed = [
            ...rescaled.startPlaced ? (relation.start ?? []).map(list => ({ offset: list.own, from: own(list), to: rescaled.start })) : [],
            ...(relation.repeats ?? []).map(list => ({ offset: list.own, from: own(list), to: rescaled.repeats, canBeZero: true })),
        ];
        result.placed.push(...placed);
        // A second set of repeats stays as printed: the total counts on it.
        const settled = [...placed.map(p => p.offset), ...(relation.extra ?? []).map(list => list.own)];
        claimSizeLists(context, settled);
        for (const offset of settled) exclude.add(offset);
    });
    return result;
}

interface Rescaled {
    total: number;
    start: number;
    repeats: number;
    // The section the start is the count of, which the start is settled for.
    startSection: WorkingSection | undefined;
    // Whether the start needs placing, since no section's count stamps it.
    startPlaced: boolean;
}

// The new start, repeats and total. Null where no count of repeats gives a
// total above nothing: at least one repeat, or none where a size has none.
function rescaleRelation(relation: Relation, totalList: SizeList, section: WorkingSection, sections: WorkingSection[], sectionAt: (offset: number) => number | undefined, pattern: Gauge, knitter: Gauge, own: (list: SizeList) => number, newCount: (section: WorkingSection) => number): Rescaled | null {
    const total = own(totalList);
    const startList = relation.start?.[0];
    const start = startList ? own(startList) : 0;
    const repeats = relation.repeats ? own(relation.repeats[0]!) : 0;
    const k = total - start - relation.perRepeat * repeats;

    // The start follows the gauge: as its own section's count where it's one.
    let newStart = 0;
    let startSection: WorkingSection | undefined;
    if (startList) {
        const holder = sections[sectionAt(startList.own) ?? -1];
        if (holder && holder !== section && Number(holder.stitch_count) === start) startSection = holder;
        newStart = startSection ? newCount(startSection) : rescaleCount(pattern.sts, knitter.sts, start, 1, section.name ?? "", "stitches");
        if (!(newStart > 0)) return null;
    }

    if (!relation.repeats) {
        const newTotal = newStart + k;
        return newTotal > 0 ? { total: newTotal, start: newStart, repeats: 0, startSection, startPlaced: !startSection } : null;
    }
    // The repeats take the total as near the gauge's as they can, keeping to
    // its stitch pattern's repeat where one that does is within a repeat of it.
    const ideal = total * knitter.sts / pattern.sts;
    const multiple = multipleOf(section);
    const fewest = Math.min(1, ...relation.repeats[0]!.values.filter((v): v is number => v !== null));
    const b = relation.perRepeat;
    const nearest = Math.round((ideal - newStart - k) / b);
    let best: { repeats: number; total: number; fits: boolean; off: number } | null = null;
    for (let r = nearest - multiple - 2; r <= nearest + multiple + 2; r++) {
        const newTotal = newStart + k + b * r;
        if (r < fewest || newTotal <= 0) continue;
        const candidate = { repeats: r, total: newTotal, fits: (newTotal - total) % multiple === 0 && Math.abs(newTotal - ideal) <= multiple, off: Math.abs(newTotal - ideal) };
        if (!best || (candidate.fits && !best.fits) || (candidate.fits === best.fits && candidate.off < best.off)) best = candidate;
    }
    if (!best) return null;
    return { total: best.total, start: newStart, repeats: best.repeats, startSection, startPlaced: !!startList && !startSection };
}
