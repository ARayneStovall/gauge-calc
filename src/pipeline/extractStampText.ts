import type { ParseInput, PlacedTarget, Target, WorkingSection } from "../types.js";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { numberAt, toNumberWordLike, readNumber } from "../rules/numberWords.js";
import { canSplitTo, isFree, isRunTotal } from "../rules/partCounts.js";
import { findMissedNumbers, findUnlistedMissedNumbers, needsRepeatFit, wordsAround } from "../rules/missedNumbers.js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { type MatchContext } from "../rules/matchRules.js";
import { type StampLayout, characterEdges, fallbackWidth, layoutStamp, placeInMargin, placeNote, readGlyphs, spacesDrawn } from "./stampLayout.js";
import { findItemStamps, stampedText } from "./itemStamps.js";
import { InsufficientPatternTextError, MIN_PATTERN_TEXT_LENGTH, NO_TEXT_MESSAGE, buildMatchContext, prepareParse, prompting } from "./parse.js";
import { type TextItemInfo, extractPatternText, findPageTops, findWordItems } from "./pdfText.js";
import type { StampDiagnostic, StampedNote, StampedPattern } from "./results.js";
import { computeSectionRanges, startAtCastOn } from "./sectionRanges.js";
import { buildShapingTargets, completeCutShortSections, endShapedSections } from "./shaping.js";
import { buildHeelTargets, buildToeTargets } from "./sockTargets.js";
import { alignSections } from "./alignSections.js";
import { findEvenRounds, settleEvenRounds, type SettledRounds } from "./evenRounds.js";
import { findRepeatSteps, findSaidRows, findSaidTotals, settleSaidRows, settleSaidTotals } from "./repeatSteps.js";
import { pageLinks, unbalancedTotals } from "./pageCheck.js";
import { settleLinks, settleSplits } from "../rules/links.js";
import { settleTotalledRepeats } from "../rules/rowRepeats.js";
import { setupRowFixes } from "../rules/setupRows.js";
import { listTotalFixes } from "../rules/listTotals.js";
import { plainRowsNotes } from "../rules/plainRows.js";
import { rowsBetweenFixes } from "../rules/rowsBetweenLists.js";
import { saidIncreaseFixes } from "../rules/saidIncreases.js";
import { underarmTotalFixes } from "../rules/underarmTotals.js";
import { dividingRowFixes } from "../rules/dividingRows.js";
import { writtenRowFixes } from "../rules/writtenRows.js";
export { extractPatternText } from "./pdfText.js";
export { InsufficientPatternTextError, UnknownSizeError, checkPreferredSize, keepOnlyPrintedRowCounts, parsePattern, readPatternSizes } from "./parse.js";
export { describeResults } from "./results.js";

const DEBUG = process.env.DEBUG === "1";
// How many times a pattern is stamped again to make its repeat steps add up.
const MOST_STEP_PASSES = 3;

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
export async function stampPattern(pdfBuffer: Buffer, knitterGaugeSts: number, knitterGaugeRow: number, stampDx: number = 0, preferredSize: string = "3", parsed?: ParseInput, keepAllRows: boolean = false, stepFixes: Map<number, number> = new Map(), stepPass: number = 0, workedRounds?: SettledRounds, held: Set<number> = new Set(), setupSet: Set<number> = new Set(), settledBefore: Set<number> = new Set()): Promise<StampedPattern> {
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
    startAtCastOn(patternResults.sections.sections, rangeByIndex, matchContext);
    patternResults.sections.sections = endShapedSections(completeCutShortSections(patternResults.sections.sections, rangeByIndex, matchContext), rangeByIndex, matchContext);
    // alignSections cuts some ranges short, and a missed number still needs its section.
    const fullRanges = [...rangeByIndex];
    // Missed numbers are only listed, so they can take the closer reading.
    const suggestionRanges = [...computeSectionRanges(patternText, patternResults.sections.sections, findPageTops(pageTextInfoArrays))];
    const aligned = alignSections(patternResults, knitterGaugeSts, knitterGaugeRow, rangeByIndex, matchContext, pageTextInfoArrays, workedRounds?.totals);
    const { sectionList, settled, leftAsPrinted } = aligned;
    const notes = [...aligned.notes, ...workedRounds?.notes ?? []];
    const sectionIndexAt = (offset: number) => fullRanges.find(([, range]) => range.start >= 0 && offset >= range.start && offset < range.end)?.[0];
    const fixTargets: PlacedTarget[] = [...stepFixes].map(([offset, to]) => {
        const index = sectionIndexAt(offset) ?? -1;
        return { ptrnCnt: 0, knitterCnt: 0, numStsPtrn: readNumber(numberAt(patternText, offset) ?? ""), repeatMultiple: 1, sectionName: sectionList[index]?.name || "yoke", sectionIndex: index, type: "placed", precomputedRescaled: to, offset, canBeZero: true, first: true };
    });
    const placedTargets = [...fixTargets, ...aligned.placedTargets.filter(target => !stepFixes.has(target.offset))].filter(target => !held.has(target.offset));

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
        const gaugeInfoArray = [...gaugeInfoSts, ...gaugeInfoRows, ...gaugeInfoShaping]
            .filter((entry: Target) => !sectionList[entry.sectionIndex]?.heel_turns?.length && !gaugeInfoHeel.some((heel: Target) => heel.sectionIndex === entry.sectionIndex && heel.type.startsWith("heel_")))
            // A toe replaces its section's stitch count, and its shaping if the
            // toe's repeats were worked out.
            .filter((entry: Target) => entry.type === "rows" || !gaugeInfoToe.some((toe: Target) => toe.sectionIndex === entry.sectionIndex && (entry.type === "stitches" || toe.type === "heel_repeat")))
            .concat(gaugeInfoHeel, gaugeInfoToe, placedTargets);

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
                if (substringIndex >= str.length || held.has(itemInfo.offset + substringIndex)) continue;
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
        for (const { times, extraS } of aligned.repeats) {
            const measured = extraS !== undefined && stepFixes.get(times.offset) === 1 ? measureWord(extraS, 1) : null;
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
    const skip = new Set(sectionList.flatMap((s: WorkingSection, i: number) => s.heel_turns?.length || /\b(?:heel|toe|gusset)\b/i.test(s.name ?? "") ? [i] : []));
    // A number left as printed (see loneTotals.ts) can still be worked out
    // here: it was left because nothing settled it, not because it clashes.
    // A step holds exactly in every size, so a misprint is never in one.
    const steps = findRepeatSteps(matchContext, new Map(fullRanges), skip);
    // Numbers the rules below settled, also the ones that stay as printed. The
    // last pass doesn't run them, so it has what the one before settled.
    const workedOut = new Set<number>(stepPass < MOST_STEP_PASSES ? [] : settledBefore);
    if (stepPass < MOST_STEP_PASSES) {
        const stamped = new Map(stamps.map(stamp => [stamp.numberOffset, Number(stamp.rescaledNumber)]));
        // Part lists' numbers are set by the lists, not by a step. A list read
        // from its size lists alone (see isFree()) only once it was split: one
        // that couldn't be is left as printed, and holds nothing in place.
        const locked = new Set([...aligned.partRuns.filter(run => !isFree(run) || run.split).flatMap(run => run.numbers.map(n => n.offset))]);
        const settledSteps = settleLinks(steps, {
            stamped,
            fixes: stepFixes,
            ratio: knitterGaugeSts / Number(patternResults.stitches_per_4in),
            locked,
            canReach: (offset, total) => {
                const run = aligned.partRuns.find(r => isRunTotal(matchContext, r, offset));
                return !run || canSplitTo(run, total);
            },
        });
        // Counts worked one after another, split from their total as it now is.
        const splitFixes = settleSplits(aligned.splits, { stamped, fixes: settledSteps, locked });
        // "N more times (T rounds total)": the count follows its total.
        const totalled = settleTotalledRepeats(aligned.repeats, stamped, splitFixes);
        // Rounds worked evenly, from what they start with as stamped.
        const rounds = settleEvenRounds(matchContext, findEvenRounds(matchContext), stamped);
        // Stated totals of what the repeats made, from the repeats as they are.
        const totals = settleSaidTotals(findSaidTotals(matchContext, new Map(fullRanges), skip), stamped, new Map([...totalled, ...rounds.fixes]));
        // Last, so the rows follow the repeat counts as everything above left them.
        const { fixes, held: holding } = settleSaidRows(findSaidRows(matchContext), stamped, totals, held);
        // Rows spelled out between markers, shared out from their total as stamped.
        // What it set last pass is worked out afresh, unless another rule has since.
        const carried = [...setupSet].filter(offset => fixes.get(offset) === stepFixes.get(offset));
        for (const offset of carried) fixes.delete(offset);
        const shared = setupRowFixes(matchContext, stamped, setupSet, fixes);
        // And the ones that shape as they go, each from the row before.
        const ratio = { sts: knitterGaugeSts / Number(patternResults.stitches_per_4in), rows: knitterGaugeRow / Number(patternResults.rows_per_4in) };
        for (const [offset, to] of writtenRowFixes(matchContext, stamped, setupSet, new Map([...fixes, ...shared]), ratio, workedOut)) shared.set(offset, to);
        // Rows that take the parts they left to the next list of them.
        for (const [offset, to] of rowsBetweenFixes(matchContext, aligned.partRuns, stamped, new Map([...fixes, ...shared]), ratio, workedOut)) shared.set(offset, to);
        // Rounds that say what they add, from the counts those left.
        for (const [offset, to] of saidIncreaseFixes(matchContext, aligned.partRuns, stamped, new Map([...fixes, ...shared]), ratio, workedOut)) shared.set(offset, to);
        // And the totals printed with the parts all those set.
        for (const [offset, to] of listTotalFixes(matchContext, aligned.partRuns, stamped, new Map([...fixes, ...shared]), shared, workedOut)) shared.set(offset, to);
        // The body and sleeves, from the parts as those left them.
        for (const [offset, to] of underarmTotalFixes(matchContext, aligned.partRuns, stamped, new Map([...fixes, ...shared]), ratio, workedOut)) shared.set(offset, to);
        // A row that divides them, from the total and the parts all those set.
        for (const [offset, to] of dividingRowFixes(matchContext, stamped, new Map([...fixes, ...shared]), ratio, setupSet, workedOut)) shared.set(offset, to);
        // One set back to what's printed stays set: without it, whatever changed
        // it in the first place would do so again in the next pass.
        for (const offset of carried) if (!shared.has(offset) && !fixes.has(offset) && workedOut.has(offset)) shared.set(offset, Number(numberAt(patternText, offset)));
        for (const [offset, to] of shared) fixes.set(offset, to);
        // Notes are drawn with the numbers, so a new one takes another pass.
        rounds.notes.push(...plainRowsNotes(matchContext, aligned.partRuns, new Map([...stamped, ...fixes]), workedOut, ratio, knitterGaugeRow));
        const isNoted = rounds.notes.length === (workedRounds?.notes.length ?? 0) && rounds.notes.every((note, i) => note.offset === workedRounds!.notes[i]!.offset && note.text === workedRounds!.notes[i]!.text);
        if (!isNoted || [...fixes].some(([offset, to]) => stepFixes.get(offset) !== to) || carried.some(offset => !fixes.has(offset)) || [...holding].some(offset => !held.has(offset))) return stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, parse ?? patternResults, keepAllRows, fixes, stepPass + 1, rounds, holding, new Set(shared.keys()), workedOut);
    }
    const isMissingNote = notes.some(note => note.needed && !note.noRetry && !stampedNotes.some(stamped => stamped.offset === note.offset && stamped.text === note.text));
    if (isMissingNote && !keepAllRows) return stampPattern(pdfBuffer, knitterGaugeSts, knitterGaugeRow, stampDx, preferredSize, patternResults, true, stepFixes, MOST_STEP_PASSES, workedRounds, held, setupSet, workedOut);
    // In a stretch that was worked out as a whole, a number that isn't placed was
    // left alone on purpose, unless it didn't add up. One that was placed should
    // have been stamped.
    const isKept = (offset: number) => workedOut.has(offset) || !placedOffsets.has(offset) && !held.has(offset) && !leftAsPrinted.includes(offset) && settled.some(({ start, end }) => offset >= start && offset < end);
    const patternGauge = { sts: Number(patternResults.stitches_per_4in), rows: Number(patternResults.rows_per_4in) };
    const knitterGauge = { sts: knitterGaugeSts, rows: knitterGaugeRow };
    const stampedOffsets = new Set(stamps.map(stamp => stamp.numberOffset));
    const pageOf = (offset: number) => pageTextInfoArrays.findLastIndex(items => items.some(item => item.offset >= 0 && item.offset <= offset)) + 1;
    const onPage = (numbers: ReturnType<typeof findUnlistedMissedNumbers>) => numbers.map(number => {
        const section = sectionList[suggestionRanges.find(([, range]) => range.start >= 0 && number.offset >= range.start && number.offset < range.end)?.[0] ?? -1];
        return {
            ...number,
            ...(needsRepeatFit(number, section) && { fitRepeat: true }),
            page: pageOf(number.offset),
            sectionName: section?.name ?? ""
        };
    });
    const missed = findMissedNumbers(matchContext, stampedOffsets, patternGauge, knitterGauge, isKept);
    const manualReview = onPage(findUnlistedMissedNumbers(matchContext, stampedOffsets, patternGauge, knitterGauge, isKept));
    const words = wordsAround(matchContext);
    const links = pageLinks(steps, aligned.foundSplits, aligned.partRuns, offset => Number(numberAt(patternText, offset)));
    const unbalanced = unbalancedTotals(links, new Map(stamps.map(stamp => [stamp.numberOffset, Number(stamp.rescaledNumber)]))).map(({ offset, was, now, parts }) => {
        const { text, textIndex } = words(offset, String(was));
        return { page: pageOf(offset), words: text, at: textIndex, was: String(was), now: String(now), parts };
    });
    const changes = [...new Map(stamps.map(stamp => [stamp.numberOffset, stamp])).values()]
        .sort((a, b) => a.numberOffset - b.numberOffset)
        .map(({ sectionName, page, originalNumber, rescaledNumber, numberOffset }) => {
            const { text, textIndex } = words(numberOffset, originalNumber);
            return { section: sectionName, page, was: originalNumber, now: String(rescaledNumber), words: text, at: textIndex };
        });
    return { pdfBytes: await pdfDoc.save(), stamps, notes: stampedNotes, missed: missed === null ? null : onPage(missed), manualReview, changes, unbalanced };
}
