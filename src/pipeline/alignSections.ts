import type { PlacedCount, Printed, YokeNote, YokeResult } from "../patterns/placements.js";
import type { ParseInput, PlacedTarget, Range, SectionRanges, WorkingSection } from "../types.js";
import type { TextItemInfo } from "./pdfText.js";
import { findWordItems } from "./pdfText.js";
import { numberAt } from "../rules/numberWords.js";
import type { MatchContext } from "../rules/matchRules.js";
import type { Run } from "../rules/partCounts.js";
import { findYoke } from "../patterns/yoke.js";
import { cuffPanelOffsets, findCuffPanel, keepPanelRoundsEven } from "../rules/techniques/cuffPanel.js";
import { readCastOnSplit } from "../rules/castOnSplit.js";
import { rescalePartCounts, settlePartTotals } from "../rules/partCounts.js";
import { alignUnderarms, underarmEndMultiples } from "../rules/underarm.js";
import { rescaleCount } from "../rules/rescale.js";
import { claim, claimRanges, claimSizeLists, isClaimed } from "../rules/matchRules.js";
import { checkRowMultiple, findSpelledRepeats, findTotalMentions } from "../rules/rowRepeats.js";
import { findSplits } from "../rules/countRuns.js";
import { splitMultiple, type SplitLink } from "../rules/links.js";
import { alignRibbedEdges } from "./ribbedEdges.js";
import { alignShaping, alignShapingEnds, fitSectionShaping } from "./shaping.js";
import { alignSock } from "./sockTargets.js";
import { alignLoneTotals } from "./loneTotals.js";
import { classifyConstruction } from "../readers/construction.js";
import { readTopDownYoke } from "../readers/yoke.js";
import { readBottomUpBody } from "../readers/body.js";
import { readFlatPieces } from "../readers/flat.js";
import { readSock, readToeUpSock } from "../readers/sock.js";

// For scripts that measure what the general rules do without the readers
// (npm run score -- --no-readers). The server never sets it.
export const readerSwitch = { off: false };

const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
const lcm = (a: number, b: number) => a * b / gcd(a, b);

export interface AlignedSections {
    sectionList: WorkingSection[];
    placedTargets: PlacedTarget[];
    extraLetters: number[];
    notes: YokeNote[];
    settled: Range[];
    leftAsPrinted: number[];
    partRuns: Run[];
    // Numbers a cast-on split sets (see castOnSplit.ts), changed or not.
    splitOffsets: number[];
    // Counts worked one after another that make a total (see countRuns.ts).
    splits: SplitLink[];
}

// Every adjustment that makes one section's numbers agree with another's. Later
// ones build on the counts earlier ones settle.
//
// Numbers a stage settles are claimed (claim() in matchRules.ts), so later
// stages and the general rules leave them alone. Claims start empty, and are
// made in this order:
// 1. The yoke or toe-up sock: the whole size list of each number it places
//    from a size list, and every number in what it settles. A number it
//    places outside a size list isn't claimed: its new value wins when
//    stamping anyway. Then a back cast on as shoulder, neck, shoulder: the
//    numbers it places.
// 2. Spelled-out repeats that can't be changed: the total and its later
//    mentions.
// 3. Lone totals: the whole size lists of the starts and repeats a total is
//    rescaled with, and a total left as printed (see loneTotals.ts).
// 4. The cuff panel's numbers.
// 5. The underarms: what only they settle.
// 6. The part lists: their lists and mentions, and the held sleeve counts they
//    share with the underarms.
// A claim only holds back what runs after it: the row-repeat check runs
// between 2 and 3, and part totals, sock, shaping (with underarmEndMultiples)
// and ribbed edges between 3 and 4, so only 1 to 3 hold them back. Stamping
// comes last, and every claim holds it back. notParts is separate: it keeps
// numbers out of the part lists that are placed but not claimed, like a
// spelled repeat that can change, or a lone total's start and repeats.
export function alignSections(patternResults: ParseInput, knitterGaugeSts: number, knitterGaugeRow: number, ranges: SectionRanges, context: MatchContext, textItems: TextItemInfo[][]): AlignedSections {
    const pattern = { sts: Number(patternResults.stitches_per_4in || 0), rows: Number(patternResults.rows_per_4in || 0) };
    const knitter = { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) };
    // Routes by general construction first.
    const counts = patternResults.sections.sections.map((s: WorkingSection) => Number(s.stitch_count));
    const construction = classifyConstruction(context.patternText, patternResults.sections.sections);
    const yoke: YokeResult | null = readerSwitch.off ? null : construction === "sock"
        ? readSock(context, pattern, knitter) ?? findYoke(context, counts, pattern, knitter)
        : construction === "top-down-yoke"
            ? readTopDownYoke(context, pattern, knitter) ?? findYoke(context, counts, pattern, knitter)
            : construction === "bottom-up-body"
                ? readBottomUpBody(context, pattern, knitter) ?? findYoke(context, counts, pattern, knitter)
            : construction === "flat-pieces"
                ? readFlatPieces(context, pattern, knitter) ?? findYoke(context, counts, pattern, knitter)
            : findYoke(context, counts, pattern, knitter) ?? (construction === "unknown" ? readToeUpSock(context, pattern, knitter) : null);
    context.taken = new Set();
    claimSizeLists(context, (yoke?.placed ?? []).map(count => count.offset));
    claimRanges(context, yoke?.settled ?? []);
    const { placed: castOnSplit, kept: castOnKept, notes: castOnNotes } = readCastOnSplit(context, pattern, knitter);
    const splitOffsets = [...castOnSplit.map(({ offset }) => offset), ...castOnKept];
    claim(context, splitOffsets);
    const sectionAt = (offset: number) => [...ranges].find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const spelled = findSpelledRepeats(context.patternText, pattern, knitter).map((repeat, i, all) => {
        // Later mentions of the total, up to the next repeat.
        const end = Math.min(ranges.get(sectionAt(repeat.offset) ?? -1)?.end ?? 0, all[i + 1]?.offset ?? Infinity);
        return { ...repeat, mentions: findTotalMentions(repeat.total, end, context) };
    }).filter(({ offset, repeatsFrom, word, total, extraS, mentions, canChange }) => {
        const index = sectionAt(offset) ?? -1;
        // The rounds it repeats have to be in the same section.
        const section = repeatsFrom >= (ranges.get(index)?.start ?? Infinity) ? patternResults.sections.sections[index] : undefined;
        const printed = numberAt(context.patternText, word.offset);
        const itemsAt = (at: number, length: number) => textItems.map(items => findWordItems(items, at, length)).find(found => found)?.length ?? 0;
        // A number can be in two pieces of text, but has to be all on one line.
        const onPage = printed !== undefined && itemsAt(word.offset, printed.length) > 0 && itemsAt(total.offset, String(total.from).length) > 0
            && (extraS === undefined || itemsAt(extraS, 1) > 0)
            && mentions.every(at => itemsAt(at, String(total.from).length) > 0);
        if (canChange && onPage && section && !section.shaping_phases?.length && !section.heel_turns?.length && !/\bheel\b/i.test(section.name ?? "")) return true;
        // Nothing else may change the total either.
        claim(context, [total.offset, ...mentions]);
        return false;
    });
    // Shaping the yoke's reader has stamped itself isn't the general rules' to rescale again.
    const isDone = (s: WorkingSection) => Boolean(s.shaping_phases?.length) && s.shaping_phases!.every(phase =>
        yoke?.tapers?.some(t => t.start === Number(phase.start_stitch_count) && t.times === Number(phase.event_count)));
    const sections = patternResults.sections.sections.map((s: WorkingSection) => isDone(s) ? { ...s, shaping_phases: [] } : s).map((s: WorkingSection, i: number) => {
        const count = yoke?.counts.get(Number(s.stitch_count));
        const within = yoke?.countsWithin;
        const range = ranges.get(i);
        if (count === undefined) return s;
        if (within && range) {
            if (range.end <= within.start || range.start >= within.end) return s;
            // Its count isn't for a piece after this one, either.
            ranges.set(i, { ...range, end: Math.min(range.end, within.end) });
        }
        return { ...s, new_stitch_count: count };
    }).map((s: WorkingSection, i: number) => ({ ...s, row_repeat_multiple: checkRowMultiple(Number(s.row_count), Number(s.row_repeat_multiple ?? 1) || 1, ranges.get(i), context) }));
    // Lists of parts and their mentions, without the numbers the yoke, a cuff
    // panel or a spelled repeat takes.
    const notParts = new Set([
        ...(yoke?.placed ?? []).map(({ offset }) => offset),
        ...cuffPanelOffsets(context),
        ...splitOffsets,
        ...spelled.flatMap(({ word, total, mentions }) => [word.offset, total.offset, ...mentions]),
    ]);
    const lone = alignLoneTotals(context, sections, ranges, pattern, knitter, notParts);
    const partRuns = settlePartTotals(context, sections, ranges, pattern, knitter, notParts, new Set(lone.leftAsPrinted));
    // Splits nothing above has settled a part of. A section on a split's total
    // takes a count the parts can make.
    const inPartLists = new Set(partRuns.flatMap(run => run.numbers.map(n => n.offset)));
    const isSettled = ({ offset }: { offset: number }) => isClaimed(context, offset) || notParts.has(offset) || inPartLists.has(offset);
    const splits = findSplits(context).filter(({ parts }) => !parts.some(isSettled))
        .map(split => ({ ...split, mentions: split.mentions.filter(mention => !isSettled(mention)) }));
    const onSplitTotals = (s: WorkingSection): WorkingSection => {
        const multiple = splits.filter(split => split.total.value === Number(s.stitch_count)).map(splitMultiple).reduce(lcm, Number(s.repeat_multiple ?? 1) || 1);
        return multiple === (Number(s.repeat_multiple ?? 1) || 1) ? s : { ...s, repeat_multiple: multiple };
    };
    const sock = keepPanelRoundsEven(alignSock(sections, ranges, context), context).map(onSplitTotals);
    // A yoke the underarms split in equal parts ends on a count that splits so.
    const shaped = alignShapingEnds(alignRibbedEdges(alignShaping(sock, pattern.sts, knitter.sts, ranges, context), pattern, knitter, ranges, context), pattern, knitter, ranges, context, underarmEndMultiples(context, sock, ranges, notParts));
    const sectionList = shaped.sections;
    // The cast-on's own section, if the parse has it on the right round.
    const castOnSection = (castOn: Printed) => {
        const own = sectionList[sectionAt(castOn.offset) ?? -1];
        return Number(own?.stitch_count) === castOn.value ? own : undefined;
    };
    const panel = findCuffPanel(context, castOn => {
        // Or if the parse has that wrong, another that's worked on the same round.
        const round = castOnSection(castOn) ?? sectionList.find((s: WorkingSection) => Number(s?.stitch_count) === castOn.value);
        return round && (round.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, castOn.value, Number(round.repeat_multiple ?? 1) || 1, round.name ?? "", "stitches"));
    });
    // The heel can have the same numbers, and a range that covers the cuff, so
    // the panel's are taken and named after the cuff, not whatever range they're in.
    const panelNames = new Map(panel.map(({ offset, castOn }) => [offset, castOnSection(castOn)?.name || "cuff"]));
    claim(context, panelNames.keys());
    // How a total is split between the yoke's parts, and the parts' later mentions.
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
    const placedTargets: PlacedTarget[] = [...(yoke?.placed ?? []), ...castOnSplit, ...lone.placed, ...panel, ...parts.placed, ...underarms.placed.filter(({ offset }) => !partOffsets.has(offset)), ...spelled.flatMap(({ word, total, mentions }) => [word, total, ...mentions.map(offset => ({ ...total, offset }))])].map(({ offset, from, to, canBeZero }: PlacedCount) => {
        const index = [...ranges].find(([, range]) => offset >= range.start && offset < range.end)?.[0];
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName: panelNames.get(offset) ?? ((index !== undefined && sectionList[index]?.name) || "yoke"), sectionIndex: index ?? -1, type: "placed", precomputedRescaled: to, offset, canBeZero: canBeZero ?? false };
    });
    return { sectionList, placedTargets, extraLetters: spelled.flatMap(({ extraS }) => extraS ?? []), notes: [...(yoke?.notes ?? []), ...castOnNotes, ...shaped.notes], settled: [...(yoke?.settled ?? []), ...parts.taken, ...underarms.taken, ...underarms.shared, ...castOnKept.map(offset => ({ start: offset, end: offset + 1 }))], leftAsPrinted: [...(yoke?.leftAsPrinted ?? []), ...lone.leftAsPrinted], partRuns, splitOffsets, splits };
}
