import type { PlacedCount, YokeNote } from "../types.js";
import type { ParseInput, PlacedTarget, Range, SectionRanges, WorkingSection } from "../types.js";
import type { MatchContext } from "../rules/matchRules.js";
import type { TextItemInfo } from "./pdfText.js";
import { findWordItems } from "./pdfText.js";
import { numberAt } from "../rules/numberWords.js";
import type { Run } from "../rules/partCounts.js";
import { rescalePartCounts, settlePartTotals } from "../rules/partCounts.js";
import { alignUnderarms, underarmEndMultiples } from "../rules/underarm.js";
import { rescaleCount } from "../rules/rescale.js";
import { claim, claimRanges, isClaimed } from "../rules/matchRules.js";
import { checkRowMultiple, findEarlierCounts, findTotalledRepeats, findTotalMentions, type TotalledRepeat } from "../rules/rowRepeats.js";
import { findSplits } from "../rules/countRuns.js";
import type { SettledRounds } from "./evenRounds.js";
import { splitMultiple, type SizeList, type SplitLink } from "../rules/links.js";
import { wholeRepeats } from "../rules/writtenRows.js";
import { alignShaping, alignShapingEnds, fitSectionShaping } from "./shaping.js";
import { alignSock } from "./sockTargets.js";
import { alignLoneTotals } from "./loneTotals.js";

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
const lcm = (a: number, b: number) => a * b / gcd(a, b);

export interface AlignedSections {
    sectionList: WorkingSection[];
    placedTargets: PlacedTarget[];
    notes: YokeNote[];
    settled: Range[];
    leftAsPrinted: number[];
    partRuns: Run[];
    // Counts worked one after another that make a total (see countRuns.ts).
    splits: SplitLink[];
    // Every one found, settled here or by another stage, to check the page by.
    foundSplits: SplitLink[];
    // Repeats whose count can follow their total (see rowRepeats.ts).
    repeats: TotalledRepeat[];
}

// Every adjustment that makes one section's numbers agree with another's. Later
// ones build on the counts earlier ones settle.
//
// Numbers a stage settles are claimed (claim() in matchRules.ts), so later
// stages and the general rules leave them alone. Claims start empty, and are
// made in this order:
// 1. Spelled-out repeats that can't be changed: the total and its later
//    mentions.
// 2. Lone totals: the whole size lists of the starts and repeats a total is
//    rescaled with, and a total left as printed (see loneTotals.ts).
// 3. The underarms: what only they settle.
// 4. The part lists: their lists and mentions, and the held sleeve counts they
//    share with the underarms.
// A claim only holds back what runs after it: the row-repeat check runs
// between 1 and 2, and part totals, sock, shaping (with underarmEndMultiples)
// and ribbed edges between 2 and 3, so only 1 and 2 hold them back. Stamping
// comes last, and every claim holds it back. notParts is separate: it keeps
// numbers out of the part lists that are placed but not claimed, like a
// spelled repeat that can change, or a lone total's start and repeats.
export function alignSections(patternResults: ParseInput, knitterGaugeSts: number, knitterGaugeRow: number, ranges: SectionRanges, context: MatchContext, textItems: TextItemInfo[][], workedTotals: SettledRounds["totals"] = []): AlignedSections {
    const pattern = { sts: Number(patternResults.stitches_per_4in || 0), rows: Number(patternResults.rows_per_4in || 0) };
    const knitter = { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) };
    context.taken = new Set();
    const sectionAt = (offset: number) => [...ranges].find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const found = findTotalledRepeats(context);
    const isOnOneLine = (offset: number, length: number) => textItems.some(items => findWordItems(items, offset, length));
    const withMentions = found.map((repeat, i) => {
        // Later mentions of the total, up to the next repeat.
        const end = Math.min(ranges.get(sectionAt(repeat.times.offset) ?? -1)?.end ?? 0, found[i + 1]?.times.offset ?? Infinity);
        return { ...repeat, mentions: findTotalMentions(repeat.total, end, context) };
    });
    const repeats = withMentions.filter((repeat, i) => {
        const { times, total, extraS, repeatsFrom, plain, mentions } = repeat;
        const index = sectionAt(times.offset) ?? -1;
        // The rows it repeats have to be in the same section.
        const section = (repeatsFrom ?? -1) >= (ranges.get(index)?.start ?? Infinity) ? patternResults.sections.sections[index] : undefined;
        const printed = numberAt(context.patternText, times.offset);
        // A number can be in two pieces of text, but has to be all on one line.
        const onPage = printed !== undefined && isOnOneLine(times.offset, printed.length)
            && [total.offset, ...mentions].every(at => isOnOneLine(at, String(total.value).length))
            && (extraS === undefined || isOnOneLine(extraS, 1));
        if (plain && onPage && section && !section.shaping_phases?.length && !section.heel_turns?.length && !/\bheel\b/i.test(section.name ?? "")) return true;
        // Nothing else may change the total either.
        const start = ranges.get(index)?.start ?? -1;
        const earlier = start >= 0 ? findEarlierCounts(repeat, start, context, withMentions[i - 1]) : [];
        claim(context, [total.offset, ...mentions, ...earlier]);
        return false;
    });
    const whole = wholeRepeats(context);
    const sections = patternResults.sections.sections.map((s: WorkingSection, i: number) => ({ ...s, row_repeat_multiple: checkRowMultiple(Number(s.row_count), Number(s.row_repeat_multiple ?? 1) || 1, ranges.get(i), context) }))
        // A cast-on its first round shares out in repeats, and the rounds the
        // parts grow over, keep each part's repeats whole.
        .map((s: WorkingSection, i: number): WorkingSection => {
            const range = ranges.get(i), mine = (context.resolved?.position ?? 1) - 1;
            const isIn = (list: SizeList, count: unknown) => range && list.own >= range.start && list.own < range.end && list.values[mine] === Number(count);
            const castOn = whole.find(w => isIn(w.castOn, s.stitch_count)), yoke = whole.find(w => w.rounds && isIn(w.rounds, s.row_count));
            return {
                ...s,
                ...(castOn && { repeat_multiple: lcm(Number(s.repeat_multiple ?? 1) || 1, castOn.stitches) }),
                ...(yoke && { row_repeat_multiple: lcm(Number(s.row_repeat_multiple ?? 1) || 1, yoke.every) }),
            };
        })
        // A section that ends on a total worked out from its rounds has that
        // count already: the body's is worked out from the yoke's. A count the
        // section reaches twice is the one it ends on, the last.
        .map((s: WorkingSection, i: number) => {
            const range = ranges.get(i);
            const worked = workedTotals.findLast(t => t.was === Number(s.stitch_count) && range && t.offset >= range.start && t.offset < range.end);
            return worked && !s.shaping_phases?.length && s.new_stitch_count === undefined ? { ...s, new_stitch_count: worked.now } : s;
        });
    // Lists of parts and their mentions, without the numbers a repeat takes.
    const notParts = new Set([
        ...repeats.flatMap(({ times, total, mentions }) => [times.offset, total.offset, ...mentions]),
    ]);
    const lone = alignLoneTotals(context, sections, ranges, pattern, knitter, notParts);
    const partRuns = settlePartTotals(context, sections, ranges, pattern, knitter, notParts, new Set(lone.leftAsPrinted));
    // Splits nothing above has settled a part of. A section on a split's total
    // takes a count the parts can make.
    const inPartLists = new Set(partRuns.flatMap(run => run.numbers.map(n => n.offset)));
    const isSettled = ({ offset }: { offset: number }) => isClaimed(context, offset) || notParts.has(offset) || inPartLists.has(offset);
    const foundSplits = findSplits(context);
    const splits = foundSplits.filter(({ parts }) => !parts.some(isSettled))
        .map(split => ({ ...split, mentions: split.mentions.filter(mention => !isSettled(mention)) }));
    // Only a section the split is printed in: the same count elsewhere is its own.
    const onSplitTotals = (s: WorkingSection, i: number): WorkingSection => {
        const range = ranges.get(i);
        const isHere = ({ total, parts }: SplitLink) => Boolean(range) && [total, ...parts].some(({ offset }) => offset >= range!.start && offset < range!.end);
        const multiple = splits.filter(split => split.total.value === Number(s.stitch_count) && isHere(split)).map(splitMultiple).reduce(lcm, Number(s.repeat_multiple ?? 1) || 1);
        return multiple === (Number(s.repeat_multiple ?? 1) || 1) ? s : { ...s, repeat_multiple: multiple };
    };
    const sock = alignSock(sections, ranges, context).map(onSplitTotals);
    // A round the underarms split in equal parts ends on a count that splits so.
    const shaped = alignShapingEnds(alignShaping(sock, pattern.sts, knitter.sts, ranges, context), pattern, knitter, ranges, context, underarmEndMultiples(context, sock, ranges, notParts));
    const sectionList = shaped.sections;
    // The counts each section's shaping reaches part way through, which a part
    // list printed there splits.
    for (const section of sectionList) {
        const phases = section.shaping_phases ?? [];
        if (phases.length < 2) continue;
        const fitted = fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows);
        section.counts_between = phases.slice(1).flatMap((phase, i) => fitted[i] ? [{
            was: Number(phase.start_stitch_count), now: fitted[i]!.newEnd, from: Number(phases[i]!.start_stitch_count),
            added: fitted[i]!.newEnd - fitted[i]!.newStart, joined: fitted.slice(0, i).every(phase => phase),
        }] : []);
    }
    // How a total is split between its parts, and the parts' later mentions.
    // The underarms where the sleeves are split off, and the sleeves' held
    // count, which the part lists then split around.
    const sleeveStart = (index: number) => {
        const section = sectionList[index];
        const phase = section?.shaping_phases?.[0];
        if (!phase || !fitSectionShaping(section, pattern.sts, knitter.sts, pattern.rows, knitter.rows)[0]) return undefined;
        return section.new_start_count ?? rescaleCount(pattern.sts, knitter.sts, Number(phase.start_stitch_count), Number(section.repeat_multiple ?? 1) || 1, section.name ?? "", "shaping-start");
    };
    const underarms = alignUnderarms(context, sectionList, ranges, pattern, knitter, partRuns, sleeveStart, notParts);
    // What only the underarms settle isn't the part lists' to stamp again.
    claimRanges(context, underarms.taken);
    const parts = rescalePartCounts(context, sectionList, ranges, pattern, knitter, partRuns, notParts);
    claimRanges(context, [...parts.taken, ...underarms.shared]);
    const partOffsets = new Set(parts.placed.map(({ offset }) => offset));
    const placedTargets: PlacedTarget[] = [...lone.placed, ...parts.placed, ...underarms.placed.filter(({ offset }) => !partOffsets.has(offset))].map(({ offset, from, to, canBeZero }: PlacedCount) => {
        const index = [...ranges].find(([, range]) => offset >= range.start && offset < range.end)?.[0];
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName: (index !== undefined && sectionList[index]?.name) || "yoke", sectionIndex: index ?? -1, type: "placed", precomputedRescaled: to, offset, canBeZero: canBeZero ?? false };
    });
    return { sectionList, placedTargets, notes: shaped.notes, settled: [...parts.taken, ...underarms.taken, ...underarms.shared], leftAsPrinted: lone.leftAsPrinted, partRuns, splits, foundSplits, repeats };
}
