import type { PlacedCount, Printed, YokeNote } from "../patterns/placements.js";
import type { ParseInput, PlacedTarget, Range, SectionRanges, Target, WorkingSection } from "../types.js";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { numberAt, toNumberWordLike } from "../rules/numberWords.js";
import { checkRowMultiple, findSpelledRepeats, findTotalMentions } from "../rules/rowRepeats.js";
import { findYoke } from "../patterns/yoke.js";
import { type Run, canSplitTo, isFree, isRunTotal, rescalePartCounts, settlePartTotals } from "../rules/partCounts.js";
import { alignUnderarms, underarmEndMultiples } from "../rules/underarm.js";
import { readToeUpSock } from "../patterns/toeUpSock.js";
import { cuffPanelOffsets, findCuffPanel, keepPanelRoundsEven } from "../patterns/cuffPanel.js";
import { findMissedNumbers, keepSuggestion, wordsAround } from "../rules/missedNumbers.js";
import { buildArmHoleTargets } from "../patterns/armHoles.js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { rescaleCount } from "../rules/rescale.js";
import { claim, claimRanges, claimSizeLists, type MatchContext } from "../rules/matchRules.js";
import { type StampLayout, characterEdges, fallbackWidth, layoutStamp, placeInMargin, placeNote, readGlyphs, spacesDrawn } from "./stampLayout.js";
import { findItemStamps, stampedText } from "./itemStamps.js";
import { InsufficientPatternTextError, MIN_PATTERN_TEXT_LENGTH, NO_TEXT_MESSAGE, buildMatchContext, prepareParse, prompting } from "./parse.js";
import { type TextItemInfo, extractPatternText, findWordItems } from "./pdfText.js";
import { fixedTarget } from "./printedNumbers.js";
import type { StampDiagnostic, StampedNote, StampedPattern } from "./results.js";
import { alignRibbedEdges } from "./ribbedEdges.js";
import { computeSectionRanges } from "./sectionRanges.js";
import { alignShaping, alignShapingEnds, buildShapingTargets, fitSectionShaping } from "./shaping.js";
import { alignSock, buildHeelTargets, buildToeTargets } from "./sockTargets.js";
import { alignLoneTotals } from "./loneTotals.js";
import { findRepeatSteps, fixRepeatSteps } from "./repeatSteps.js";
export { extractPatternText } from "./pdfText.js";
export { InsufficientPatternTextError, UnknownSizeError, checkPreferredSize, keepOnlyPrintedRowCounts, parsePattern, readPatternSizes } from "./parse.js";
export { describeResults } from "./results.js";

const DEBUG = process.env.DEBUG === "1";
// How many times a pattern is stamped again to make its repeat steps add up.
const MOST_STEP_PASSES = 3;

// Every adjustment that makes one section's numbers agree with another's. Later
// ones build on the counts earlier ones settle.
//
// Numbers a stage settles are claimed (claim() in matchRules.ts), so later
// stages and the general rules leave them alone. Claims start empty, and are
// made in this order:
// 1. The yoke or toe-up sock: the whole size list of each number it places
//    from a size list, and every number in what it settles. A number it
//    places outside a size list isn't claimed: its new value wins when
//    stamping anyway.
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
function alignSections(patternResults: ParseInput, knitterGaugeSts: number, knitterGaugeRow: number, ranges: SectionRanges, context: MatchContext, textItems: TextItemInfo[][]): { sectionList: WorkingSection[]; placedTargets: PlacedTarget[]; extraLetters: number[]; notes: YokeNote[]; settled: Range[]; leftAsPrinted: number[]; partRuns: Run[] } {
    const pattern = { sts: Number(patternResults.stitches_per_4in || 0), rows: Number(patternResults.rows_per_4in || 0) };
    const knitter = { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) };
    // A toe-up sock is read here rather than in findYoke(): it isn't a yoke.
    const yoke = findYoke(context, patternResults.sections.sections.map((s: WorkingSection) => Number(s.stitch_count)), pattern, knitter) ?? readToeUpSock(context, pattern, knitter);
    context.taken = new Set();
    claimSizeLists(context, (yoke?.placed ?? []).map(count => count.offset));
    claimRanges(context, yoke?.settled ?? []);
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
    const sections = patternResults.sections.sections.map((s: WorkingSection, i: number) => {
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
        ...spelled.flatMap(({ word, total, mentions }) => [word.offset, total.offset, ...mentions]),
    ]);
    const lone = alignLoneTotals(context, sections, ranges, pattern, knitter, notParts);
    const partRuns = settlePartTotals(context, sections, ranges, pattern, knitter, notParts, new Set(lone.leftAsPrinted));
    const sock = keepPanelRoundsEven(alignSock(sections, ranges, context), context);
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
    const placedTargets: PlacedTarget[] = [...(yoke?.placed ?? []), ...lone.placed, ...panel, ...parts.placed, ...underarms.placed.filter(({ offset }) => !partOffsets.has(offset)), ...spelled.flatMap(({ word, total, mentions }) => [word, total, ...mentions.map(offset => ({ ...total, offset }))])].map(({ offset, from, to, canBeZero }: PlacedCount) => {
        const index = [...ranges].find(([, range]) => offset >= range.start && offset < range.end)?.[0];
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: from, repeatMultiple: 1, sectionName: panelNames.get(offset) ?? ((index !== undefined && sectionList[index]?.name) || "yoke"), sectionIndex: index ?? -1, type: "placed", precomputedRescaled: to, offset, canBeZero: canBeZero ?? false };
    });
    return { sectionList, placedTargets, extraLetters: spelled.flatMap(({ extraS }) => extraS ?? []), notes: [...(yoke?.notes ?? []), ...shaped.notes], settled: [...(yoke?.settled ?? []), ...parts.taken, ...underarms.taken, ...underarms.shared], leftAsPrinted: [...(yoke?.leftAsPrinted ?? []), ...lone.leftAsPrinted], partRuns };
}

export async function extractAndStamp(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput) {
    return (await stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parsed)).pdfBytes;
}

// The numbers extractAndStamp draws, without the PDF.
export async function extractStampDiagnostics(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput) {
    return (await stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parsed)).stamps;
}

interface Candidate {
    layout: StampLayout;
    baselineY: number;
    stsRescaled: string;
}

// The stamped PDF, with a list of everything drawn on it for the scripts that
// check the stamps. `keepAllRows` is for a page with no room for a note that
// says to leave some out. `stepFixes`: numbers that make a count, its repeats
// and their total add up, worked out from an earlier pass (see
// repeatSteps.ts), which win over anything else at their place.
export async function stampPattern(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput, keepAllRows: boolean = false, stepFixes: Map<number, number> = new Map(), stepPass: number = 0): Promise<StampedPattern> {
    const pdfDoc = await PDFDocument.load(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const measureChar = (fontSize: number) => fallbackWidth(text => font.widthOfTextAtSize(text, fontSize));

    const pages = pdfDoc.getPages();
    if (!pages || pages.length === 0) throw new Error("page not found");

    const { patternText, pageTextInfoArrays, pdf } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) {
        throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    }

    const parse = parsed ?? await prompting(patternText, preferredSize);
    const patternResults = prepareParse(structuredClone(parse), patternText, preferredSize);

    const rangeByIndex = computeSectionRanges(patternText, patternResults.sections.sections);
    const sectionStarts = [...rangeByIndex.values()].map(range => range.start).filter(start => start >= 0);
    const matchContext = { ...buildMatchContext(patternText, preferredSize), keepAllRows, sectionStarts, stepFixes };
    // alignSections cuts some ranges short, and a missed number still needs its section.
    const fullRanges = [...rangeByIndex];
    const aligned = alignSections(patternResults, knitterGaugeSts, knitterGaugeRow, rangeByIndex, matchContext, pageTextInfoArrays);
    const { sectionList, extraLetters, notes, settled, leftAsPrinted } = aligned;
    const sectionIndexAt = (offset: number) => fullRanges.find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const fixTargets: PlacedTarget[] = [...stepFixes].map(([offset, to]) => {
        const index = sectionIndexAt(offset) ?? -1;
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: Number(numberAt(patternText, offset)), repeatMultiple: 1, sectionName: sectionList[index]?.name || "yoke", sectionIndex: index, type: "placed", precomputedRescaled: to, offset, canBeZero: true, first: true };
    });
    const placedTargets = [...fixTargets, ...aligned.placedTargets.filter(target => !stepFixes.has(target.offset))];

    const placedOffsets = new Set(placedTargets.map((target: Target) => target.offset));
    const stamps: StampDiagnostic[] = [];
    const stampedNotes: StampedNote[] = [];

    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
        const page = await pdf.getPage(pageIndex);
        const currentPage = pages[pageIndex - 1];
        if (!currentPage) continue;
        const textContent = await page.getTextContent();

        const stsCnt = patternResults.stitches_per_4in;
        const rowCnt = patternResults.rows_per_4in;
        if (stsCnt === 0 && rowCnt === 0) continue;

        const gaugeInfoSts = sectionList.map((s: WorkingSection, index: number) => ({
            ptrnCnt: Number(stsCnt || 0),
            knitterCnt: Number(knitterGaugeSts || 0),
            numStsPtrn: Number(s.stitch_count ?? 0),
            repeatMultiple: Number(s.repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "stitches",
            precomputedRescaled: s.new_stitch_count
        }));

        const gaugeInfoRows = sectionList.map((s: WorkingSection, index: number) => ({
            ptrnCnt: Number(rowCnt || 0),
            knitterCnt: Number(knitterGaugeRow || 0),
            numStsPtrn: Number(s.row_count ?? 0),
            repeatMultiple: Number(s.row_repeat_multiple ?? 1) || 1,
            sectionName: s.name ?? "",
            sectionIndex: index,
            type: "rows"
        }));

        const gaugeInfoShaping = sectionList.flatMap((s: WorkingSection, index: number) =>
            buildShapingTargets(s, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), Number(rowCnt || 0), Number(knitterGaugeRow || 0))
        );

        // A heel and gusset's own targets replace those sections' other ones.
        const gaugeInfoHeel = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildHeelTargets(sectionList, index, { sts: Number(stsCnt || 0), rows: Number(rowCnt || 0) }, { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) }, rangeByIndex, matchContext)
        );
        const gaugeInfoToe = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildToeTargets(sectionList, index, { sts: Number(stsCnt || 0), rows: Number(rowCnt || 0) }, { sts: Number(knitterGaugeSts || 0), rows: Number(knitterGaugeRow || 0) }, rangeByIndex, matchContext)
        );
        const gaugeInfoArmHoles = sectionList.flatMap((_: WorkingSection, index: number) =>
            buildArmHoleTargets(sectionList, index, Number(stsCnt || 0), Number(knitterGaugeSts || 0), rangeByIndex, matchContext)
        );
        const gaugeInfoFixed = sectionList.flatMap((s: WorkingSection, index: number) =>
            (s.fixed_counts ?? []).map(([from, to, type]: [number, number, string]) => fixedTarget(sectionList, index, from, to, type))
        );
        const gaugeInfoArray = [...gaugeInfoSts, ...gaugeInfoRows, ...gaugeInfoShaping]
            .filter((entry: Target) => !sectionList[entry.sectionIndex]?.heel_turns?.length && !gaugeInfoHeel.some((heel: Target) => heel.sectionIndex === entry.sectionIndex && heel.type.startsWith("heel_")))
            // A toe replaces its section's stitch count, and its shaping if the
            // toe's repeats were worked out.
            .filter((entry: Target) => entry.type === "rows" || !gaugeInfoToe.some((toe: Target) => toe.sectionIndex === entry.sectionIndex && (entry.type === "stitches" || toe.type === "heel_repeat")))
            .concat(gaugeInfoHeel, gaugeInfoToe, gaugeInfoArmHoles, gaugeInfoFixed, placedTargets);

        // Drop targets that can't be searched for reliably: a repeat
        // multiple of 0 would divide-by-zero in the rounding step, and a
        // count of 0 or ±1 is too common/ambiguous a token to search for in
        // free-form pattern prose (a section whose real row count is "1"
        // would otherwise match nearly every "1" digit anywhere in its text).
        // One with a known offset isn't searched for, so it can be either.
        // This also naturally drops shaping targets for sections with no
        // periodic shaping (buildShapingTargets() returns [] for an empty
        // shaping_phases array).
        const filteredGaugeInfo = gaugeInfoArray.filter((entry: Target) =>
            entry.repeatMultiple !== 0 &&
            (Math.abs(entry.numStsPtrn) > 1 || entry.offset !== undefined) &&
            !Number.isNaN(entry.numStsPtrn) &&
            entry.sectionName
        );

        if (DEBUG) console.log({ filteredCount: filteredGaugeInfo.length, sample: filteredGaugeInfo.slice(0, 3) });

        const pageItemInfos = pageTextInfoArrays[pageIndex - 1] ?? [];

        // First pass over this page: find every text item that both contains
        // one of our target numbers as a whole number and falls within that
        // number's own section's character range, and work out where its
        // replacement goes. Drawing happens in a second pass.
        const candidates: Candidate[] = [];
        const { widths: glyphWidths, drawn } = await readGlyphs(page);
        const repeats = new Map(spacesDrawn(textContent.items.map(item => "str" in item ? item.str : ""), drawn).map((spaces, i) => [textContent.items[i], spaces]));

        // Numbers can be split over two text items ("nine" + "teen", or "7" +
        // "6, 81)"), so they're laid out across both.
        const measureWord = (offset: number, length: number) => {
            const parts = (findWordItems(pageItemInfos, offset, length) ?? []).map(idx => ({ item: textContent.items[idx] as TextItem, start: pageItemInfos[idx]!.offset }));
            const first = parts[0];
            if (!first) return null;
            const fontSize = Math.hypot(first.item.transform[0], first.item.transform[1]) || 10;
            const str = parts.map(p => p.item.str).join("");
            const edges = parts.flatMap(({ item }, i) => {
                const own = characterEdges(item.str, item.width, fontSize, glyphWidths.get(item.fontName), measureChar(fontSize), repeats.get(item));
                return (i === parts.length - 1 ? own : own.slice(0, -1)).map(x => x + item.transform[4] - first.item.transform[4]);
            });
            return { str, edges, fontSize, from: offset - first.start, start: first.start, isSplit: parts.length > 1, x: first.item.transform[4], y: first.item.transform[5] };
        };
        // The digits that carry on from one text item into the next ones on the
        // same line, as in "1" + "37": searched with the item, as one number.
        const carriedDigits = (idx: number) => {
            let carried = "";
            for (let i = idx; ; i++) {
                const info = pageItemInfos[i], next = pageItemInfos[i + 1], nextItem = textContent.items[i + 1];
                if (!info || !next || !nextItem || !("str" in nextItem) || info.offset < 0 || next.offset !== info.offset + info.text.length || Math.abs(next.y - info.y) > 0.5) return carried;
                if (!/\d$/.test(i === idx ? info.text : carried)) return carried;
                const digits = /^\d+/.exec(nextItem.str)?.[0];
                if (!digits) return carried;
                carried += digits;
                if (digits.length < nextItem.str.length) return carried + nextItem.str.slice(digits.length);
            }
        };

        textContent.items.forEach((item: TextItem | TextMarkedContent, idx: number) => {
            const itemInfo = pageItemInfos[idx];
            if (!itemInfo) return;
            if (!("str" in item)) return;
            // Some PDFs embed a font with a broken/incomplete glyph program
            // (pdfjs logs "TT: undefined function: N" warnings for these) —
            // pdfjs can't decode certain glyphs at all and substitutes the
            // Unicode replacement character (U+FFFD, "�") instead, most
            // often for ligatures like "tt". That string later gets passed
            // to pdf-lib for width measurement (never actually drawn — only
            // the rescaled number itself is drawn), and pdf-lib's WinAnsi
            // encoding has no mapping for U+FFFD, throwing and aborting the
            // whole stamping pass. Swapping it for a plain space (same
            // length, so substringIndex/prefix math computed against the
            // unmodified extractPatternText offsets below stays aligned)
            // avoids the crash; the small width-measurement inaccuracy this
            // introduces is negligible next to the alternative of the whole
            // pattern failing to stamp at all.
            const str = item.str.replace(/�/g, " ");
            const searched = str + carriedDigits(idx).replace(/�/g, " ");

            for (const { target, index: substringIndex, rescaled: stsRescaled } of findItemStamps(filteredGaugeInfo, searched, itemInfo.offset, rangeByIndex, matchContext)) {
                // A number found in a later item is found again with that item.
                if (substringIndex >= str.length) continue;
                const originalNumberText = String(target.numStsPtrn);
                if (substringIndex + originalNumberText.length > str.length) {
                    // Placed numbers split over items are drawn below.
                    if (placedOffsets.has(target.offset)) continue;
                    const measured = measureWord(itemInfo.offset + substringIndex, originalNumberText.length);
                    if (!measured) continue;
                    const { str: words, edges, fontSize, from, start, x, y } = measured;
                    const { text: drawnText, length: replacedLength } = stampedText(words, from, originalNumberText, stsRescaled, target.type);
                    const layout = layoutStamp(words, from, from + replacedLength, edges, x, y, fontSize, font.widthOfTextAtSize(drawnText, fontSize));
                    candidates.push({ layout, baselineY: y, stsRescaled: drawnText });
                    stamps.push({ page: pageIndex, text: words, originalNumber: originalNumberText, rescaledNumber: stsRescaled, sectionName: target.sectionName, type: target.type, x: layout.textX + (stampDx || 0), y, fontSize: layout.fontSize, offset: start, numberOffset: itemInfo.offset + substringIndex });
                    continue;
                }

                // pdfjs's transform matrix gives font size (via the a/b
                // components) and glyph origin (e, f = x, y in PDF
                // coordinate space, which pdf-lib shares).
                const fontSize = Math.hypot(item.transform[0], item.transform[1]) || Math.abs(item.transform[3]) || 10;
                const { text: drawnText, length: replacedLength } = stampedText(str, substringIndex, originalNumberText, stsRescaled, target.type);
                const layout = layoutStamp(
                    str, substringIndex, substringIndex + replacedLength,
                    characterEdges(item.str, item.width, fontSize, glyphWidths.get(item.fontName), measureChar(fontSize), repeats.get(item)),
                    item.transform[4], item.transform[5], fontSize, font.widthOfTextAtSize(drawnText, fontSize)
                );
                candidates.push({ layout, baselineY: item.transform[5], stsRescaled: drawnText });
                stamps.push({
                    page: pageIndex,
                    text: str,
                    originalNumber: originalNumberText,
                    rescaledNumber: stsRescaled,
                    sectionName: target.sectionName,
                    type: target.type,
                    x: layout.textX + (stampDx || 0),
                    y: item.transform[5],
                    fontSize: layout.fontSize,
                    offset: itemInfo.offset,
                    numberOffset: itemInfo.offset + substringIndex
                });
                if (DEBUG) console.log("STAMP", { page: pageIndex, text: str, original: originalNumberText, rescaled: stsRescaled, ...layout });
            }
        });

        for (const { offset, numStsPtrn, precomputedRescaled, canBeZero, sectionName } of placedTargets) {
            const word = numberAt(patternText, offset);
            if (!word) continue;
            const isDigits = /^\d/.test(word);
            const measured = measureWord(offset, word.length);
            if (!measured) continue;
            // Digits in one piece are already done.
            if (isDigits && (!measured.isSplit || word !== String(numStsPtrn) || !(precomputedRescaled > 0 || canBeZero))) continue;
            const { str, edges, fontSize, from, start, x, y } = measured;
            // A longer word than there's room for goes in as digits.
            const spelled = isDigits ? String(precomputedRescaled) : toNumberWordLike(precomputedRescaled, word);
            const text = font.widthOfTextAtSize(spelled, fontSize) <= 1.2 * (edges[from + word.length]! - edges[from]!) ? spelled : String(precomputedRescaled);
            const layout = layoutStamp(str, from, from + word.length, edges, x, y, fontSize, font.widthOfTextAtSize(text, fontSize));
            // Letters like "y" hang lower than digits do.
            if (!isDigits) {
                layout.cover.y -= 0.06 * fontSize;
                layout.cover.height += 0.06 * fontSize;
            }
            candidates.push({ layout, baselineY: y, stsRescaled: text });
            stamps.push({
                page: pageIndex,
                text: str,
                originalNumber: word,
                rescaledNumber: precomputedRescaled,
                sectionName,
                type: "placed",
                x: layout.textX + (stampDx || 0),
                y,
                fontSize: layout.fontSize,
                offset: start,
                numberOffset: offset
            });
        }
        // The "s" of "times" is covered, with nothing in its place.
        for (const offset of extraLetters) {
            const measured = measureWord(offset, 1);
            if (!measured) continue;
            const { str, edges, fontSize, from, x, y } = measured;
            candidates.push({ layout: layoutStamp(str, from, from + 1, edges, x, y, fontSize, 0), baselineY: y, stsRescaled: "" });
        }

        // Second pass: hide every old number, then draw every new one, so a
        // box can't cover a new number beside it. `stampDx` is an optional
        // manual nudge, for cases where the placement is still slightly off.
        for (const { layout } of candidates) {
            currentPage.drawRectangle({ ...layout.cover, color: rgb(1, 1, 1) });
        }
        for (const { layout, baselineY, stsRescaled } of candidates) {
            currentPage.drawText(String(stsRescaled), { x: layout.textX + (stampDx || 0), y: baselineY, size: layout.fontSize, font, color: rgb(1, 0, 0) });
        }

        const textBoxes = textContent.items.map(item => {
            const hasStr = "str" in item;
            return {
                x: hasStr ? item.transform?.[4] ?? 0 : 0,
                y: hasStr ? item.transform?.[5] ?? 0 : 0,
                width: hasStr && item.str.trim() ? item.width : 0,
                size: hasStr ? Math.hypot(item.transform?.[0] ?? 0, item.transform?.[1] ?? 0) || 10 : 10
            };
        });
        for (const note of notes) {
            const index = textContent.items.findIndex((item, i) => {
                const start = pageItemInfos[i]?.offset ?? -1;
                return "str" in item && start >= 0 && note.offset >= start && note.offset < start + item.str.length;
            });
            const anchor = textBoxes[index];
            if (!anchor) continue;
            const size = Math.max(7, 0.9 * anchor.size);
            const width = font.widthOfTextAtSize(note.text, size);
            const edges = currentPage.getCropBox();
            const spot = placeNote(anchor, textBoxes, width, size)
                ?? (note.needed ? placeInMargin(textBoxes, width, size, edges.y, edges.y + edges.height) : null);
            if (!spot) continue;
            currentPage.drawText(note.text, { ...spot, size, font, color: rgb(1, 0, 0) });
            stampedNotes.push({ page: pageIndex, text: note.text, offset: note.offset });
            // So the next note by the same number goes somewhere else.
            textBoxes.push({ ...spot, width, size });
        }
    }

    // A count, its repeats and their total that no longer add up: stamped
    // again with the numbers that make them, until they all do.
    if (stepPass < MOST_STEP_PASSES) {
        const skip = new Set(sectionList.flatMap((s: WorkingSection, i: number) => s.heel_turns?.length || /\b(?:heel|toe|gusset)\b/i.test(s.name ?? "") ? [i] : []));
        // A number left as printed (see loneTotals.ts) can still be worked out
        // here: it was left because nothing settled it, not because it clashes.
        // A step holds exactly in every size, so a misprint is never in one.
        const steps = findRepeatSteps(matchContext, new Map(fullRanges), skip);
        const stamped = new Map(stamps.map(stamp => [stamp.numberOffset, Number(stamp.rescaledNumber)]));
        // Part lists' numbers are set by the lists, not by a step. A list read
        // from its size lists alone (see isFree()) only once it was split: one
        // that couldn't be is left as printed, and holds nothing in place.
        const fixes = fixRepeatSteps(matchContext, steps, stamped, stepFixes, { sts: Number(patternResults.stitches_per_4in), rows: Number(patternResults.rows_per_4in) }, { sts: knitterGaugeSts, rows: knitterGaugeRow }, new Set(aligned.partRuns.filter(run => !isFree(run) || run.split).flatMap(run => run.numbers.map(n => n.offset))), (offset, total) => {
            const run = aligned.partRuns.find(r => isRunTotal(matchContext, r, offset));
            return !run || canSplitTo(run, total);
        });
        if ([...fixes].some(([offset, to]) => stepFixes.get(offset) !== to)) return stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parse ?? patternResults, keepAllRows, fixes, stepPass + 1);
    }
    const isMissingNote = notes.some(note => note.needed && !note.noRetry && !stampedNotes.some(stamped => stamped.offset === note.offset && stamped.text === note.text));
    if (isMissingNote && !keepAllRows) return stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, patternResults, true, stepFixes, MOST_STEP_PASSES);
    // In a stretch that was worked out as a whole, a number that isn't placed was
    // left alone on purpose, unless it didn't add up. One that was placed should
    // have been stamped.
    const isKept = (offset: number) => !placedOffsets.has(offset) && !leftAsPrinted.includes(offset) && settled.some(({ start, end }) => offset >= start && offset < end);
    const patternGauge = { sts: Number(patternResults.stitches_per_4in), rows: Number(patternResults.rows_per_4in) };
    const knitterGauge = { sts: knitterGaugeSts, rows: knitterGaugeRow };
    const missed = findMissedNumbers(matchContext, new Set(stamps.map(stamp => stamp.numberOffset)), patternGauge, knitterGauge, isKept)
        ?.map(number => {
            const section = sectionList[fullRanges.find(([, range]) => range.start >= 0 && number.offset >= range.start && number.offset < range.end)?.[0] ?? -1];
            return {
                ...number,
                suggestion: keepSuggestion(number, section),
                page: pageTextInfoArrays.findLastIndex(items => items.some(item => item.offset >= 0 && item.offset <= number.offset)) + 1,
                sectionName: section?.name ?? ""
            };
        }) ?? null;
    const words = wordsAround(matchContext);
    const changes = [...new Map(stamps.map(stamp => [stamp.numberOffset, stamp])).values()]
        .sort((a, b) => a.numberOffset - b.numberOffset)
        .map(({ sectionName, page, originalNumber, rescaledNumber, numberOffset }) => {
            const { text, textIndex } = words(numberOffset, originalNumber);
            return { section: sectionName, page, was: originalNumber, now: String(rescaledNumber), words: text, at: textIndex };
        });
    return { pdfBytes: await pdfDoc.save(), stamps, notes: stampedNotes, missed, changes };
}
