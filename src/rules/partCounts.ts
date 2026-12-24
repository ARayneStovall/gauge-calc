import { isClaimed, isKnittersSlot, type MatchContext } from "./matchRules.js";
import type { Gauge, PlacedCount } from "../patterns/placements.js";
import type { Range, SectionCounts as Section } from "../types.js";
import { rescaleCount } from "./rescale.js";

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
interface PartNumber {
    offset: number;
    value: number;
    parts: string[];
    // How many times it counts toward the total: "Fronts: 50 sts each" is two
    // fronts, "98 sts each Back and Front" is one back and one front.
    weight: number;
    // Raglan lines and seam stitches belong to the stitch pattern, not the size.
    fixed: boolean;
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
// Furthest from the closest whole number each part may move to make the total.
const MOST_OFF = 2;
const MOST_TRIES = 20000;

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

// The parts' new values, the closest to `ideal` that add up to `total`. Equal
// parts stay equal: the two fronts, the halves of the back, and a front and a
// back of the same size ("K20 (Back), K4 (Sleeve), K40 (Front), K4, K20").
// keepEqual false: only when a part is held to a count given elsewhere, and
// the equal parts can't stay exactly equal around it.
function split(numbers: PartNumber[], ideal: (n: PartNumber) => number, total: number, keepEqual = true): Map<number, number> | null {
    const groups = new Map<string, { numbers: PartNumber[]; weight: number; ideal: number; old: number }>();
    for (const n of numbers) {
        const key = `${n.parts.join("+")}:${n.value}:${n.fixed}`;
        const group = groups.get(key) ?? { numbers: [], weight: 0, ideal: n.fixed ? n.value : ideal(n), old: n.value };
        group.numbers.push(n);
        group.weight += n.weight;
        groups.set(key, group);
    }
    const all = [...groups.values()];
    const moving = all.filter(g => !g.numbers[0]!.fixed);
    // Each part's stitches in all, from its numbers' values; a number for two
    // parts ("98 sts each Back and Front") counts half to each.
    const partTotals = (valueOf: (g: typeof all[number]) => number) => {
        const totals = new Map<string, number>();
        for (const g of all) {
            for (const part of g.numbers[0]!.parts) totals.set(part, (totals.get(part) ?? 0) + valueOf(g) * g.weight / g.numbers[0]!.parts.length);
        }
        return totals;
    };
    const oldTotals = partTotals(g => g.old);
    // Only parts that both move: 12 raglan stitches don't hold the shoulders at 12.
    const movingParts = new Set(moving.flatMap(g => g.numbers[0]!.parts));
    const equalParts = [...oldTotals].filter(([part]) => movingParts.has(part))
        .flatMap(([a, total], i, list) => list.slice(i + 1).filter(([, other]) => other === total).map(([b]) => [a, b] as const));
    const left = total - all.filter(g => g.numbers[0]!.fixed).reduce((sum, g) => sum + g.weight * g.old, 0);
    if (moving.length === 0 || moving.length > 8) return null;
    // The least and most the parts from each one on can still add.
    const lowest = (g: typeof moving[number]) => g.weight * Math.max(1, Math.round(g.ideal) - MOST_OFF);
    const highest = (g: typeof moving[number]) => g.weight * Math.max(1, Math.round(g.ideal) + MOST_OFF);
    const least = moving.map((_, i) => moving.slice(i).reduce((sum, g) => sum + lowest(g), 0)).concat(0);
    const most = moving.map((_, i) => moving.slice(i).reduce((sum, g) => sum + highest(g), 0)).concat(0);
    let best: { values: number[]; cost: number } | null = null;
    const values: number[] = [];
    // A list that can't be split stops here, not after every combination.
    let tries = 0;
    const search = (i: number, sum: number, cost: number) => {
        if (best && cost >= best.cost) return;
        if (sum + least[i]! > left || sum + most[i]! < left || ++tries > MOST_TRIES) return;
        if (i === moving.length) {
            if (sum !== left) return;
            const totals = partTotals(g => g.numbers[0]!.fixed ? g.old : values[moving.indexOf(g)]!);
            if (!keepEqual || equalParts.every(([a, b]) => totals.get(a) === totals.get(b))) best = { values: [...values], cost };
            return;
        }
        const g = moving[i]!;
        for (let d = -MOST_OFF; d <= MOST_OFF; d++) {
            const value = Math.round(g.ideal) + d;
            if (value < 1) continue;
            values[i] = value;
            search(i + 1, sum + g.weight * value, cost + g.weight * Math.abs(value - g.ideal));
        }
    };
    search(0, 0, 0);
    if (!best) return null;
    const result = new Map<number, number>();
    all.forEach(g => g.numbers.forEach(n => result.set(n.offset, n.fixed ? n.value : (best as { values: number[] }).values[moving.indexOf(g)]!)));
    return result;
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
        const total = numbers.find(n => isCount(n) && (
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
        if (!total && section === undefined) {
            const everySize = (n: PartNumber) => !!context.resolved && context.slots.get(n.offset)?.length === context.resolved.totalSizes;
            // A part none of in this size ("0 (0, 2, 2, 4) sts (each
            // shoulder)") stays none: a part can't go below 1 once it moves.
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
        runs.push({ numbers: parts, sum, start, end, total: total && { offset: total.offset, listStart: total.listStart, listEnd: total.listEnd }, section, atShapingStart: !counts(own) && startsShaping, given: new Map() });
    }
    return runs;
}

const fixedSum = (run: PartNumber[]) => run.filter(n => n.fixed).reduce((s, n) => s + n.weight * n.value, 0);
const scaledTo = (run: PartNumber[], sum: number, total: number) => (n: PartNumber) => n.value * (total - fixedSum(run)) / (sum - fixedSum(run));

// The parts a later section was given (see settlePartTotals()) held at
// those counts, and the others split to make the rest of the total. Parts
// that were equal stay equal if they can, or come within a stitch or two.
function splitKeepingGiven(run: Run, total: number): Map<number, number> | null {
    const keeps = (n: PartNumber) => !n.fixed && n.parts.length === 1 ? run.given.get(n.parts[0]!) : undefined;
    const pinned = run.numbers.map(n => keeps(n) === undefined ? n : { ...n, value: keeps(n)!, fixed: true });
    const ideal = scaledTo(run.numbers, run.sum, total);
    const pinnedIdeal = (n: PartNumber) => ideal(run.numbers.find(o => o.offset === n.offset)!);
    return split(pinned, pinnedIdeal, total) ?? split(pinned, pinnedIdeal, total, false);
}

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

const hasGiven = (run: Run) => run.numbers.some(n => !n.fixed && n.parts.length === 1 && run.given.has(n.parts[0]!));

// Whether a list's parts can add up to this total (see repeatSteps.ts): as
// findPartLists() splits them, with any part a later section was given held.
export function canSplitTo(run: Run, total: number): boolean {
    return hasGiven(run) ? splitKeepingGiven(run, total) !== null : split(run.numbers, scaledTo(run.numbers, run.sum, total), total) !== null;
}

// Parts that come in pairs can only add up to an even total, so the total
// nearest the gauge's that they can make, keeping to the stitch pattern's
// multiple.
function nearestReachable(run: Run, target: number, multiple: number): number | null {
    const leftover = run.sum % multiple;
    for (let d = 0; d <= 2 * multiple + 2; d++) {
        for (const total of d === 0 ? [target] : [target - d, target + d]) {
            if (total > 0 && (total - leftover) % multiple === 0 && split(run.numbers, scaledTo(run.numbers, run.sum, total), total)) return total;
        }
    }
    return null;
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
        const plain = newCount(section, run.sum, pattern, knitter);
        const reachable = fixed || (plain > 0 ? nearestReachable(run, plain, multiple) : null);
        if (reachable === null || reachable === plain) continue;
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

// Sizes a difference has to hold in, so it isn't chance (as in loneTotals.ts).
const FEWEST_SIZES = 4;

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
    const differences = values.flatMap((v, i) => v === null || earlier[i] === null ? [] : [v - earlier[i]!]);
    if (differences.length < FEWEST_SIZES || new Set(differences).size !== 1) return null;
    const to = before.newTotal + differences[0]!;
    // The parts as they're held now (see Run.given) have to make it.
    return to > 0 && canSplitTo(run, to) ? to : null;
}

// A list's total at the new gauge, with nothing else to go by. One with no
// printed total: its parts the same in every size stay, and only the rest
// grow with the gauge ("5 sts (each front), 2 sts (each shoulder seam), 52
// sts (back)" is 14 + 57 at 22 sts, not 73 all told, which would make the
// back 59). A printed total is rescaled whole, as it always has been.
function ownTotal(run: Run, pattern: Gauge, knitter: Gauge): number {
    const fixed = run.total ? 0 : fixedSum(run.numbers);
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

export function findPartLists(context: MatchContext, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge, runs?: Run[]): PartList[] {
    const lists: PartList[] = [];
    const all = runs ?? findRuns(context, sections, ranges);
    all.forEach((run, i) => { if (run.previous === undefined) run.previous = all[i - 1] ?? null; });
    for (const run of all) {
        const { numbers, sum, start, end, total } = run;
        const newTotal = stepFixOf(context, run) || (run.atShapingStart
            ? newStart(sections[run.section!]!, sum, pattern, knitter)
            : run.section !== undefined
            ? newCount(sections[run.section]!, sum, pattern, knitter)
            : carriedTotal(context, run, lists, sections, ranges) ?? nearestReachable(run, ownTotal(run, pattern, knitter) + shiftAt(context, start), 1));
        if (!newTotal || !(newTotal > 0)) continue;
        const key = [...new Set(numbers.flatMap(n => n.parts))].sort().join("+");

        // The same parts listed before: the parts grow from there by what the
        // shaping adds, scaled the way the total's growth is.
        const before = [...lists].reverse().find(l => l.key === key);
        const earlier = (n: PartNumber) => before?.numbers.find(b => b.parts.join("+") === n.parts.join("+") && b.weight === n.weight);
        const carried = before && before.total !== sum && numbers.every(n => earlier(n))
            ? (n: PartNumber) => before.newValues.get(earlier(n)!.offset)! + (n.value - earlier(n)!.value) * (newTotal - before.newTotal) / (sum - before.total)
            : regrouped(lists, run, newTotal);
        const scaled = scaledTo(numbers, sum, newTotal);
        let newValues = split(numbers, carried ?? scaled, newTotal) ?? (carried ? split(numbers, scaled, newTotal) : null);
        // A part a later section was given before the shaping moved the total
        // keeps that count, and the others take the change, so the list and
        // that section agree. Parts that were equal stay equal if they can,
        // or come within a stitch or two.
        const keeps = (n: PartNumber) => !n.fixed && n.parts.length === 1 ? run.given.get(n.parts[0]!) : undefined;
        if (numbers.some(n => keeps(n) !== undefined && newValues?.get(n.offset) !== keeps(n))) newValues = splitKeepingGiven(run, newTotal);
        if (!newValues) continue;
        lists.push({
            numbers, total: sum, newTotal, start: total ? Math.min(start, total.listStart) : start, end: total ? Math.max(end, total.listEnd) : end,
            totalAt: total, newValues, key, run,
        });
        run.split = true;
    }
    return lists;
}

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
            if (!named && !held) continue;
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
            if (list.newTotal !== list.total) placed.push({ offset: list.totalAt.offset, from: list.total, to: list.newTotal });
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
