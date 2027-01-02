import { isClaimed, isKnittersSlot, isSizeOrMeasurement, type MatchContext } from "./matchRules.js";
import type { Gauge, PlacedCount } from "../types.js";
import type { Range, SectionCounts as Section } from "../types.js";
import { fitSteps, fixedStitches, fullSizeLists, isStitchCount, nearestSplitTotal, solveSplit, splitHolding, type SplitPart } from "./links.js";
import { rescaleCount } from "./rescale.js";
import { findListsByLayout, type FoundList, type Item } from "./listFinder.js";

// After a step, many patterns say how a yoke's stitches are split between its
// parts, and later steps use those parts again:
//   "Fronts: 50 sts each, Back: 102 sts, Sleeves: 68 sts each, Raglan: 3 sts
//   each, 12 total. Total: 350 sts" ... "knit the 72 held sleeve sts"
//   "K15 sts (Back), PM, K10 sts (Sleeve), PM, K30 sts (Front), ..."
//   "[101 sts: 16 sts for each front, 17 sts for each sleeve, and 35 sts for back]"
//   "There are now 396 sts on the needle. ... Distribution of stitches: 55 sts
//   (left front), 1 raglan st, 84 sts (left sleeve), 1 raglan st, ..."
//   "= 352 sts. The stitch distribution is now: 113 sts for the back/front, 61
//   sts for each sleeve and 1 raglan-st between all parts."
// The parse only gives the total, so without this the parts stay as printed
// and no longer add up to it. A list is only read when its parts add up to the
// total exactly; the new total is split the same way, so they still do.

// One number in a list, and the parts it counts for.
// `weight`: "Fronts: 50 sts each" is two fronts, "98 sts each Back and Front"
// is one back and one front. `fixed`: raglan lines and seam stitches belong to
// the stitch pattern, not the size.
interface PartNumber extends SplitPart {
    // "1 raglan-st between all parts": one for each part of its list.
    betweenParts: boolean;
    // Where its wording starts and ends.
    from: number;
    to: number;
    // Every number of its size list, for nothing else to take.
    listStart: number;
    listEnd: number;
}

interface PartList {
    numbers: PartNumber[];
    total: number;
    newTotal: number;
    // The printed total, if the list has one.
    totalAt: { offset: number; listStart: number; listEnd: number } | undefined;
    start: number;
    end: number;
    // New value for each number, by offset.
    newValues: Map<number, number>;
    key: string;
    run: Run;
}

const PART = String.raw`(front|back|sleeve|shoulder|raglan)s?(?![a-z])`;
// "sts (each front)", "sts for each sleeve", "stitches per sleeve", "right
// sleeve stitches", "sts (Back)", "sts each Back and Front", "sts (front/back)",
// "sts for the right sleeve", "raglan st", "raglan-st between all parts".
const PART_AFTER = new RegExp(String.raw`^[)\]]?(?:,(?=\s*(?:(?:right|left)\s+)?(?:front|back|sleeve|shoulder|raglan)s?\s+(?:sts?|stitches)\b(?!\s*:)))?\s*(?:sts?\.?|stitches)?\s*\(?\s*(?:(?:for|of)\s+(?:the\s+)?)?(?:(each|per)\s+)?(?:(?:right|left)\s+)?${PART}(?:\s*(?:and|&|\/)\s*${PART})?(?:[\s-]*(?:sts?|stitches)\b)?(\s+seam)?(\s+between\s+(?:all\s+|the\s+|each\s+)?(?:parts|pieces|sections))?\)?`, "i");
// "Fronts : 50 sts each", "Each shoulder: 14 sts", "Back: 60 sts".
const PART_BEFORE = new RegExp(String.raw`(?:^|[^a-z])((?:each\s+)?(?:(?:right|left)\s+)?${PART}\s*:\s*)$`, "i");
// "each" in lower case: a capital "Each" starts the next label ("Back: 60 sts
// Each shoulder: 14 sts").
const STS_AFTER = /^[)\]]?\s*(?:[Ss][Tt][Ss]?\.?|[Ss]titches|STITCHES)(\s+each\b)?/;
// Separators between the numbers of one list.
const BETWEEN = /^[\s,;:.()[\]+&]*(?:(?:and|pm|sm|k|p)\b[\s,;:.()[\]+&]*)*$/i;
const NEAR = 40;
// Wording that makes a number a total: "Total : 350", "a total of 128 sts,
// divided as follows:", "106 stitches total", "320 sts;", "[101 sts:". A colon
// alone doesn't: "Row 62:" is a row.
const TOTAL_BEFORE = /(?:total(?:\s+of)?|=|\[)\s*:?\s*$/i;
const TOTAL_AFTER = /^[)\]]?\s*(?:(?:sts?\.?|stitches)\s*[;:\]]|(?:sts?\.?|stitches)?\s*(?:total\b|,\s*divided\b))/i;
// A total a sentence or two before its list, worded as one: "There are now
// (a total of) 396 sts", "A total of 296 sts", "= 352 sts". Further than NEAR,
// so the wording has to say so on both sides.
const FAR = 300;
// A size list can open with a bracket: "A total of (256) 272 (296) sts".
const FAR_TOTAL_BEFORE = /(?:\bnow\s+(?:a\s+total\s+of\s+)?|\btotal\s+of\s+|=\s*)[([]?$/i;
const FAR_TOTAL_AFTER = /^[)\]]?\s*(?:sts?\b|stitches\b)/i;
// A part named anywhere in some text.
const NAMES_PART = new RegExp(String.raw`\b${PART}`, "i");
// Numbers that name a row, round or size, never a count.
const NOT_A_COUNT = /\b(?:rows?|rnds?|rounds?|sizes?)\s*$/i;
function partNumbers(context: MatchContext, exclude?: Set<number>): Array<{ offset: number; value: number; listStart: number; listEnd: number }> {
    const { patternText, slots } = context;
    const found = [];
    for (const m of patternText.matchAll(/(?<![\d.])\d+(?!\d|\.\d)/g)) {
        if (isClaimed(context, m.index) || exclude?.has(m.index)) continue;
        const slot = slots.get(m.index);
        // The knitter's number, also in a list for only some sizes ("Sizes 5
        // (6, 7, 8, 9) only").
        if (slot && !isKnittersSlot(context, slot)) continue;
        found.push({ offset: m.index, value: Number(m[0]), listStart: slot?.listStart ?? m.index, listEnd: slot?.listEnd ?? m.index + m[0].length });
    }
    return found;
}

function readPart(text: string, n: { offset: number; value: number; listStart: number; listEnd: number }): PartNumber | null {
    const make = (parts: string[], each: boolean, fixed: boolean, from: number, to: number, betweenParts = false): PartNumber => {
        const one = parts.length === 1 ? (parts[0] === "raglan" ? 4 : 2) : 1;
        return { ...n, parts, weight: (each ? one : 1) * parts.length, fixed: fixed || parts.includes("raglan"), betweenParts, from, to };
    };
    // A part named before the number goes first: in "Fronts : 50 sts each Back :
    // 102 sts", the "Back" after the 50 is the next part's.
    const before = PART_BEFORE.exec(text.slice(Math.max(0, n.listStart - 30), n.listStart));
    if (before) {
        // A lower-case "each" ends the number before: "Fronts : 50 sts each Back : 102".
        const label = before[1]!.replace(/^each\s+/, "");
        const sts = STS_AFTER.exec(text.slice(n.listEnd, n.listEnd + 20));
        const each = /^Each\b/.test(label) || !!sts?.[1];
        const seam = /^[)\]]?\s*(?:sts?\.?|stitches)?\s*\(?\s*seam/i.test(text.slice(n.listEnd, n.listEnd + 20));
        return make([before[2]!.toLowerCase()], each, seam, n.listStart - label.length, n.listEnd + (sts?.[0].length ?? 0));
    }
    const after = PART_AFTER.exec(text.slice(n.listEnd, n.listEnd + 60));
    if (!after) return null;
    const parts = [after[2]!, after[3]].filter((p): p is string => !!p).map(p => p.toLowerCase());
    // "58 sts for fronts" is each front.
    const plural = parts.length === 1 && new RegExp(String.raw`\b${parts[0]}s\b`, "i").test(after[0]);
    return make(parts, !!after[1] || plural, !!after[4], n.listStart, n.listEnd + after[0].length, !!after[5] && parts[0] === "raglan");
}

// How far a total printed here moves with one before it (see loneTotals.ts).
function shiftAt(context: MatchContext, offset: number): number {
    return context.totalShifts?.find(({ start, end }) => offset >= start && offset < end)?.by ?? 0;
}

function sectionAt(ranges: Map<number, Range>, offset: number): number | undefined {
    return [...ranges].find(([, r]) => r.start >= 0 && offset >= r.start && offset < r.end)?.[0];
}

function newCount(section: Section, count: number, pattern: Gauge, knitter: Gauge): number {
    return section.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, count, Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "stitches");
}

// The count its shaping starts from, as the shaping is worked out.
function newStart(section: Section, count: number, pattern: Gauge, knitter: Gauge): number {
    return section.new_start_count ?? rescaleCount(pattern.sts, knitter.sts, count, Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "shaping-start");
}

export interface Run {
    numbers: PartNumber[];
    sum: number;
    start: number;
    end: number;
    total: { offset: number; listStart: number; listEnd: number } | undefined;
    // The section whose count the parts add up to.
    section: number | undefined;
    // The parts add up to the count the section's shaping starts from.
    atShapingStart: boolean;
    // Counts given to later sections from one part's new value ("Sleeves" on
    // the sleeves' held stitches), by part: its mentions have to agree.
    given: Map<string, number>;
    // The list just before it among all the lists found, set the first time
    // they're split (see findPartLists()): a later pass may not have it.
    previous?: Run | null;
    // Split into new values in some pass (see findPartLists()).
    split?: boolean;
    // The parts' counts carried from the list before when it groups the same
    // stitches another way (see regrouped()), kept for passes that don't
    // have that list, and the total they were for.
    regrouped?: { total: number; ideals: Map<number, number> };
    // Found by its layout, not its wording (see listFinder.ts).
    byLayout?: boolean;
}

// Whether a list has neither a printed total nor a section's count to go
// by: a status line read from its size lists alone.
export const isFree = (run: Run) => !run.total && run.section === undefined;

// `kept`: totals left as printed on purpose (see loneTotals.ts). A list that
// adds up to one nearby is left as printed too, or its parts would no longer
// add up to it.
function findRuns(context: MatchContext, sections: Section[], ranges: Map<number, Range>, exclude?: Set<number>, kept?: Set<number>): Run[] {
    const text = context.patternText;
    const numbers = partNumbers(context, exclude);

    // Part numbers with nothing but separators between them.
    const groups: PartNumber[][] = [];
    let group: PartNumber[] = [];
    for (const part of numbers.map(n => readPart(text, n))) {
        if (!part) continue;
        const last = group[group.length - 1];
        if (last && part.from >= last.to && part.from - last.to <= NEAR && BETWEEN.test(text.slice(last.to, part.from))) group.push(part);
        else {
            if (group.length >= 2) groups.push(group);
            group = [part];
        }
    }
    if (group.length >= 2) groups.push(group);

    // Lists in any other wording (see listFinder.ts), away from those ones.
    const byLayout = new Map<PartNumber[], FoundList>();
    if (context.resolved) {
        const sizes = context.resolved.totalSizes;
        const items: Item[] = numbers.map(n => {
            const listed = context.slots.has(n.offset);
            const values = listed ? sizeValues(context, n.listStart) : Array<number>(sizes).fill(n.value);
            return { ...n, listed, values: values?.every((v): v is number => v !== null) ? values : null };
        });
        const isRead = (item: Item) => groups.some(g => item.offset >= g[0]!.from && item.offset < g.at(-1)!.to);
        for (const found of findListsByLayout(text, items, isRead)) {
            const list = found.numbers.map(({ values: _, listed: __, ...n }): PartNumber => ({ ...n, betweenParts: false, from: n.listStart, to: n.listEnd }));
            groups.push(list);
            byLayout.set(list, found);
        }
        groups.sort((a, b) => a[0]!.from - b[0]!.from);
    }

    const runs: Run[] = [];
    for (const [g, group] of groups.entries()) {
        // A stitch between every two parts, round the yoke: as many as the parts.
        const partsAround = group.filter(n => !n.fixed).reduce((s, n) => s + n.weight, 0);
        const run = group.map(n => n.betweenParts ? { ...n, weight: partsAround } : n);
        const sum = run.reduce((s, n) => s + n.weight * n.value, 0);
        const start = run[0]!.from, end = run[run.length - 1]!.to;
        const inRun = new Set(run.map(n => n.offset));
        const own = sectionAt(ranges, start);
        // Only a total kept in the list's own section: another section's
        // count of the same size has nothing to do with it.
        const isKeptNearby = [...kept ?? []].some(at => at >= start - FAR && at < end + FAR && sectionAt(ranges, at) === own && Number(/^\d+/.exec(text.slice(at))?.[0]) === sum);
        if (isKeptNearby) continue;
        // A far total is in the list's own section, and after the list before
        // it, which would otherwise take the same total.
        const after = groups[g - 1]?.at(-1)?.to ?? 0;
        // A printed total just before or after, that the parts add up to, or
        // one worded as a total a sentence or two before (the closest).
        const isCount = (n: typeof numbers[number]) => !inRun.has(n.offset) && n.value === sum && !NOT_A_COUNT.test(text.slice(Math.max(0, n.listStart - 10), n.listStart));
        const found = byLayout.get(group);
        const total = found?.total ?? numbers.find(n => isCount(n) && (
            (n.listEnd <= start && start - n.listEnd <= NEAR && (TOTAL_BEFORE.test(text.slice(Math.max(0, n.listStart - 20), n.listStart)) || TOTAL_AFTER.test(text.slice(n.listEnd, n.listEnd + 30))))
            || (n.listStart >= end && n.listStart - end <= NEAR && (TOTAL_BEFORE.test(text.slice(end, n.listStart)) || TOTAL_AFTER.test(text.slice(n.listEnd, n.listEnd + 30))))))
            ?? numbers.filter(n => isCount(n) && n.listEnd <= start && start - n.listEnd <= FAR && n.listStart >= after && sectionAt(ranges, n.offset) === own
                && FAR_TOTAL_BEFORE.test(text.slice(Math.max(0, n.listStart - 25), n.listStart)) && FAR_TOTAL_AFTER.test(text.slice(n.listEnd, n.listEnd + 15))).at(-1);
        // Its own section's count, or with a printed total, the next section's
        // (a list at the end of one step, for the step after). Not any other's:
        // a sleeve of the same count has nothing to do with it.
        const next = [...ranges].filter(([, r]) => r.start >= start).sort(([, a], [, b]) => a.start - b.start)[0]?.[0];
        const counts = (i: number | undefined) => i !== undefined && Number(sections[i]?.stitch_count) === sum;
        // Or the count its own section's shaping starts from.
        const startsShaping = own !== undefined && Number(sections[own]?.shaping_phases?.[0]?.start_stitch_count) === sum;
        const section = counts(own) || startsShaping ? own : total && counts(next) ? next : undefined;
        // A list with neither, a status line after a step ("[78 (...) sts
        // (front), 44 (...) sts (each sleeve), 78 (...) sts (back)]"), only
        // when its parts are in size lists for every size: a list in one size's
        // own instructions ("Size M only") may not be the knitter's. A part the
        // same in every size ("5 sts (each front), 2 sts (each shoulder
        // seam)") belongs to the stitch pattern, and stays.
        // Nor when a number just before or after it names a part this can't
        // read, so the list may be cut short: "k25 front stitches, pm, k8 (8,
        // 8) [9, 9], left sleeve stitches" (a stray comma), "1 raglan st, 116
        // (...) m (front)" (a misprint). Its parts would no longer match the
        // ones left out.
        let parts = run;
        if (!total && section === undefined && !found) {
            const everySize = (n: PartNumber) => !!context.resolved && context.slots.get(n.offset)?.length === context.resolved.totalSizes;
            const moves = (n: PartNumber) => everySize(n) && n.value > 0;
            if (!run.some(n => !n.fixed && moves(n))) continue;
            // A part in a list for only some sizes is neither the same in
            // every size nor known to change with it: leave the list.
            if (run.some(n => !n.fixed && context.slots.has(n.offset) && !everySize(n))) continue;
            const namesPart = (n: typeof numbers[number], until: number) => NAMES_PART.test(text.slice(n.listEnd, Math.min(until, n.listEnd + NEAR)).split(/[.;]/)[0]!);
            // A number in the sentence before or after is another step's
            // ("...]. Place 44 sleeve sts on hold"), not one the list left out.
            const sameSentence = (from: number, to: number) => !/[.;]/.test(text.slice(from, to));
            const cutShort = numbers.some(n => !inRun.has(n.offset) && (
                (n.listStart >= end && n.listStart - end <= NEAR && sameSentence(end, n.listStart) && namesPart(n, Infinity))
                || (n.listEnd <= start && start - n.listEnd <= NEAR && sameSentence(n.listEnd, start) && namesPart(n, start))));
            if (cutShort) continue;
            parts = run.map(n => moves(n) ? n : { ...n, fixed: true });
        }
        // A part none of in this size ("0 (0, 2, 2, 4) sts (each shoulder)")
        // stays none: a part can't go below 1 once it moves.
        parts = parts.map(n => n.value === 0 ? { ...n, fixed: true } : n);
        runs.push({ numbers: parts, sum, start, end, total: total && { offset: total.offset, listStart: total.listStart, listEnd: total.listEnd }, section, atShapingStart: !counts(own) && startsShaping, given: new Map(), byLayout: !!found });
    }
    return runs;
}

// The count a later section was given for this part (see settlePartTotals()).
const givenTo = (run: Run) => (n: PartNumber) => !n.fixed && n.parts.length === 1 ? run.given.get(n.parts[0]!) : undefined;

// Whether a count is the total a list's parts add up to: its own total, or
// for a list with none (one in a section of its own, after the step that
// made the count), the same count not far before it.
// A list with neither (see isFree()) has no total to stand for: a count of the
// same size nearby may belong to any other step.
export function isRunTotal(context: MatchContext, run: Run, offset: number): boolean {
    if (run.total) return run.total.offset === offset;
    if (isFree(run)) return false;
    return offset < run.start && run.start - offset <= FAR && Number(/^\d+/.exec(context.patternText.slice(offset))?.[0]) === run.sum;
}

// The total a repeat step was fixed to (see repeatSteps.ts) that a list's
// parts add up to, if any.
function stepFixOf(context: MatchContext, run: Run): number | undefined {
    for (const [offset, to] of context.stepFixes ?? []) if (isRunTotal(context, run, offset)) return to;
    return undefined;
}

// Whether a list's parts can add up to this total (see repeatSteps.ts): as
// findPartLists() splits them, with any part a later section was given held.
export function canSplitTo(run: Run, total: number): boolean {
    return splitHolding(run.numbers, total, givenTo(run)) !== null;
}

// Before the shaping is worked out: a section whose count is split into parts
// starts from a count the parts can make, so the shaping after it adds up too.
// Not one with shaping of its own: its shaping might not land on that count,
// and it's split however the shaping ends.
// A later section worked on one part's stitches ("knit the 72 held sleeve
// sts") starts from that part's new count, not one rounded on its own. The
// lists found are the ones rescalePartCounts() then stamps.
// `exclude`: numbers something else will take (a sock's cuff panel). `kept`:
// totals left as printed (see findRuns).
export function settlePartTotals(context: MatchContext, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge, exclude?: Set<number>, kept?: Set<number>): Run[] {
    if (!(pattern.sts > 0 && knitter.sts > 0)) return [];
    const runs = findRuns(context, sections, ranges, exclude, kept);
    const shaped = (section: Section) => !!section.shaping_phases?.length;
    for (const run of runs) {
        const section = run.section === undefined ? undefined : sections[run.section];
        // A total a repeat step was fixed to (see repeatSteps.ts): the count
        // the section has, or starts its shaping from, as the parts are split to.
        const fixed = stepFixOf(context, run);
        if (section && fixed && run.atShapingStart && section.new_start_count === undefined) {
            Object.assign(section, { new_start_count: fixed, start_agrees: true });
            continue;
        }
        if (!section || run.atShapingStart || shaped(section) || section.new_stitch_count !== undefined) continue;
        const multiple = Number(section.repeat_multiple ?? 1) || 1;
        // A list linked to the one before, part by part, goes on from it.
        // (One with a printed total is carried by its total: see carriedTotal().)
        const linked = run.total ? null : linkedTo(context, findPartLists(context, sections, ranges, pattern, knitter, runs.slice(0, runs.indexOf(run))), run, knitter.sts / pattern.sts);
        const plain = linked?.complete && (linked.total - run.sum) % multiple === 0 ? linked.total : newCount(section, run.sum, pattern, knitter);
        const reachable = fixed || (plain > 0 ? nearestSplitTotal(run.numbers, plain, multiple) : null);
        // What the section would get without this: a linked total can be another.
        if (reachable === null || reachable === newCount(section, run.sum, pattern, knitter)) continue;
        section.new_stitch_count = reachable;
        // The steps after it worked on the same stitches, as alignShapingEnds()
        // does after shaping.
        for (let next = run.section! + 1; next < sections.length; next++) {
            const after = sections[next]!;
            if (shaped(after) || Number(after.stitch_count) !== run.sum || after.new_stitch_count !== undefined) break;
            after.new_stitch_count = reachable;
        }
    }

    const lists = findPartLists(context, sections, ranges, pattern, knitter, runs);
    lists.forEach((list, i) => {
        // As far as its mentions reach: up to the next list.
        const until = lists[i + 1]?.start ?? Infinity;
        const byPart = new Map<string, PartNumber[]>();
        for (const n of list.numbers) if (!n.fixed && n.parts.length === 1) byPart.set(n.parts[0]!, [...byPart.get(n.parts[0]!) ?? [], n]);
        for (const [part, numbers] of byPart) {
            if (new Set(numbers.map(n => n.value)).size !== 1) continue;
            const value = numbers[0]!.value, to = list.newValues.get(numbers[0]!.offset)!;
            sections.forEach((section, index) => {
                const range = ranges.get(index);
                if (!range || range.start < list.end || range.start >= until || index === list.run.section) return;
                if (!new RegExp(String.raw`\b${part}`, "i").test(section.name ?? "")) return;
                // Only a count that keeps its stitch pattern's repeat.
                if ((to - value) % (Number(section.repeat_multiple ?? 1) || 1) !== 0) return;
                if (!shaped(section) && Number(section.stitch_count) === value && section.new_stitch_count === undefined) section.new_stitch_count = to;
                else if (shaped(section) && Number(section.shaping_phases![0]!.start_stitch_count) === value && section.new_start_count === undefined) Object.assign(section, { new_start_count: to, start_agrees: true });
                else return;
                list.run.given.set(part, to);
            });
        }
    });
    return runs;
}

// A size list's numbers by size, when it has one for every size.
function sizeValues(context: MatchContext, listStart: number): Array<number | null> | null {
    const { resolved, patternText } = context;
    if (!resolved) return null;
    const values: Array<number | null> = Array(resolved.totalSizes).fill(null);
    for (const [offset, slot] of context.slots) {
        if (slot.listStart !== listStart) continue;
        if (slot.length !== resolved.totalSizes) return null;
        values[slot.slot - 1] = Number(/^\d+/.exec(patternText.slice(offset))![0]);
    }
    return values.some(v => v !== null) ? values : null;
}

// A list's sum in each size, from its parts' size lists (a part with none is
// the same in every size).
function runSizeSums(context: MatchContext, run: Run): Array<number | null> | null {
    const total = context.resolved?.totalSizes;
    if (!total) return null;
    const sums: Array<number | null> = Array(total).fill(0);
    for (const n of run.numbers) {
        const slot = context.slots.get(n.offset);
        const values = slot ? sizeValues(context, slot.listStart) : Array(total).fill(n.value);
        if (!values) return null;
        values.forEach((v, i) => { sums[i] = v === null || sums[i] === null ? null : sums[i]! + n.weight * v; });
    }
    return sums;
}

// Where a list and its total begin and end.
const spanStart = (run: Run) => run.total ? Math.min(run.start, run.total.listStart) : run.start;
const spanEnd = (run: Run) => run.total ? Math.max(run.end, run.total.listEnd) : run.end;

// Whether a phase of shaping runs through counts between low and high. The
// parse gives its stitches unsigned: the way it goes is towards the next
// phase's start, or for the last, either (the section's count can be the
// one it starts from: one cardigan's yoke is 101, its cast-on).
function shapedBetween(section: Section | undefined, low: number, high: number): boolean {
    const phases = section?.shaping_phases ?? [];
    return phases.some((phase, i) => {
        const start = Number(phase.start_stitch_count), change = Math.abs(Number(phase.stitches_per_event)) * Number(phase.event_count);
        const way = Math.sign(Number(phases[i + 1]?.start_stitch_count) - start) || 0;
        const from = way > 0 ? start : start - change, to = way < 0 ? start : start + change;
        return from < high && to > low;
    });
}

// A total printed a fixed number of stitches on from the list before's, the
// same in every size ("[137 sts: ...] Row 1: ... (8 sts inc'd) ... [145 sts:
// ..."): the steps between add the same whatever the size, so it's that many
// on from the total the list before was stamped with. Only from the list just
// before, if this pass stamps it, in the same section, and not across that
// section's shaping (whose repeats move with the row gauge). A list with no
// printed total uses its parts' sum in each size; one with a total only
// carries from a list with one too.
function carriedTotal(context: MatchContext, run: Run, lists: PartList[], sections: Section[], ranges: Map<number, Range>): number | null {
    const previous = run.previous;
    if (!previous || (run.total && !previous.total) || spanEnd(previous) > spanStart(run)) return null;
    const before = lists.find(list => list.run === previous);
    if (!before) return null;
    const own = sectionAt(ranges, spanStart(run));
    if (sectionAt(ranges, spanStart(previous)) !== own) return null;
    if (own !== undefined && shapedBetween(sections[own], Math.min(previous.sum, run.sum), Math.max(previous.sum, run.sum))) return null;
    // Not across a total rebuilt with its repeats rescaled (see
    // loneTotals.ts): the steps between no longer add what's printed.
    const rebuiltBetween = context.totalShifts?.some(({ start }) => start >= spanEnd(previous) && start <= spanStart(run));
    const at = (r: Run) => r.total?.offset ?? r.start;
    if (rebuiltBetween || shiftAt(context, at(previous)) !== shiftAt(context, at(run))) return null;
    const sums = (r: Run) => r.total ? sizeValues(context, r.total.listStart) : runSizeSums(context, r);
    const values = sums(run), earlier = sums(previous);
    if (!values || !earlier) return null;
    const step = fitSteps({ values }, { values: earlier }, null);
    if (!step) return null;
    const to = before.newTotal + step.fixed;
    // The parts as they're held now (see Run.given) have to make it.
    return to > 0 && canSplitTo(run, to) ? to : null;
}

// A list's total at the new gauge, with nothing else to go by. One with no
// printed total: its parts the same in every size stay, and only the rest
// grow with the gauge ("5 sts (each front), 2 sts (each shoulder seam), 52
// sts (back)" is 14 + 57 at 22 sts, not 73 all told, which would make the
// back 59). A printed total is rescaled whole, as it always has been.
function ownTotal(run: Run, pattern: Gauge, knitter: Gauge): number {
    const fixed = run.total ? 0 : fixedStitches(run.numbers);
    return fixed + rescaleCount(pattern.sts, knitter.sts, run.sum - fixed, 1, "", "stitches");
}

// The same stitches as the list just before, grouped another way: "89 sts for
// the back, 47 sts for the right sleeve, 89 sts for the front and 47 sts for
// the left sleeve" then, after marking a raglan stitch at each edge of the
// back and front, "87 sts for the back/front, 47 sts for each sleeve and 1
// raglan-st between all parts". Each part moves from its new count there by
// what the pattern moves it (back 111 -> 109, sleeves stay 51), not by a fresh
// split of the total, which a knitter couldn't get to. Only parts that list
// gave one count each. A later pass without that list (something has taken
// one of its numbers since) keeps the counts the first pass carried, so the
// sections given a part's count then still agree with the list.
function regrouped(lists: PartList[], run: Run, newTotal: number): ((n: PartNumber) => number) | undefined {
    const before = lists.find(list => list.run === run.previous);
    const kept = run.regrouped?.total === newTotal ? run.regrouped.ideals : undefined;
    if (!before) return kept && (n => kept.get(n.offset) ?? n.value);
    if (before.total !== run.sum || before.newTotal !== newTotal) return undefined;
    // A part counted a different number of times ("40 sts for each front",
    // then "80 sts for the front", both fronts) doesn't move by the same
    // stitches: split the total afresh.
    const weightOf = (list: PartNumber[], part: string) => list.filter(b => !b.fixed && b.parts.includes(part)).reduce((s, b) => s + b.weight / b.parts.length, 0);
    const counts = (part: string) => {
        if (weightOf(before.numbers, part) !== weightOf(run.numbers, part)) return undefined;
        const numbers = before.numbers.filter(b => !b.fixed && b.parts.includes(part));
        const olds = new Set(numbers.map(b => b.value)), news = new Set(numbers.map(b => before.newValues.get(b.offset)));
        return olds.size === 1 && news.size === 1 ? { old: [...olds][0]!, now: [...news][0]! } : undefined;
    };
    const ideals = new Map<number, number>();
    for (const n of run.numbers) {
        if (n.fixed) continue;
        const each = n.parts.map(part => { const c = counts(part); return c && c.now + n.value - c.old; });
        if (each.some(v => v === undefined) || new Set(each).size !== 1) return undefined;
        ideals.set(n.offset, each[0]!);
    }
    run.regrouped = { total: newTotal, ideals };
    return n => ideals.get(n.offset) ?? n.value;
}

// The same parts listed again after increases, grouped another way: "K20
// (Back) ... K40 (Front) ... K20 (Back)", then "48 sts each Front/Back". Each
// part goes from its new count in the list before by the stitches the pattern
// adds to it, scaled the way the total's growth is, not by a fresh split of the
// total. Only where the total grows and no part shrinks.
function grown(before: PartList, run: Run, newTotal: number): ((n: PartNumber) => number) | undefined {
    // Without the stitches that don't follow the gauge, which the later list
    // may have more of ("4 raglan sts").
    const fixed = fixedStitches(run.numbers) - fixedStitches(before.numbers);
    const added = run.sum - before.total - fixed, newAdded = newTotal - before.newTotal - fixed;
    if (!(added > 0 && newAdded > 0)) return undefined;
    // All of each part's stitches, however many numbers they're printed as.
    const stitchesOf = (numbers: PartNumber[], part: string, valueOf: (n: PartNumber) => number) => numbers
        .filter(n => !n.fixed && n.parts.includes(part)).reduce((sum, n) => sum + n.weight / n.parts.length * valueOf(n), 0);
    const ideals = new Map<number, number>();
    for (const n of run.numbers) {
        if (n.fixed) continue;
        let now = 0, then = 0;
        for (const part of n.parts) {
            const printed = stitchesOf(run.numbers, part, b => b.value);
            const old = stitchesOf(before.numbers, part, b => b.value);
            if (!(old > 0) || printed < old) return undefined;
            now += printed;
            then += stitchesOf(before.numbers, part, b => before.newValues.get(b.offset)!) + (printed - old) * newAdded / added;
        }
        ideals.set(n.offset, n.value * then / now);
    }
    return n => ideals.get(n.offset) ?? n.value;
}

// Where a list's parts go from the list before: a part with the same stitches
// in every size hasn't been worked on, so it keeps its new count exactly, and
// one that has grown or shrunk goes on from its new count there by its change
// at the new gauge (in twos if it always changes in twos). Rescaling each
// list on its own gives one back two counts a stitch apart.
interface Linked { held: Map<number, number>; ideals: Map<number, number>; total: number; complete: boolean }

function linkedTo(context: MatchContext, lists: PartList[], run: Run, ratio: number): Linked | null {
    const valuesOf = (n: PartNumber) => context.slots.has(n.offset) ? sizeValues(context, n.listStart) : null;
    const held = new Map<number, number>(), ideals = new Map<number, number>();
    // The nearest list before with this part as one count, the same throughout.
    for (const n of run.numbers) {
        if (n.fixed || n.parts.length !== 1) continue;
        const now = valuesOf(n);
        if (!now || now.some(v => v === null)) continue;
        for (const list of [...lists].reverse()) {
            if (list.end > run.start) continue;
            const before = list.numbers.filter(b => !b.fixed && b.parts.length === 1 && b.parts[0] === n.parts[0]);
            if (!before.length) continue;
            // In as many pieces: two halves of a back aren't one back.
            const pieces = (numbers: PartNumber[]) => numbers.reduce((sum, b) => sum + b.weight, 0);
            if (pieces(before) !== pieces(run.numbers.filter(b => !b.fixed && b.parts.length === 1 && b.parts[0] === n.parts[0]))) break;
            if (new Set(before.map(b => b.value)).size !== 1) break;
            const then = valuesOf(before[0]!);
            if (!then || then.some(v => v === null)) break;
            const changes = now.map((v, i) => v! - then[i]!);
            const to = list.newValues.get(before[0]!.offset)!;
            const step = changes.every(c => c % 2 === 0) ? 2 : 1;
            const change = step * Math.round((n.value - before[0]!.value) * ratio / step);
            if (changes.every(c => c === 0)) held.set(n.offset, to);
            ideals.set(n.offset, to + change);
            break;
        }
    }
    if (!ideals.size) return null;
    // A part the same as one of those in every size goes with it.
    for (const n of run.numbers) {
        if (n.fixed || n.weight !== 1 || ideals.has(n.offset)) continue;
        const now = valuesOf(n);
        const twin = now && run.numbers.find(b => b !== n && b.weight === 1 && ideals.has(b.offset) && valuesOf(b)?.every((v, i) => v !== null && v === now[i]));
        if (twin) ideals.set(n.offset, ideals.get(twin.offset)!);
    }
    const moving = run.numbers.filter(n => !n.fixed);
    const valueOf = (n: PartNumber) => n.fixed ? n.value : ideals.get(n.offset) ?? Math.round(n.value * ratio);
    return { held, ideals, total: run.numbers.reduce((sum, n) => sum + n.weight * valueOf(n), 0), complete: moving.every(n => ideals.has(n.offset)) };
}

// The count its section's shaping reaches part way through, for a list with that
// printed total: "until you have 288 (308, 328) sts [60 (65, 69) for each
// sleeve ...]", before the body alone is increased. From the list on the count
// those increases start from, where there is one, as it was stamped.
function countBetween(context: MatchContext, run: Run, lists: PartList[], sections: Section[], ranges: Map<number, Range>): number | undefined {
    const between = run.total && sections[sectionAt(ranges, run.total.offset) ?? -1]?.counts_between?.find(count => count.was === run.sum);
    if (!between) return undefined;
    const before = lists.findLast(list => list.total === between.from && list.end <= run.start);
    const reached = before ? before.newTotal + between.added : between.joined ? between.now : undefined;
    return reached && canSplitTo(run, reached) ? reached : undefined;
}

// Rounds worked up to a count: "until 56 (64, 72) rounds have been completed".
const ROWS_AFTER = /^[\s)\]]*(?:rows?|rounds?|rnds?)\b/i;

// The total of a list with none printed, where the pattern's own numbers say
// how it's built: in every size the parts add up to a count before them and the
// same number of stitches for each round worked ("CO 80 (80, 96) ... until 56
// (64, 72) rounds"). Scaled on its own, it isn't what those rounds make.
// Undefined where nothing says so; null where it's built so, but the count or
// the rounds aren't known at the new gauge, so the total isn't either.
function builtTotal(context: MatchContext, run: Run, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge): number | null | undefined {
    const values = runSizeSums(context, run);
    if (!values || new Set(values).size < 3) return undefined;
    const before = fullSizeLists(context).filter(list => list.end <= run.start);
    const own = (list: typeof before[number]) => list.values[context.resolved!.position - 1]!;
    const rounds = before.filter(list => ROWS_AFTER.test(context.patternText.slice(list.end, list.end + 20)));
    const totals = new Set<number | null>();
    for (const start of before.filter(list => isStitchCount(context.patternText, list))) {
        for (const times of rounds.filter(list => list.start > start.end)) {
            const fit = fitSteps({ values }, start, times);
            if (!fit || fit.fixed !== 0) continue;
            const from = sections.find(s => Number(s.stitch_count) === own(start));
            const worked = sections[sectionAt(ranges, times.own) ?? -1];
            const isKnown = from && worked && Number(worked.row_count) === own(times) && pattern.rows > 0 && knitter.rows > 0;
            totals.add(isKnown ? newCount(from, own(start), pattern, knitter)
                + fit.perTime * rescaleCount(pattern.rows, knitter.rows, own(times), Number(worked.row_repeat_multiple ?? 1) || 1, worked.name ?? "", "rows") : null);
        }
    }
    return totals.size === 0 ? undefined : totals.size === 1 ? [...totals][0] : null;
}

// Parts that are all the same number of stitches over their stitch pattern's
// repeat in every size ("78 (86, 98)" in a rib of 4) stay so.
function splitInRepeats(context: MatchContext, run: Run, total: number, multiple: number): Map<number, number> | null {
    const isKept = (n: PartNumber) => n.fixed || sizeValues(context, n.listStart)?.every(v => v !== null && v % multiple === n.value % multiple);
    if (!(multiple > 1) || !run.numbers.every(isKept)) return null;
    const over = run.numbers.reduce((sum, n) => sum + n.weight * (n.fixed ? n.value : n.value % multiple), 0);
    if ((total - over) % multiple !== 0) return null;
    // A part narrower than one repeat isn't worked in them, and stays as it is.
    const isHeld = (n: PartNumber) => n.fixed || n.value < multiple;
    const split = solveSplit(run.numbers.filter(n => !isHeld(n)).map(n => ({ ...n, value: Math.floor(n.value / multiple) })), (total - over) / multiple);
    return split && new Map(run.numbers.map(n => [n.offset, isHeld(n) ? n.value : split.get(n.offset)! * multiple + n.value % multiple]));
}

// The parts of a list with no total to add up to, each on its own: a part that
// hasn't changed keeps its count, one that has goes on from it, and the rest
// follow the gauge. A part that's even in every size, or odd in every size, is
// worked two stitches at a time (one at each edge), so it stays so.
function splitFreely(context: MatchContext, run: Run, linked: Linked | null, keeps: (n: PartNumber) => number | undefined, ratio: number): Map<number, number> {
    const split = new Map(run.numbers.map((n): [number, number] => {
        const kept = n.fixed ? n.value : keeps(n);
        if (kept !== undefined) return [n.offset, kept];
        const ideal = linked?.ideals.get(n.offset) ?? n.value * ratio;
        const inTwos = sizeValues(context, n.listStart)?.every(v => v !== null && (v - n.value) % 2 === 0);
        const step = inTwos ? 2 : 1;
        return [n.offset, Math.max(1, n.value + step * Math.round((ideal - n.value) / step))];
    }));
    // Two halves that make another part in every size, as two fronts make the
    // back, still do.
    const moving = run.numbers.filter(n => !n.fixed && n.weight === 1 && n.parts.length === 1);
    for (const whole of moving) {
        const wholes = sizeValues(context, whole.listStart);
        const halves = moving.filter(n => n !== whole && n.parts[0] !== whole.parts[0] && sizeValues(context, n.listStart)?.every((v, i) => v !== null && 2 * v === wholes?.[i]));
        const to = split.get(whole.offset)! / 2;
        if (halves.length === 2 && halves[0]!.parts[0] === halves[1]!.parts[0] && Number.isInteger(to) && halves.every(n => keeps(n) === undefined)) for (const n of halves) split.set(n.offset, to);
    }
    return split;
}

export function findPartLists(context: MatchContext, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge, runs?: Run[]): PartList[] {
    const lists: PartList[] = [];
    const all = runs ?? findRuns(context, sections, ranges);
    all.forEach((run, i) => { if (run.previous === undefined) run.previous = all[i - 1] ?? null; });
    for (const run of all) {
        const { numbers, sum, start, end, total } = run;
        const linked = linkedTo(context, lists, run, knitter.sts / pattern.sts);
        const given = givenTo(run);
        const keeps = (n: PartNumber) => given(n) ?? linked?.held.get(n.offset);
        // With no total of its own to agree with, a list whose unchanged parts
        // keep their counts takes the nearest total that leaves room for them.
        const free = run.section === undefined && !total;
        const own = () => {
            const plain = ownTotal(run, pattern, knitter) + shiftAt(context, start);
            const aims = free && linked?.held.size ? [0, 1, -1, 2, -2].map(off => plain + off) : [];
            return aims.find(aim => splitHolding(numbers, aim, keeps)) ?? nearestSplitTotal(numbers, plain);
        };
        const built = free ? builtTotal(context, run, sections, ranges, pattern, knitter) : undefined;
        if (built === null) continue;
        const carriedOn = free ? carriedTotal(context, run, lists, sections, ranges) : null;
        const freely = free && run.byLayout && built === undefined && carriedOn === null && !stepFixOf(context, run)
            ? splitFreely(context, run, linked, keeps, knitter.sts / pattern.sts) : null;
        // The same stitches grouped another way right after, with one total for both.
        const sharing = total && lists.find(l => l.totalAt?.offset === total.offset);
        const newTotal = sharing ? sharing.newTotal : freely ? numbers.reduce((sum, n) => sum + n.weight * freely.get(n.offset)!, 0) : stepFixOf(context, run) || (run.atShapingStart
            ? newStart(sections[run.section!]!, sum, pattern, knitter)
            : run.section !== undefined
            ? newCount(sections[run.section]!, sum, pattern, knitter)
            : carriedTotal(context, run, lists, sections, ranges) ?? countBetween(context, run, lists, sections, ranges) ?? built ?? (free && linked?.complete ? linked.total : undefined) ?? own());
        if (!newTotal || !(newTotal > 0)) continue;
        const key = [...new Set(numbers.flatMap(n => n.parts))].sort().join("+");

        // The same parts listed before: the parts grow from there by what the
        // shaping adds, scaled the way the total's growth is.
        const before = [...lists].reverse().find(l => l.key === key);
        const earlier = (n: PartNumber) => before?.numbers.find(b => b.parts.join("+") === n.parts.join("+") && b.weight === n.weight);
        const carried = before && before.total !== sum && numbers.every(n => earlier(n))
            ? (n: PartNumber) => before.newValues.get(earlier(n)!.offset)! + (n.value - earlier(n)!.value) * (newTotal - before.newTotal) / (sum - before.total)
            : (before && grown(before, run, newTotal)) ?? regrouped(lists, run, newTotal);
        const multiple = Number(sections[sectionAt(ranges, start) ?? -1]?.repeat_multiple ?? 1) || 1;
        let newValues = freely ?? (built ? splitInRepeats(context, run, newTotal, multiple) : null)
            ?? (free && linked?.complete ? solveSplit(numbers, newTotal, n => linked.ideals.get(n.offset) ?? n.value) : null)
            ?? (carried && solveSplit(numbers, newTotal, carried)) ?? solveSplit(numbers, newTotal);
        // A part a later section was given before the shaping moved the total
        // keeps that count, and the others take the change, so the list and
        // that section agree. Parts that were equal stay equal if they can,
        // or come within a stitch or two.
        if (numbers.some(n => keeps(n) !== undefined && newValues?.get(n.offset) !== keeps(n))) newValues = splitHolding(numbers, newTotal, keeps) ?? splitHolding(numbers, newTotal, given);
        if (!newValues) continue;
        // A total printed before the last list doesn't bring this one's start there.
        const isAfter = total && total.listStart >= (lists.at(-1)?.end ?? 0);
        lists.push({
            numbers, total: sum, newTotal, start: isAfter ? Math.min(start, total.listStart) : start, end: total ? Math.max(end, total.listEnd) : end,
            totalAt: total, newValues, key, run,
        });
        run.split = true;
    }
    return lists;
}

// What a number can count that isn't stitches.
const NOT_STITCHES = /^\s*(?:(?:more|additional|further|extra)\s+)?(?:times?|rows?|rounds?|rnds?|repeats?|reps?|cms?|mms?|inch(?:es)?|yards?|yds?|grams?|met(?:er|re)s?)\b/i;
const MEASURES_BEFORE = /\bmeasur(?:es?|ing)\s+(?:[a-z]+\s+){0,2}$/i;

// Later steps that name one of a list's parts with its count: "Place 41 held
// sleeve stitches", "Place 62 sts of one Sleeve", "knit 64 front stitches",
// and for the sleeves, "place next 72 sts on hold".
// Not one inside a section that works those stitches to a count of its own
// ("knit the 72 held sleeve sts" in an "Arms" section rescaled on its own).
function findMentions(context: MatchContext, lists: PartList[], taken: Set<number>, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge, exclude?: Set<number>): PlacedCount[] {
    const text = context.patternText;
    const numbers = partNumbers(context, exclude);
    const placed: PlacedCount[] = [];
    lists.forEach((list, i) => {
        const until = lists[i + 1]?.start ?? text.length;
        const single = list.numbers.filter(n => !n.fixed && n.parts.length === 1);
        for (const n of numbers) {
            if (n.offset < list.end || n.offset >= until || taken.has(n.offset)) continue;
            const same = single.filter(p => p.value === n.value);
            const parts = new Set(same.map(p => p.parts[0]));
            if (parts.size !== 1) continue;
            const part = [...parts][0]!;
            const after = text.slice(n.listEnd, n.listEnd + 50).replace(/^[)\]]/, "");
            // Not past a full stop: "bind off 70 sts. Sleeves:" is the body's.
            const named = new RegExp(String.raw`^\s*(?:held\s+)?(?:sts?|stitches)?\s*(?:of\s+(?:one|each)\s+)?(?:held\s+|remaining\s+|right\s+|left\s+)?${part}s?\s+(?:sts?\b|stitches)|^\s*(?:sts?|stitches)\s+(?:of\s+(?:one|each)\s+)?${part}`, "i").test(after);
            const held = part === "sleeve" && /^\s*(?:sts?|stitches)\s+(?:on|onto)\s+(?:hold|a?\s*(?:stitch\s+)?holder|waste)/i.test(after);
            // Or the same size list as a part's, all through.
            const list1 = context.slots.has(n.offset) ? sizeValues(context, n.listStart) : null;
            const part1 = context.slots.has(same[0]!.offset) ? sizeValues(context, same[0]!.listStart) : null;
            const sameList = !!list1 && !!part1 && new Set(list1).size >= 3 && list1.every((v, k) => v !== null && v === part1[k])
                && !NOT_STITCHES.test(after) && !isSizeOrMeasurement(text, n.offset, n.listEnd) && !MEASURES_BEFORE.test(text.slice(Math.max(0, n.listStart - 30), n.listStart));
            if (!named && !held && !sameList) continue;
            const to = list.newValues.get(same[0]!.offset)!;
            // A section given the part's count before the shaping moved the
            // total: the stitches it's worked on are as that section has them.
            const given = list.run.given.get(part);
            if (given !== undefined && given !== to) continue;
            const within = sections[sectionAt(ranges, n.offset) ?? -1];
            if (within && Number(within.stitch_count) === n.value && newCount(within, n.value, pattern, knitter) !== to) continue;
            const start = within?.shaping_phases?.length ? Number(within.shaping_phases[0]!.start_stitch_count) : undefined;
            if (within && start === n.value && (within.new_start_count ?? rescaleCount(pattern.sts, knitter.sts, start, Number(within.repeat_multiple ?? 1) || 1, within.name ?? "", "shaping-start")) !== to) continue;
            if (to !== n.value) placed.push({ offset: n.offset, from: n.value, to });
        }
    });
    return placed;
}

export interface PartCounts {
    placed: PlacedCount[];
    // Size lists dealt with, for nothing else to match a number in them. A
    // number in them that isn't placed was kept as printed on purpose.
    taken: Range[];
}

// `runs`: the lists settlePartTotals() found, so both see the same ones. Any
// that something else has taken a number of since are left alone.
export function rescalePartCounts(context: MatchContext, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge, runs?: Run[], exclude?: Set<number>): PartCounts {
    if (!(pattern.sts > 0 && knitter.sts > 0)) return { placed: [], taken: [] };
    const free = runs?.filter(run => ![...run.numbers.map(n => n.offset), ...run.total ? [run.total.offset] : []].some(offset => isClaimed(context, offset)));
    const lists = findPartLists(context, sections, ranges, pattern, knitter, free);
    const placed: PlacedCount[] = [];
    const taken: Range[] = [];
    for (const list of lists) {
        for (const n of list.numbers) {
            const to = list.newValues.get(n.offset)!;
            if (to !== n.value) placed.push({ offset: n.offset, from: n.value, to });
            taken.push({ start: n.listStart, end: n.listEnd });
        }
        if (list.totalAt) {
            if (list.newTotal !== list.total && !placed.some(p => p.offset === list.totalAt!.offset)) placed.push({ offset: list.totalAt.offset, from: list.total, to: list.newTotal });
            taken.push({ start: list.totalAt.listStart, end: list.totalAt.listEnd });
        }
    }
    const takenOffsets = new Set(placed.map(p => p.offset));
    const mentions = findMentions(context, lists, takenOffsets, sections, ranges, pattern, knitter, exclude);
    placed.push(...mentions);
    for (const m of mentions) {
        const slot = context.slots.get(m.offset);
        taken.push(slot ? { start: slot.listStart, end: slot.listEnd } : { start: m.offset, end: m.offset + String(m.from).length });
    }
    return { placed, taken };
}
