import type { YokeNote } from "../types.js";
import type { SectionRanges, ShapingOffsets, Target, WorkingSection, WorkingShapingPhase } from "../types.js";
import { LONGEST_KEPT_INTERVAL, type ShapingPhaseOut, fitShaping, ordinal, rescaleCount } from "../rules/rescale.js";
import type { Gauge } from "../types.js";
import type { MatchContext } from "../rules/matchRules.js";
import { REPEAT_REACH, findPrintedOffset, findPrintedOffsets, isPrintedInRange } from "./printedNumbers.js";
import { toeEnds } from "./sockTargets.js";

// A section given two steps of shaping can come back with the first one's total
// as its count: 178 up to 202, then on to 218, counted as 202. The last step
// then goes nowhere, and 202 is rounded on its own. Where the step before adds
// up to the last one's start, the count is the total the last one reaches, so
// long as the pattern prints it after that start: before it is where the
// shaping came from.
export function completeCutShortSections(sections: WorkingSection[], ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    return sections.map((section: WorkingSection, index: number) => {
        const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
        const [before, last] = [phases.at(-2), phases.at(-1)];
        if (!before || !last) return section;
        const count = Number(section.stitch_count);
        const change = (phase: WorkingShapingPhase) => Math.abs(Number(phase.stitches_per_event) * Number(phase.event_count));
        if (Number(last.start_stitch_count) !== count || Math.abs(count - Number(before.start_stitch_count)) !== change(before) || !change(last)) return section;
        const range = ranges.get(index);
        const at = findPrintedOffset(count, "listed", range, context);
        if (!range || at === undefined) return section;
        const later = { start: at + 1, end: range.end };
        const ends = [count + change(last), count - change(last)].filter(end => isPrintedInRange(end, "listed", later, context));
        return ends.length === 1 ? { ...section, stitch_count: ends[0]! } : section;
    });
}

// A section's count can also come back as the one its shaping starts from
// ("pick up 84 sts" for a sleeve decreased down to 54). The shaping then has
// no end to reach, and 54 is rounded on its own. Where the steps follow on from
// each other, the count is what they lead to, so long as the pattern prints
// that after the count given. The one given is still recalculated (see
// buildShapingTargets()).
export function endShapedSections(sections: WorkingSection[], ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    return sections.map((section: WorkingSection, index: number) => {
        const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
        const [first, last] = [phases[0], phases.at(-1)];
        if (!first || !last || section.heel_turns?.length || /\b(?:heel|toe|gusset)\b/i.test(section.name ?? "")) return section;
        const count = Number(section.stitch_count);
        const change = (phase: WorkingShapingPhase) => Math.abs(Number(phase.stitches_per_event) * Number(phase.event_count));
        // The start itself, or a round's worth before it.
        if (!(count > 0) || Math.abs(count - Number(first.start_stitch_count)) > Math.abs(Number(first.stitches_per_event))) return section;
        // Already where the last step lands, as a waist decreased and then
        // increased back to its start is.
        if (Math.abs(count - Number(last.start_stitch_count)) === change(last)) return section;
        const range = ranges.get(index);
        const at = findPrintedOffset(count, "listed", range, context);
        if (!range || at === undefined) return section;
        const later = { start: at + 1, end: range.end };
        const ends = [-1, 1].flatMap(way => {
            // Not a count the steps have already gone past.
            const beforeOrAtStart = way * (count - Number(first.start_stitch_count)) <= 0;
            const follows = phases.every((phase, i) => i === 0 || Number(phase.start_stitch_count) === Number(phases[i - 1]!.start_stitch_count) + way * change(phases[i - 1]!));
            const end = Number(last.start_stitch_count) + way * change(last);
            return beforeOrAtStart && follows && change(last) && end !== count && isPrintedInRange(end, "listed", later, context) ? [end] : [];
        });
        return ends.length === 1 ? { ...section, stitch_count: ends[0]!, given_count: count } : section;
    });
}

// Ties a section's shaping to the section before it when the pattern writes out
// the first round and counts it in the total: cast on 48, "you should now have
// 50", "work rounds 1-2 a total of 12 times", 72. Rounded one at a time, the
// new neck, repeats and chest could miss each other by a round. Here the
// repeats are counted from the new neck, and the count they end on moves to the
// nearest one they can reach, in this section and the ones that stay on it.
export function alignShaping(sections: WorkingSection[], stsCnt: number, knitterGaugeSts: number, ranges: SectionRanges, context: MatchContext): WorkingSection[] {
    const aligned = sections.map((s: WorkingSection) => ({ ...s }));
    if (!(stsCnt > 0 && knitterGaugeSts > 0)) return aligned;
    const rescaled = (s: WorkingSection) => s.new_stitch_count ?? rescaleCount(stsCnt, knitterGaugeSts, Number(s.stitch_count), multipleOf(s), s.name ?? "", "stitches");

    const links: ShapingLink[] = [];
    for (let i = 1; i < aligned.length; i++) {
        const link = readShapingLink(aligned, i, ranges, context);
        if (link) links.push(link);
    }
    // Worked out from the last one back, since each has to end on a count the
    // next can start from: a chest the waist decreases away from can't be odd
    // if a k1, p1 rib follows.
    for (const link of [...links].reverse()) {
        const next = links.find(other => other.index > link.index && other.starting.includes(aligned[link.index]!));
        const needs = link.ending.map(multipleOf);
        if (next) needs.push(...next.starting.map(multipleOf), gcd(Math.abs(next.change), next.endMultiple));
        link.endMultiple = needs.reduce(lcm, 1);
    }

    for (const link of links) {
        const { index, before, end, change, starting, ending } = link;
        const section = aligned[index]!;
        const prev = aligned[index - 1]!;
        const settled = prev.new_stitch_count !== undefined;
        const startMultiple = starting.map(multipleOf).reduce(lcm, 1);
        const idealBefore = rescaled(prev);
        const idealEnd = rescaled(section);
        // Another part of the pattern can settle the start on a count that
        // never reaches one the end needs. The repeats still have to add up.
        const counts = linkCounts(link, idealBefore, idealEnd, settled ? 0 : startMultiple, link.endMultiple)
            ?? (settled ? linkCounts(link, idealBefore, idealEnd, 0, 1) : null);
        if (!counts) continue;
        const { newBefore, newEnd } = counts;
        const firstPhase = section.shaping_phases?.[0];
        if (firstPhase) section.shaping_phases = [{ ...firstPhase, start_stitch_count: before }];
        section.new_start_count = newBefore;
        section.start_agrees = true;
        section.first_event_count = { from: before + change, to: newBefore + change };
        starting.forEach((s: WorkingSection) => { s.new_stitch_count = newBefore; });
        ending.forEach((s: WorkingSection) => { s.new_stitch_count = newEnd; });
    }
    return aligned;
}

const multipleOf = (section: WorkingSection): number => Number(section.repeat_multiple ?? 1) || 1;
const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
const lcm = (a: number, b: number): number => a * b / gcd(a, b);

interface ShapingLink {
    index: number;
    before: number;
    end: number;
    // Stitches each shaping round adds, or takes away if negative.
    change: number;
    // Every section on the count this one starts from, and on the one it ends on.
    starting: WorkingSection[];
    ending: WorkingSection[];
    // The new end has to be a whole number of these away from the old one.
    endMultiple: number;
}

// A section's shaping, if it's counted from the section before it.
function readShapingLink(sections: WorkingSection[], index: number, ranges: SectionRanges, context: MatchContext): ShapingLink | null {
    const section = sections[index];
    if (!section || section.shaping_phases?.length !== 1) return null;
    const [phase] = section.shaping_phases;
    if (!phase) return null;
    const before = Number(sections[index - 1]?.stitch_count);
    const end = Number(section.stitch_count);
    const change = Math.abs(Number(phase.stitches_per_event)) * Math.sign(end - before);
    if (!(before > 0 && end > 0) || !change) return null;
    if (before + change * Number(phase.event_count) !== end) return null;
    // The parser gives either count as the start. What matters is that the
    // page prints the one after the first round, in the knitter's size:
    // anywhere else it can be something like an "80 or 100cm" needle.
    const start = Number(phase.start_stitch_count);
    if (start !== before && start !== before + change) return null;
    if (!isPrintedInRange(before + change, "listed", ranges.get(index), context)) return null;

    let first = index - 1;
    while (first > 0 && Number(sections[first - 1]?.stitch_count) === before) first--;
    let last = index;
    while (last + 1 < sections.length && Number(sections[last + 1]?.stitch_count) === end) last++;
    return { index, before, end, change, starting: sections.slice(first, index), ending: sections.slice(index, last + 1), endMultiple: 1 };
}

// Far enough to find a pair of counts for any stitch patterns that share a
// repeat this long.
const LONGEST_SEARCH = 120;

// The new counts on either side of evenly repeated shaping: a whole number of
// shaping rounds apart, each fitting the stitch patterns worked on it, and
// together the closest to their ideal sizes. A `startMultiple` of 0 means the
// start can't move. Ties go to the larger start, then to the extra round.
function linkCounts({ before, end, change }: ShapingLink, idealBefore: number, idealEnd: number, startMultiple: number, endMultiple: number): { newBefore: number; newEnd: number } | null {
    const reach = startMultiple === 0 ? 0 : Math.min(LONGEST_SEARCH, lcm(startMultiple, endMultiple));
    const roundsEachWay = Math.ceil(Math.min(LONGEST_SEARCH, endMultiple) / 2) + 1;
    let best: { newBefore: number; newEnd: number } | null = null;
    let bestError = Infinity;
    for (let newBefore = idealBefore + reach; newBefore >= Math.max(1, idealBefore - reach); newBefore--) {
        if (startMultiple > 0 && (newBefore - before) % startMultiple !== 0) continue;
        const nearest = Math.round((idealEnd - newBefore) / change);
        for (let events = nearest + roundsEachWay; events >= Math.max(1, nearest - roundsEachWay); events--) {
            const newEnd = newBefore + change * events;
            if (newEnd <= 0 || (newEnd - end) % endMultiple !== 0) continue;
            const error = (newBefore - idealBefore) ** 2 + (newEnd - idealEnd) ** 2;
            if (error < bestError) [best, bestError] = [{ newBefore, newEnd }, error];
        }
    }
    return best;
}

// A section's shaping phases worked out together (see fitShaping() in
// rescale.ts): each phase starts where the one before it ends, and the last
// ends on the section's own count. Null for a phase that can't be read or
// worked out, which leaves its numbers as printed. One guard keeps a bad parse
// off the page: a phase whose event_count * stitches_per_event doesn't match
// its own start-to-end change (within one event's worth, for "then work one
// more row") is skipped. The model sometimes reports a cadence from one part
// of the text and endpoints from another (12 events of 4 sts against a 20-st
// change).
export interface FittedPhase extends ShapingPhaseOut {
    // The printed count can be one off the number of events it takes to make
    // the change: "8 more times" after one already worked is 9.
    statedCount: number;
    // How many of the events the printed count leaves out.
    unstated: number;
    printedCount: number;
    printedInterval: number;
    decreasing: boolean;
    // The count it starts from.
    newStart: number;
}

// endMultiple: what the end has to fit, when the parts after it are worked
// in a stitch pattern of their own.
// The longest rate a shape like a toe's is made of (one sock's: 4, 3, 2, 2).
const LONGEST_SHAPE_INTERVAL = 4;

export function fitSectionShaping(section: WorkingSection, stsCnt: number, knitterGaugeSts: number, rowCnt: number, knitterGaugeRow: number, endMultiple?: number): Array<FittedPhase | null> {
    const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
    const multiple = Number(section.repeat_multiple ?? 1) || 1;
    const sectionName = section.name ?? "";
    const wider = (count: number) => stsCnt > 0 && knitterGaugeSts > 0 ? count * knitterGaugeSts / stsCnt : 0;
    const longer = (count: number) => rowCnt > 0 && knitterGaugeRow > 0 ? count * knitterGaugeRow / rowCnt : 0;
    // Short rates that get closer together and finish every row or every other
    // row (a toe's 3, then 2, then 1 even rounds) are the piece's shape, so
    // they stay, like every other row does. Others, like a sleeve's every 8th
    // then every 2nd, are spread over a length.
    const intervals = phases.map((phase: WorkingShapingPhase) => Number(phase.interval_rows ?? 0));
    const isShape = phases.length > 1 && intervals.every((interval: number, i: number) => interval <= LONGEST_SHAPE_INTERVAL && (i === 0 || interval <= (intervals[i - 1] ?? 0)))
        && (intervals[intervals.length - 1] ?? Infinity) <= LONGEST_KEPT_INTERVAL;
    let previousEnd: number | undefined;
    return phases.map((phase: WorkingShapingPhase, phaseIndex: number): FittedPhase | null => {
        const continuing = previousEnd;
        previousEnd = undefined;
        // Sometimes parsed as -2. Which way the count goes is in its two ends.
        const perEvent = Math.abs(Number(phase.stitches_per_event ?? 0));
        const rawStart = Number(phase.start_stitch_count ?? 0);
        const isLast = phaseIndex === phases.length - 1;
        const rawEnd = Number(isLast ? section.stitch_count ?? 0 : phases[phaseIndex + 1]?.start_stitch_count ?? 0);
        const printedCount = Number(phase.event_count ?? 0);
        const printedInterval = Number(phase.interval_rows ?? 0);
        if (!perEvent || !(rawStart > 0 && rawEnd > 0) || rawStart === rawEnd) return null;
        const actualEvents = Math.round(Math.abs(rawStart - rawEnd) / perEvent);
        if (Math.abs(printedCount * perEvent - Math.abs(rawStart - rawEnd)) > perEvent) return null;

        const newStart = continuing ?? (phaseIndex === 0 ? section.new_start_count : undefined) ?? rescaleCount(stsCnt, knitterGaugeSts, rawStart, multiple, sectionName, "shaping-start");
        if (!(newStart > 0)) return null;
        // The shaping's own length is all the room it has: a section's other
        // rows can come before it as well as after.
        const rawRows = actualEvents * printedInterval;
        const fitted = fitShaping({
            newStart, rawStart, rawEnd, idealEnd: wider(rawEnd),
            fixedEnd: isLast ? section.new_stitch_count : undefined,
            multiple: isLast && endMultiple ? endMultiple : multiple, stitchesPerEvent: perEvent, rawInterval: printedInterval,
            idealRows: isShape ? 0 : longer(rawRows), roomRows: longer(rawRows), rowsPer10Cm: knitterGaugeRow * 10 / 10.16,
        });
        if (!fitted) return null;
        previousEnd = fitted.newEnd;
        const unstated = actualEvents - printedCount;
        return { ...fitted, statedCount: Math.max(0, fitted.eventCount - unstated), unstated, printedCount, printedInterval, decreasing: rawEnd < rawStart, newStart };
    });
}

// The shaping's stamp targets: per phase, how many times it's worked and how
// many rows apart, worked out by fitSectionShaping(). A rescaled value of 0
// is never stamped over a nonzero original: these numbers are matched
// loosely, and stamping 0 turned "k2tog" into "k0tog".
export function buildShapingTargets(section: WorkingSection, index: number, stsCnt: number, knitterGaugeSts: number, rowCnt: number, knitterGaugeRow: number): Target[] {
    const sectionName = section.name ?? "";
    const targets: Target[] = [];
    if (section.first_event_count) {
        const { from, to } = section.first_event_count;
        targets.push({ ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName, sectionIndex: index, type: "listed", precomputedRescaled: to });
    }
    const fittedPhases = fitSectionShaping(section, stsCnt, knitterGaugeSts, rowCnt, knitterGaugeRow);
    if (section.given_count && stsCnt > 0 && knitterGaugeSts > 0) {
        // As far from the fitted start as the pattern has it, so the round
        // between them still works. Rounded alone only with no start to go by.
        const newStart = fittedPhases[0]?.newStart;
        const to = newStart !== undefined
            ? newStart + section.given_count - Number(section.shaping_phases?.[0]?.start_stitch_count)
            : rescaleCount(stsCnt, knitterGaugeSts, section.given_count, multipleOf(section), sectionName, "stitches");
        targets.push({ ptrnCnt: 0, knitterCnt: 0, numStsPtrn: section.given_count, repeatMultiple: 1, sectionName, sectionIndex: index, type: "stitches", precomputedRescaled: to });
    }
    fittedPhases.forEach((fitted, phaseIndex) => {
        if (!fitted) return;
        const target = (numStsPtrn: number, precomputedRescaled: number, type: string, canBeZero = false) =>
            ({ ptrnCnt: 0, knitterCnt: 0, numStsPtrn, repeatMultiple: 1, sectionName, sectionIndex: index, type, precomputedRescaled, canBeZero });
        const wording = section.shaping_wording?.[phaseIndex];
        const found = section.shaping_offsets?.[phaseIndex] ?? {};
        // The count the shaping starts from, when it agrees with the counts
        // before it, and the one each phase hands on to the next ("... 2 times
        // = 84 sts", then "every 10th round"). The last phase's end is the
        // section's own stitch count.
        const phases = section.shaping_phases ?? [];
        if (phaseIndex === 0 && section.start_agrees) targets.push(target(Number(phases[0]?.start_stitch_count), fitted.newStart, "stitches"));
        const nextStart = Number(phases[phaseIndex + 1]?.start_stitch_count);
        if (phaseIndex < phases.length - 1 && nextStart !== Number(section.stitch_count)) targets.push(target(nextStart, fitted.newEnd, "stitches"));
        // The one round written out is all the shaping there is. "7 more
        // times", for a count of every round, is the one alignShapingEnds()
        // found after the round written out.
        targets.push(found.more !== undefined
            ? { ...target(fitted.printedCount - 1, fitted.statedCount - 1, "shaping_event_count", true), offset: found.more }
            : target(fitted.printedCount, fitted.statedCount, "shaping_event_count", true));
        if (fitted.intervalRows !== fitted.printedInterval) {
            // "every 7th", or "Work 6 rounds" between decrease rounds worked
            // every 7th, whichever alignShapingEnds() found on the page. Plain
            // rounds are stamped only where it found them, with the "these 7
            // rounds" after them: "Work 6 rounds" is too common to look for.
            // "every 1st round" and "Work 0 rounds" or "Work 1 rounds" aren't
            // stamped: a note says it (see hasSpacingNote).
            if (wording !== "plain" && fitted.intervalRows > 1) targets.push(target(fitted.printedInterval, fitted.intervalRows, "shaping_interval"));
            if (wording === "plain" && found.plain !== undefined && fitted.intervalRows > 2) {
                targets.push({ ...target(fitted.printedInterval - 1, fitted.intervalRows - 1, "shaping_plain_rows"), offset: found.plain });
                targets.push({ ...target(fitted.printedInterval, fitted.intervalRows, "shaping_repeat_rows"), offset: found.repeat });
            }
        }
    });
    return targets.filter((target) => !(target.precomputedRescaled === 0 && target.numStsPtrn !== 0 && !target.canBeZero));
}

// Gives each section the end its shaping reaches, and the sections after it
// that are worked on the same count; starts a section's shaping from the
// count the section before it settled on; and adds a note where two spacings
// are needed. Run after anything else that settles counts.
// `endMultiples`: sections whose end has to divide a given way, where it can
// (see underarmEndMultiples()).
export function alignShapingEnds(sections: WorkingSection[], pattern: Gauge, knitter: Gauge, ranges: SectionRanges, context: MatchContext, endMultiples?: Map<number, number>): { sections: WorkingSection[]; notes: YokeNote[] } {
    const notes: YokeNote[] = [];
    sections.forEach((section: WorkingSection, index: number) => {
        const phases = Array.isArray(section.shaping_phases) ? section.shaping_phases : [];
        // A toe worked down from a round has its own module (see
        // buildToeTargets); a toe-up toe, cast on first, is fitted here.
        if (!phases.length || section.heel_turns?.length || toeEnds(sections, index, pattern, knitter)) return;
        // A toe-up toe starts from its cast-on, which nothing stamps (it and
        // its halves would need a toe module of their own), so its increases
        // start from the count as printed and the times and end agree with it.
        if (section.new_start_count === undefined && /\btoe\b/i.test(section.name ?? "") && !sections.slice(0, index).some((s: WorkingSection) => Number(s.stitch_count) > 0)) {
            section.new_start_count = Number(phases[0]?.start_stitch_count);
        }
        const previous = sections[index - 1];
        if (section.new_start_count === undefined && previous?.new_stitch_count !== undefined && Number(previous.stitch_count) === Number(phases[0]?.start_stitch_count)) {
            section.new_start_count = previous.new_stitch_count;
            section.start_agrees = true;
        }
        const rawEnd = Number(section.stitch_count);
        // Parts after it worked on its end count, not ones that shape to the
        // same count from somewhere else.
        const following = (next: number) => {
            const candidate = sections[next];
            return candidate !== undefined && Number(candidate.stitch_count) === rawEnd
                && !(Array.isArray(candidate.shaping_phases) && candidate.shaping_phases.length);
        };
        // A part worked on the count the shaping ends on, already settled (a
        // cuff's rib), is where the shaping has to land, if it can.
        // The parts after it that take its end, and their stitch patterns.
        let endMultiple = Number(section.repeat_multiple ?? 1) || 1;
        if (section.new_stitch_count === undefined) {
            for (let next = index + 1; following(next); next++) {
                const nextSection = sections[next]!;
                if (nextSection.new_stitch_count === undefined) {
                    endMultiple = lcm(endMultiple, Number(nextSection.repeat_multiple ?? 1) || 1);
                    continue;
                }
                section.new_stitch_count = nextSection.new_stitch_count;
                const settled = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows);
                if (!settled[settled.length - 1]) delete section.new_stitch_count;
                break;
            }
        }
        // Fitted whether or not the end was settled before: the notes and
        // where the spacing is printed are needed either way.
        const free = section.new_stitch_count === undefined;
        const wanted = endMultiples?.get(index);
        let fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows, free ? (wanted ? lcm(endMultiple, wanted) : endMultiple) : undefined);
        // A start nothing else sets can move a stitch or two for it: from 202,
        // 4 at a time, an odd start never ends even. Not where an earlier
        // section has that count, which is stamped on its own; only as
        // far as the stitch pattern allows; and a note says to make the
        // stitches, since the knitter comes to it with the count before.
        const rawStart = Number(phases[0]?.start_stitch_count);
        const endsBefore = sections.slice(0, index).some((s: WorkingSection) => Number(s.stitch_count) === rawStart
            || (Array.isArray(s.shaping_phases) && s.shaping_phases.some(p => Number(p.start_stitch_count) === rawStart)));
        // The note goes where the section starts, so not without one.
        const noteAt = ranges.get(index)?.start;
        if (free && wanted && !fitted[fitted.length - 1] && section.new_start_count === undefined && rawStart > 0 && !endsBefore && noteAt !== undefined && noteAt >= 0) {
            const multiple = Number(section.repeat_multiple ?? 1) || 1;
            const start = rescaleCount(pattern.sts, knitter.sts, rawStart, multiple, section.name ?? "", "shaping-start");
            for (const by of [1, -1, 2, -2].filter(by => by % multiple === 0)) {
                section.new_start_count = start + by;
                fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows, lcm(endMultiple, wanted));
                if (fitted[fitted.length - 1]) {
                    notes.push({ offset: noteAt, needed: true, noRetry: true, text: startNote(start, by) });
                    break;
                }
                delete section.new_start_count;
            }
        }
        if (free && wanted && !fitted[fitted.length - 1]) fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows, endMultiple);
        const last = fitted[fitted.length - 1];
        if (last && section.new_stitch_count === undefined) {
            section.new_stitch_count = last.newEnd;
            for (let next = index + 1; following(next) && sections[next]!.new_stitch_count === undefined; next++) {
                sections[next]!.new_stitch_count = last.newEnd;
            }
        }
        const range = ranges.get(index);
        // Each phase is looked for after the one before it, so two phases with
        // the same spacing aren't both found at the first.
        let from = range?.start ?? 0;
        const found = fitted.map(phase => {
            if (!phase) return null;
            const every = findPrintedOffset(phase.printedInterval, "shaping_interval", range, context, from);
            // Plain rounds followed by "these 7 rounds" are the ones between
            // decreases, not a "Knit 6 rounds" before the shaping starts.
            const plains = every === undefined ? findPrintedOffsets(phase.printedInterval - 1, "shaping_plain_rows", range, context, from) : [];
            const repeatAfter = (at: number) => {
                const repeat = findPrintedOffset(phase.printedInterval, "shaping_repeat_rows", range, context, at + 1);
                return repeat !== undefined && repeat - at <= REPEAT_REACH ? repeat : undefined;
            };
            // The one nearest its "these 7 rounds". With none, which "Work 6
            // rounds" is meant can't be told (even rounds before a crown, say),
            // so none is stamped and a note gives the spacing.
            const withRepeat = plains.filter(at => repeatAfter(at) !== undefined);
            const plain = withRepeat.length ? withRepeat.reduce((best, at) => repeatAfter(at)! - at < repeatAfter(best)! - best ? at : best) : undefined;
            const repeat = plain !== undefined ? repeatAfter(plain) : undefined;
            let times = findPrintedOffset(phase.printedCount, "shaping_event_count", range, context, from);
            // A count of every round, when the page says "7 more times" or "a
            // further 7 times" after the one round written out: the 7 is
            // stamped instead.
            const more = times === undefined && phase.unstated === 0
                ? findPrintedOffsets(phase.printedCount - 1, "shaping_event_count", range, context, from)
                    .find(at => /^[\s)\]]*(?:more|additional|further|extra)\s/i.test(context.patternText.slice(context.slots.get(at)?.listEnd ?? at + String(phase.printedCount - 1).length))
                        || /\b(?:more|additional|further|extra)\s*$/i.test(context.patternText.slice(Math.max(0, (context.slots.get(at)?.listStart ?? at) - 20), context.slots.get(at)?.listStart ?? at)))
                : undefined;
            times ??= more;
            const at = every ?? plain;
            if (at !== undefined) from = at + 1;
            const wording: "every" | "plain" | null = every !== undefined ? "every" : plains.length ? "plain" : null;
            return { every, plain, repeat, times, more, wording };
        });
        section.shaping_wording = found.map(f => f?.wording ?? null);
        section.shaping_offsets = found.map((f): ShapingOffsets => ({ plain: f?.plain, repeat: f?.repeat, more: f?.more }));
        fitted.forEach((phase, phaseIndex) => {
            const f = found[phaseIndex];
            if (!phase || !f || !hasSpacingNote(phase, f.wording, f.plain !== undefined)) return;
            // With neither wording found, the note goes by the count.
            const at = f.every ?? f.plain ?? f.times;
            if (at === undefined) return;
            const printed = f.every !== undefined ? phase.printedInterval : f.plain !== undefined ? phase.printedInterval - 1 : f.more !== undefined ? phase.printedCount - 1 : phase.printedCount;
            const after = context.patternText.slice(context.slots.get(at)?.listEnd ?? at + String(printed).length).slice(0, 20);
            const inRounds = (f.every ?? f.plain) !== undefined
                ? /^(?:st|nd|rd|th)?[\s)\]]*(?:more\s+|plain\s+|even\s+)?(?:rounds?|rnds?)\b/i.test(after)
                : /\b(?:rounds?|rnds?)\b/i.test(context.patternText.slice(range!.start, range!.end));
            const text = spacingNote(phase, inRounds ? "round" : "row", f.wording === "plain");
            // Keeping a yoke's rows doesn't make room for it (see stampPattern).
            if (text) notes.push({ offset: at, needed: true, noRetry: true, text });
        });
    });
    return { sections, notes };
}

// The note for a shaped section started a stitch or two off its count.
export function startNote(start: number, by: number): string {
    const n = Math.abs(by);
    return `${by > 0 ? "Increase" : "Decrease"} ${n} st${n === 1 ? "" : "s"} before you begin this section, from ${start} to ${start + by} sts.`;
}

// Whether a phase's spacing needs a note: two spacings, or one that can't be
// stamped ("every 1st round", "Work 0 rounds", "Work 1 rounds", plain rounds
// that couldn't be told apart from others, or a spacing not found at all).
function hasSpacingNote(phase: FittedPhase, wording: string | null, plainFound: boolean): boolean {
    if (phase.mix) return true;
    if (phase.intervalRows === phase.printedInterval) return false;
    // With the spacing found in neither form, the note is the only place for it.
    return phase.intervalRows === 1 || wording === null || (wording === "plain" && (!plainFound || phase.intervalRows === 2));
}

// "Decrease every 7th row 8 times and every 6th row 3 times, mixed evenly",
// or "Between decreases, work 6 rounds 8 times and 5 rounds 3 times" where the
// page gives the plain rounds; "Decrease every round 8 times" for a single
// spacing that can't be stamped. Counted like the stamped count: a decrease the
// page has already worked isn't in it, so it comes off the spacing used most.
export function spacingNote(phase: Pick<FittedPhase, "mix" | "intervalRows" | "eventCount" | "statedCount" | "decreasing">, unit: string, asPlain: boolean): string {
    const { longer, shorter } = phase.mix ?? { longer: { interval: phase.intervalRows, times: phase.eventCount }, shorter: { interval: phase.intervalRows, times: 0 } };
    const spacings = longer.times >= shorter.times ? [{ ...longer }, { ...shorter }] : [{ ...shorter }, { ...longer }];
    let left = phase.eventCount - phase.statedCount;
    for (const spacing of spacings) {
        const off = Math.min(left, spacing.times);
        spacing.times -= off;
        left -= off;
    }
    const shown = spacings.filter(spacing => spacing.times > 0).sort((a, b) => b.interval - a.interval);
    // Every one already worked on the page: nothing to say.
    if (!shown.length) return "";
    const verb = phase.decreasing ? "decrease" : "increase";
    const first = phase.eventCount > phase.statedCount ? `After the first ${verb}, ` : "";
    const times = (count: number) => `${count} time${count === 1 ? "" : "s"}`;
    const mixed = shown.length > 1 ? ", mixed evenly" : "";
    // "work 0 rounds" can't be followed, so every row or round is written out.
    const plain = asPlain && shown.every(spacing => spacing.interval > 1);
    const text = plain
        ? `${first}${first ? "w" : `Between ${verb}s, w`}ork ${shown.map(s => `${plural(s.interval - 1, unit)} ${times(s.times)}`).join(" and ")}${mixed}`
        : `${first}${verb} ${shown.map(s => `every ${s.interval === 1 ? "" : ordinal(s.interval) + " "}${unit} ${times(s.times)}`).join(" and ")}${mixed}`;
    return text[0]!.toUpperCase() + text.slice(1);
}

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;
