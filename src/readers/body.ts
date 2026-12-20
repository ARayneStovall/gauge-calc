import type { MatchContext } from "../rules/matchRules.js";
import { rescaleCount } from "../rules/rescale.js";
import { rescaleTimes, type RepeatedRows } from "../rules/rowRepeats.js";
import type { Gauge, Printed, YokeResult } from "../types.js";
import { Placements, result, type TextRange } from "../patterns/placements.js";
import { readSplitBody as readLegacySplitBody } from "../patterns/splitBody.js";
import { readVNeckTank } from "../patterns/vNeckTank.js";

const LIST = String.raw`(\d+(?:[\s,()]+\d+)+\)?)`;
const ORDINALS = String.raw`((?:\d+(?:st|nd|rd|th)[\s,]+(?:and\s+)?)+)`;

function readList(context: MatchContext, range: TextRange | undefined): { printed: Printed; values: number[] } | null {
    if (!range || !context.resolved) return null;
    const values = [...context.patternText.slice(range.start, range.end).matchAll(/\d+/g)]
        .map(number => ({ value: Number(number[0]), offset: range.start + number.index }));
    if (values.length !== context.resolved.totalSizes) return null;
    const slots = values.map(({ offset }) => context.slots.get(offset));
    const first = slots[0];
    if (!first || slots.some((slot, i) => slot?.slot !== i + 1 || slot.length !== first.length
        || slot.listStart !== first.listStart || slot.listEnd !== first.listEnd)) return null;
    const printed = values[context.resolved.position - 1];
    if (!printed || first.length !== context.resolved.totalSizes) return null;
    return { printed, values: values.map(({ value }) => value) };
}

function findLists(context: MatchContext, source: string, from = 0): Array<{ printed: Printed; values: number[]; match: RegExpExecArray }> {
    const regex = new RegExp(source.replaceAll("#", LIST), "dgi");
    regex.lastIndex = from;
    const found: Array<{ printed: Printed; values: number[]; match: RegExpExecArray }> = [];
    for (let match = regex.exec(context.patternText); match; match = regex.exec(context.patternText)) {
        const group = match.indices?.slice(1).find(Boolean);
        const list = readList(context, group && { start: group[0], end: group[1] });
        if (list) found.push({ ...list, match });
    }
    return found;
}

function readMarker(context: MatchContext, halves: number[]): Printed | null {
    const regex = new RegExp(String.raw`\b(?:place|put|set)\s+(?:a\s+)?marker\s+(?:after|following)\s+(?:the\s+)?${ORDINALS}(?:sts?|stitches)\b`, "dgi");
    for (const match of context.patternText.matchAll(regex)) {
        const group = match.indices?.[1];
        if (!group) continue;
        const numbers = [...match[1]!.matchAll(/\d+/g)]
            .map(number => ({ value: Number(number[0]), offset: group[0] + number.index }));
        if (!numbers.every((number, i) => number.value === halves[i]) || numbers.length !== halves.length) continue;
        const picked = numbers[context.resolved!.position - 1];
        if (picked) return picked;
    }
    return null;
}

function readRepeats(context: MatchContext, from: number, to: number): { rows: RepeatedRows; printed: Printed } | null {
    const part = context.patternText.slice(from, to);
    const source = String.raw`\b(?:repeat|work)\s+(?:from\s+)?(?:round|row)s?\s+(\d+)\s+(?:to|through|-)\s+(?:(?:round|row)s?\s+)?(\d+)\b[\s\S]{0,100}?\b(?:a\s+total\s+of|for)\s+#\s+times\b`;
    const match = new RegExp(source.replace("#", LIST), "di").exec(part);
    if (!match?.indices) return null;
    const listRange = match.indices[3];
    if (!listRange) return null;
    const list = readList(context, { start: from + listRange[0], end: from + listRange[1] });
    if (!list || !(list.printed.value > 0)) return null;
    const before = Number(match[1]) - 1;
    const repeated = Number(match[2]) - before;
    if (!(repeated > 0)) return null;
    return { rows: { before, repeated, times: list.printed.value }, printed: list.printed };
}

export function readStitchRepeat(context: MatchContext, from: number, to: number): number | null {
    const part = context.patternText.slice(from, to);
    for (const match of part.matchAll(/\*([^*]+)\*/g)) {
        const instructions = match[1]!.trim();
        const tokens = instructions.match(/\b(?:knit|purl|k|p)\s*\d*|\byo\b/gi) ?? [];
        if (!tokens.length || instructions.replace(/\b(?:knit|purl|k|p)\s*\d*|\byo\b/gi, "").replace(/[\s,]+/g, "")) continue;
        const width = tokens.reduce((sum, token) => {
            // A yarn-over takes no stitch from the row below; a bare k or p takes one.
            if (/^yo$/i.test(token)) return sum;
            const count = /\d+/.exec(token)?.[0];
            return sum + (count ? Number(count) : 1);
        }, 0);
        if (width > 0) return width;
    }
    return null;
}

function readRibRepeat(context: MatchContext, from: number): { printed: Printed; width: number } | null {
    const patterns = [
        String.raw`\*\s*(?:purl|p)\s+#\s*,\s*(?:knit|k)\s*1\s*\*`,
        String.raw`\*\s*(?:knit|k)\s*1\s*,\s*(?:purl|p)\s+#\s*\*`,
    ];
    for (const pattern of patterns) {
        const rib = findLists(context, pattern, from)[0];
        if (rib) return { printed: rib.printed, width: rib.printed.value + 1 };
    }
    return null;
}

function readLastRow(context: MatchContext, from: number): { rows: RepeatedRows; printed: Printed } | null {
    const count = String.raw`(\d+(?:[\s,()]+\d+)*\)?)`;
    const match = new RegExp(String.raw`\b(?:repeat|work)\s+(?:this\s+)?(?:round|row)\s+\d+\s+(?:a\s+total\s+of|for)\s+#\s+times\b`.replace("#", count), "di")
        .exec(context.patternText.slice(from));
    if (!match?.indices) return null;
    const listRange = match.indices[1];
    const range = listRange && { start: from + listRange[0], end: from + listRange[1] };
    const list = readList(context, range);
    const values = range && [...context.patternText.slice(range.start, range.end).matchAll(/\d+/g)];
    const printed = list?.printed ?? (values?.length === 1
        ? { value: Number(values[0]![0]), offset: range!.start + values[0]!.index }
        : undefined);
    const row = /(?:round|row)\s+(\d+)/i.exec(match[0]);
    if (!printed || !row) return null;
    return {
        rows: { before: Number(row[1]) - 1, repeated: 1, times: printed.value },
        printed,
    };
}

function readSplitBody(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!context.resolved || pattern.sts <= 0 || knitter.sts <= 0 || pattern.rows <= 0 || knitter.rows <= 0) return null;

    const castOn = findLists(context, String.raw`\bcast\s+on\s+#\s*(?:sts?|stitches)\b`)[0];
    if (!castOn) return null;
    const backs = findLists(context, String.raw`\b(?:back\s+#\s*(?:sts?|stitches)|#\s+back\s+(?:sts?|stitches)|#\s+(?:sts?|stitches)(?:\s+on\s+(?:hold|a\s+holder|a\s+stitch\s+wire))?\s+(?:for|of)\s+(?:the\s+)?back)\b`, castOn.match.index + castOn.match[0].length);
    const back = backs[0];
    if (!back || back.printed.offset < castOn.printed.offset) return null;
    const halves = back.values;
    if (halves.length !== context.resolved.totalSizes || !castOn.values.every((n, i) => n === 2 * halves[i]!)) return null;

    const marker = readMarker(context, halves);
    const pickups = findLists(context, String.raw`\bpick\s+up(?:\s+and\s+knit)?\s+#\s*(?:sts?|stitches)\b`, back.match.index + back.match[0].length);
    const pickUp = pickups[0];
    const fronts = findLists(context, String.raw`\b(?:there\s+(?:are|is)\s+now|leaving|leaves\s+you\s+with|you\s+have)\s+#\s*(?:sts?|stitches)\b`, back.match.index + back.match[0].length);
    const front = fronts.find(candidate => !pickUp || candidate.match.index < pickUp.match.index);
    if (!marker || !front || !pickUp) return null;
    if (!castOn.values.every((n, i) => n === pickUp.values[i])) return null;

    const stitchRepeat = readStitchRepeat(context, castOn.match.index, back.match.index);
    if (!stitchRepeat || halves.some(n => n % stitchRepeat !== 0)) return null;
    const rib = readRibRepeat(context, pickUp.match.index + pickUp.match[0].length);
    if (!rib || castOn.values.some(n => n % rib.width !== 0)) return null;
    const decreased = back.printed.value - front.printed.value;
    if (!(decreased >= 0) || !halves.every((n, i) => front.values[i] === n - decreased)) return null;

    const bodyRows = readRepeats(context, castOn.match.index, back.match.index);
    const frontRows = readRepeats(context, front.match.index + front.match[0].length, pickUp.match.index);
    if (!bodyRows || !frontRows) return null;

    const newHalf = rescaleCount(pattern.sts, knitter.sts, back.printed.value, stitchRepeat, "half", "stitches");
    const body = 2 * newHalf;
    const newPickUp = rib.width * Math.round(body / rib.width);
    const placements = new Placements();
    placements.add(castOn.printed, castOn.printed.value, body);
    placements.add(bodyRows.printed, bodyRows.rows.times, rescaleTimes(bodyRows.rows, pattern, knitter));
    placements.add(marker, back.printed.value, newHalf);
    placements.add(back.printed, back.printed.value, newHalf);
    placements.add(front.printed, front.printed.value, newHalf - decreased);
    placements.add(frontRows.printed, frontRows.rows.times, rescaleTimes(frontRows.rows, pattern, knitter));
    placements.add(pickUp.printed, castOn.printed.value, newPickUp);
    const edgingRows = readLastRow(context, pickUp.match.index + pickUp.match[0].length);
    if (edgingRows) placements.add(edgingRows.printed, edgingRows.rows.times, rescaleTimes(edgingRows.rows, pattern, knitter));
    return result(placements, [
        [castOn.printed.value, body],
        [castOn.printed.value, newPickUp],
        [back.printed.value, newHalf],
        [front.printed.value, newHalf - decreased],
    ]);
}

interface BottomUpNeck {
    quarter: number;
    armhole: number;
    neck: number;
    strap: number;
}

function bottomUpNeckCounts(shape: BottomUpNeck) {
    const half = 2 * shape.quarter;
    return {
        castOn: half - 1,
        total: 2 * half,
        remain: shape.quarter - 2 * shape.armhole,
        seamedCastOn: half + 1,
        seamedTotal: half + 2,
        seamedAfter: half,
    };
}

function rescaleBottomUpNeck(old: BottomUpNeck, noNeckRows: boolean, pattern: Gauge, knitter: Gauge): BottomUpNeck | null {
    const maxGauge = 200;
    const minStrap = noNeckRows ? 10 : 9;
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= maxGauge && gauge.rows <= maxGauge)) return null;
    const wider = (count: number) => count * knitter.sts / pattern.sts;
    const quarter = Math.round(wider(old.quarter));
    const armholeNear = Math.max(2, Math.round(wider(old.armhole)));
    const strapNear = Math.round(wider(old.strap));
    let best: (BottomUpNeck & { error: number; fromRounding: number }) | null = null;
    for (let armhole = 2; armhole < quarter; armhole++) {
        for (let strap = minStrap; strap < quarter; strap++) {
            const neck = quarter - 2 * armhole - strap;
            if (noNeckRows ? neck !== 0 : neck < 1) continue;
            const error = Math.abs(armhole * pattern.sts - old.armhole * knitter.sts)
                + Math.abs(strap * pattern.sts - old.strap * knitter.sts);
            const fromRounding = Math.abs(armhole - armholeNear) + Math.abs(strap - strapNear);
            if (!best || error < best.error || (error === best.error && fromRounding < best.fromRounding)) {
                best = { quarter, armhole, neck, strap, error, fromRounding };
            }
        }
    }
    return best && { quarter, armhole: best.armhole, neck: best.neck, strap: best.strap };
}

type CountList = ReturnType<typeof findLists>[number];

function listsBetween(context: MatchContext, source: string, from: number, to: number): CountList[] {
    return findLists(context, source, from).filter(({ match }) => match.index < to);
}

function neckOnlyStart(text: string, from: number): number | null {
    const match = /\b(?:v[\s-]?neck|neck)\b[^.;]{0,80}\bonly\b/i.exec(text.slice(from));
    return match ? from + match.index : null;
}

function readBottomUpNeck(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!context.resolved || !pattern.rows || !knitter.rows) return null;
    const { patternText: text, resolved } = context;
    const leftHeading = /\bleft\s+front\b/i.exec(text);
    if (!leftHeading) return null;
    const leftStart = leftHeading.index;
    const rightMatch = /\bright\s+front\b/i.exec(text.slice(leftStart + leftHeading[0].length));
    if (!rightMatch) return null;
    const rightStart = leftStart + leftHeading[0].length + rightMatch.index;
    const seamMatch = /\bseamed\b/i.exec(text.slice(rightStart + rightMatch[0].length));
    if (!seamMatch) return null;
    const seamStart = rightStart + rightMatch[0].length + seamMatch.index;

    const castOnPattern = String.raw`\bcast\s+on\s+#\s*(?:sts?|stitches)\b`;
    const hemCastOn = findLists(context, castOnPattern).find(({ match }) => match.index < leftStart);
    const joined = listsBetween(context, String.raw`#\s+total\s+stitches\b`, hemCastOn?.match.index ?? 0, leftStart)[0];
    const seamCastOn = findLists(context, castOnPattern, seamStart)[0];
    if (!hemCastOn || !joined || !seamCastOn) return null;

    const leftEnd = rightStart;
    const rightEnd = seamStart;
    const leftNeck = neckOnlyStart(text, leftStart);
    const rightNeck = neckOnlyStart(text, rightStart);
    if (leftNeck === null || rightNeck === null || leftNeck >= leftEnd || rightNeck >= rightEnd) return null;

    const quarterPattern = String.raw`(?:central\s+marker|marker\s+at\s+(?:the\s+)?center|mark\s+(?:the\s+)?center)[\s\S]{0,80}?#\s*(?:sts?|stitches)\b`;
    const leftQuarter = listsBetween(context, quarterPattern, leftStart, leftEnd)[0];
    const rightQuarter = listsBetween(context, String.raw`\b(?:slip|move|transfer)\s+(?:next\s+|the\s+)?#\s*(?:sts?|stitches)\b`, rightStart, rightEnd)[0];
    const timesPattern = String.raw`#\s*(?:more\s+)?times\b`;
    const remainPattern = String.raw`\buntil\s+#\s*(?:sts?|stitches)\s+(?:remain|are\s+left|left)\b`;
    const leftArmholeTimes = listsBetween(context, timesPattern, leftStart, leftNeck)[0];
    const leftArmholeRemain = listsBetween(context, remainPattern, leftStart, leftNeck)[0];
    const leftNeckTimes = listsBetween(context, timesPattern, leftNeck, leftEnd)[0];
    const leftStrap = listsBetween(context, remainPattern, leftNeck, leftEnd)[0];
    const rightArmholeTimes = listsBetween(context, timesPattern, rightStart, rightNeck)[0];
    const rightArmholeRemain = listsBetween(context, remainPattern, rightStart, rightNeck)[0];
    const rightNeckTimes = listsBetween(context, timesPattern, rightNeck, rightEnd)[0];
    const rightStrap = listsBetween(context, remainPattern, rightNeck, rightEnd)[0];
    const seamTotals = listsBetween(context, String.raw`#\s+total\s+stitches\b`, seamCastOn.match.index + seamCastOn.match[0].length, text.length);
    const seamAfter = seamTotals[1];
    if (!leftQuarter || !rightQuarter || !leftArmholeTimes || !leftArmholeRemain || !leftNeckTimes || !leftStrap
        || !rightArmholeTimes || !rightArmholeRemain || !rightNeckTimes || !rightStrap || !seamTotals[0] || !seamAfter) return null;

    const roles = [
        hemCastOn, joined, leftQuarter, leftArmholeTimes, leftArmholeRemain, leftNeckTimes, leftStrap,
        rightQuarter, rightArmholeTimes, rightArmholeRemain, rightNeckTimes, rightStrap,
        seamCastOn, seamTotals[0], seamAfter,
    ];
    const usedLists = new Set(roles.map(role => context.slots.get(role.printed.offset)!.listStart));
    const start = hemCastOn.match.index;
    const end = seamAfter.match.index + seamAfter.match[0].length;
    const allLists = new Map<number, number>();
    for (const [offset, slot] of context.slots) {
        if (offset >= start && offset < end) allLists.set(slot.listStart, slot.listEnd);
    }
    for (const [listStart, listEnd] of allLists) {
        if (usedLists.has(listStart) || /^\s*\)?\s*(?:cm|mm)\b/i.test(text.slice(listEnd))) continue;
        return null;
    }

    const allShapes: BottomUpNeck[] = [];
    for (let i = 0; i < resolved.totalSizes; i++) {
        const quarter = leftQuarter.values[i]!;
        const armhole = leftArmholeTimes.values[i]! + 2;
        const neckMore = leftNeckTimes.values[i]!;
        const shape = { quarter, armhole, neck: neckMore === 0 ? 0 : neckMore + 1, strap: leftStrap.values[i]! };
        const counts = bottomUpNeckCounts(shape);
        if (quarter !== rightQuarter.values[i]
            || armhole - 1 !== rightArmholeTimes.values[i]
            || leftNeckTimes.values[i] !== rightNeckTimes.values[i]
            || counts.remain !== leftArmholeRemain.values[i]
            || counts.remain !== rightArmholeRemain.values[i]
            || shape.strap !== rightStrap.values[i]
            || (!shape.neck && shape.strap < 10)
            || (shape.neck && shape.neck < 1)
            || hemCastOn.values[i] !== counts.castOn
            || joined.values[i] !== counts.total
            || seamCastOn.values[i] !== counts.seamedCastOn
            || seamTotals[0]!.values[i] !== counts.seamedTotal
            || seamAfter.values[i] !== counts.seamedAfter
            || counts.remain - shape.neck !== shape.strap) return null;
        allShapes.push(shape);
    }

    const own = (list: CountList) => list.printed;
    const old = allShapes[resolved.position - 1];
    if (!old) return null;
    const fresh = rescaleBottomUpNeck(old, old.neck === 0, pattern, knitter);
    if (!fresh) return null;
    const was = bottomUpNeckCounts(old);
    const now = bottomUpNeckCounts(fresh);
    const placements = new Placements();
    const add = (list: CountList, expected: number, to: number) => placements.addTimes(own(list), expected, to);
    add(hemCastOn, was.castOn, now.castOn);
    add(joined, was.total, now.total);
    add(leftQuarter, old.quarter, fresh.quarter);
    add(leftArmholeTimes, old.armhole - 2, fresh.armhole - 2);
    add(leftArmholeRemain, was.remain, now.remain);
    if (old.neck > 0) add(leftNeckTimes, old.neck - 1, fresh.neck - 1);
    add(leftStrap, old.strap, fresh.strap);
    add(rightQuarter, old.quarter, fresh.quarter);
    add(rightArmholeTimes, old.armhole - 1, fresh.armhole - 1);
    add(rightArmholeRemain, was.remain, now.remain);
    if (old.neck > 0) add(rightNeckTimes, old.neck - 1, fresh.neck - 1);
    add(rightStrap, old.strap, fresh.strap);
    add(seamCastOn, was.seamedCastOn, now.seamedCastOn);
    add(seamTotals[0]!, was.seamedTotal, now.seamedTotal);
    add(seamAfter, was.seamedAfter, now.seamedAfter);

    const placed = result(placements, [
        [was.castOn, now.castOn], [was.total, now.total], [was.seamedCastOn, now.seamedCastOn],
        [was.seamedTotal, now.seamedTotal], [was.seamedAfter, now.seamedAfter], [old.strap, fresh.strap],
    ]);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}

export function readBottomUpBody(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!context.resolved) return null;
    return readSplitBody(context, pattern, knitter)
        ?? readBottomUpNeck(context, pattern, knitter)
        ?? readLegacySplitBody(context, pattern, knitter)
        ?? readVNeckTank(context, pattern, knitter);
}
