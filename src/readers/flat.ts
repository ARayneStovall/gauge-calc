import type { MatchContext } from "../rules/matchRules.js";
import { Placements, result } from "../patterns/placements.js";
import { readFlatVest } from "../patterns/flatVest.js";
import type { Gauge, Printed, YokeResult } from "../types.js";

interface FlatPieceModel {
    shoulder: number;
    neck: number;
    centre: number;
    armhole: number;
    deep: number;
    underarm: number;
    neckStraight: number;
    neckShaping: number;
    armShaping: number;
    armStraight: number;
}

interface SizeList {
    start: number;
    end: number;
    values: (Printed | undefined)[];
}

interface StitchRange {
    start: number;
    end: number;
    low: Printed[];
    high: Printed[];
}

function flatCounts(v: FlatPieceModel) {
    const backNeck = v.centre + 2 * v.neck;
    const castOn = 2 * v.shoulder + backNeck;
    const after = castOn + 2 * v.armhole + 4 * v.deep;
    const body = 2 * (after + v.underarm);
    const neckband = backNeck + 2 * v.neckStraight + 2 * v.neckShaping + v.centre;
    const armband = v.underarm + 2 * v.armShaping + 2 * v.armStraight;
    return {
        backNeck, castOn, after, front: v.shoulder + v.neck, body, half: v.underarm / 2,
        hemSetup: body / 2 - 2, hemHalf: body / 2 - 1,
        neckband, neckbandLow: neckband - 2, armband, armbandLow: armband - 2,
    };
}

function rescaleFlatPieces(old: FlatPieceModel, pattern: Gauge, knitter: Gauge): FlatPieceModel | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.rows > 0 && gauge.sts <= 200 && gauge.rows <= 200)) return null;
    const wider = (count: number, less = 0) => (count * knitter.sts - less * pattern.sts) / pattern.sts;
    const deeper = (rows: number) => rows * knitter.rows / pattern.rows;
    const was = flatCounts(old);
    const neck = Math.max(1, Math.round(deeper(old.neck)));
    const centre = Math.max(2, 2 * Math.round(wider(was.backNeck, 2 * neck) / 2));
    const backNeck = centre + 2 * neck;
    const shoulder = Math.max(1, Math.round(wider(was.castOn, backNeck) / 2));
    let armhole: number;
    let deep = 0;
    if (!old.deep) armhole = Math.max(1, Math.round(wider(old.armhole)));
    else {
        const wide = Math.round(wider(old.armhole + 2 * old.deep));
        const high = Math.round(deeper(old.armhole + old.deep));
        deep = wide - high;
        armhole = 2 * high - wide;
        if (deep < 1 || armhole < 1) {
            deep = Math.max(1, Math.min(deep, Math.floor((wide - 1) / 2)));
            armhole = Math.max(1, wide - 2 * deep);
        }
    }
    const after = 2 * shoulder + backNeck + 2 * armhole + 4 * deep;
    let underarm = 2;
    let bestError = Infinity;
    for (let u = 2; u <= 2 * Math.ceil(wider(old.underarm)) + 2 * old.underarm + 2; u += 2) {
        const error = Math.abs(2 * (after + u) * pattern.sts - was.body * knitter.sts)
            + Math.abs(u * pattern.sts - old.underarm * knitter.sts);
        if (error < bestError) [underarm, bestError] = [u, error];
    }
    const along = (printed: number, rows: number, printedRows: number) =>
        Math.max(1, Math.round(printed * rows * pattern.rows * knitter.sts / (printedRows * knitter.rows * pattern.sts)));
    return {
        shoulder, neck, centre, armhole, deep, underarm,
        neckStraight: Math.max(1, Math.round(wider(old.neckStraight))),
        neckShaping: along(old.neckShaping, neck, old.neck),
        armShaping: along(old.armShaping, armhole + deep, old.armhole + old.deep),
        armStraight: Math.max(1, Math.round(wider(old.armStraight))),
    };
}

function sizeLists(context: MatchContext): SizeList[] {
    if (!context.resolved) return [];
    const groups = new Map<number, { end: number; length: number; slots: Map<number, number> }>();
    for (const [offset, slot] of context.slots) {
        if (slot.length !== context.resolved.totalSizes) continue;
        const group = groups.get(slot.listStart) ?? { end: slot.listEnd, length: slot.length, slots: new Map<number, number>() };
        group.slots.set(slot.slot, offset);
        groups.set(slot.listStart, group);
    }
    const lists: SizeList[] = [];
    for (const [start, group] of groups) {
        const raw = context.patternText.slice(start, group.end);
        if (/\d+-\d+/.test(raw)) continue;
        const tokens = [...raw.matchAll(/\d+|[-–]|X(?![A-Za-z])/gi)];
        if (tokens.length !== group.length) continue;
        const values = tokens.map((token, i) => {
            if (!/^\d+$/.test(token[0]!)) return undefined;
            const offset = start + token.index;
            if (group.slots.get(i + 1) !== offset) return undefined;
            return { value: Number(token[0]), offset };
        });
        if (values.every((value, i) => value || !group.slots.has(i + 1))) {
            lists.push({ start, end: group.end, values });
        }
    }
    return lists.sort((a, b) => a.start - b.start);
}

function inRange(lists: SizeList[], from: number, to: number): SizeList[] {
    return lists.filter(list => list.start >= from && list.start < to);
}

function textBefore(context: MatchContext, list: SizeList): string {
    return context.patternText.slice(Math.max(0, list.start - 100), list.start);
}

function textAfter(context: MatchContext, list: SizeList): string {
    return context.patternText.slice(list.end, list.end + 80);
}

function isLength(context: MatchContext, list: SizeList): boolean {
    return /^\s*\)?\s*(?:cm|mm)\b/i.test(textAfter(context, list));
}

function ranges(context: MatchContext, from: number, to: number): StitchRange[] {
    const sizes = context.resolved!.totalSizes;
    const source = String.raw`((?:\d+-\d+[\s,()]+){${sizes - 1}}\d+-\d+\)?)\s+(?:sts?|stitches)\s+total\b`;
    const regex = new RegExp(source, "dgi");
    regex.lastIndex = from;
    const found: StitchRange[] = [];
    for (let match = regex.exec(context.patternText); match && match.index < to; match = regex.exec(context.patternText)) {
        const group = match.indices![1]!;
        const parts = [...match[1]!.matchAll(/(\d+)-(\d+)/g)];
        if (parts.length !== sizes) continue;
        found.push({
            start: match.index,
            end: match.index + match[0].length,
            low: parts.map(part => ({ value: Number(part[1]), offset: group[0] + part.index })),
            high: parts.map(part => ({ value: Number(part[2]), offset: group[0] + part.index + part[1]!.length + 1 })),
        });
    }
    return found;
}

function addCount(placements: Placements, list: SizeList, position: number, expected: number, to: number, isTimes = false): void {
    const printed = list.values[position - 1];
    if (isTimes) placements.addTimes(printed, expected, to);
    else placements.add(printed, expected, to);
}

function readGeneralFlatPieces(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!context.resolved || !pattern.sts || !pattern.rows || !knitter.sts || !knitter.rows) return null;
    const text = context.patternText;
    const lists = sizeLists(context);
    const leftHeading = /\bleft\s+front\b/i.exec(text);
    if (!leftHeading) return null;
    const leftStart = leftHeading.index;
    const rightBase = leftStart + leftHeading[0].length;
    const rightMatch = /\bright\s+front\b/i.exec(text.slice(rightBase));
    if (!rightMatch) return null;
    const rightStart = rightBase + rightMatch.index;
    const splitBase = rightStart + rightMatch[0].length;
    const splitMatch = /\bsplit\s+hem\b/i.exec(text.slice(splitBase));
    if (!splitMatch) return null;
    const splitStart = splitBase + splitMatch.index;
    const neckBase = splitStart + splitMatch[0].length;
    const neckMatch = /\b(?:back\s+neck|neckband)\b/i.exec(text.slice(neckBase));
    if (!neckMatch) return null;
    const neckStart = neckBase + neckMatch.index;
    const armBase = neckStart + neckMatch[0].length;
    const armMatch = /\barmbands?\b/i.exec(text.slice(armBase));
    if (!armMatch) return null;
    const armStart = armBase + armMatch.index;

    const castOn = inRange(lists, 0, leftStart).find(list => /\bcast\s+on\b/i.test(textBefore(context, list))
        && /\b(?:sts?|stitches)\b/i.test(textAfter(context, list)));
    if (!castOn) return null;
    const backLists = inRange(lists, castOn.end, leftStart).filter(list => !isLength(context, list));
    const backTimes = backLists.filter(list => /\b(?:more\s+)?times\b/i.test(textAfter(context, list)));
    const backAfter = backLists.find(list => /\bback\s+stitches?\s+after\s+shaping\b/i.test(textAfter(context, list)));
    if (backTimes.length !== 2 || !backAfter) return null;

    const leftLists = inRange(lists, leftStart, rightStart).filter(list => !isLength(context, list));
    const rightEndMatch = /\bstitches\s+for\s+right\s+front\b/i.exec(text.slice(rightStart, splitStart));
    if (!rightEndMatch) return null;
    const rightEnd = rightStart + rightEndMatch.index + rightEndMatch[0].length;
    const rightLists = inRange(lists, rightStart, rightEnd).filter(list => !isLength(context, list));
    if (leftLists.length !== 4 || rightLists.length !== 3) return null;
    const totalFront = inRange(lists, rightStart, splitStart).find(list => /\btotal\s+front\s+stitches\b/i.test(textAfter(context, list)));
    if (!totalFront) return null;
    const centreCandidates = inRange(lists, rightStart, totalFront.start);
    const centre = centreCandidates.find(list => /\bcast\s+on\b/i.test(textBefore(context, list)));
    const frontAfter = inRange(lists, totalFront.end, splitStart).find(list => /\bfront\s+stitches?\s+after\s+shaping\b/i.test(textAfter(context, list)));
    const bodyTotal = inRange(lists, frontAfter?.end ?? totalFront.end, splitStart).find(list => /\btotal\s+body\s+stitches\b/i.test(textAfter(context, list)));
    if (!centre || !frontAfter || !bodyTotal) return null;
    const frontTimes = inRange(lists, totalFront.end, frontAfter.start).filter(list => /\b(?:more\s+)?times\b/i.test(textAfter(context, list)));
    if (frontTimes.length !== 2) return null;
    const underarms = inRange(lists, frontAfter.end, bodyTotal.start).filter(list => /\bcast\s+on\b/i.test(textBefore(context, list))
        && /\b(?:sts?|stitches)\b/i.test(textAfter(context, list)));
    if (underarms.length !== 3) return null;

    const hemLists = inRange(lists, splitStart, neckStart).filter(list => !isLength(context, list));
    const neckLists = inRange(lists, neckStart, armStart).filter(list => !isLength(context, list));
    const armLists = inRange(lists, armStart, text.length).filter(list => !isLength(context, list));
    const neckRanges = ranges(context, neckStart, armStart)[0];
    const armRanges = ranges(context, armStart, text.length)[0];
    if (hemLists.length !== 2 || neckLists.length !== 6 || armLists.length !== 5 || !neckRanges || !armRanges) return null;

    const roles = [
        castOn, ...backTimes, backAfter, ...leftLists, ...rightLists, centre, totalFront,
        ...frontTimes, frontAfter, ...underarms, bodyTotal, ...hemLists, ...neckLists, ...armLists,
    ];
    const used = new Set(roles.map(list => list.start));
    const start = castOn.start;
    const end = armRanges.end;
    const rangeStarts = [neckRanges.start, armRanges.start];
    for (const list of inRange(lists, start, end)) {
        if (used.has(list.start) || isLength(context, list) || rangeStarts.some(rangeStart => Math.abs(list.start - rangeStart) < 20)) continue;
        return null;
    }

    const models: FlatPieceModel[] = [];
    for (let i = 0; i < context.resolved.totalSizes; i++) {
        const backRepeat = backTimes[0]!.values[i]?.value;
        const deepMore = backTimes[1]!.values[i]?.value;
        const frontRepeat = frontTimes[0]!.values[i]?.value;
        const frontDeepMore = frontTimes[1]!.values[i]?.value;
        const shoulder = leftLists[1]!.values[i]?.value;
        const neckMore = leftLists[2]!.values[i]?.value;
        const centreCastOn = centre.values[i]?.value;
        const underarm = underarms[0]!.values[i]?.value;
        const model: FlatPieceModel = {
            shoulder: shoulder ?? 0,
            neck: neckMore === undefined ? 0 : neckMore + 1,
            centre: centreCastOn ?? 0,
            armhole: backRepeat === undefined ? 0 : backRepeat + 1,
            deep: deepMore === undefined ? 0 : deepMore + 1,
            underarm: underarm ?? 0,
            neckStraight: neckLists[1]!.values[i]?.value ?? 0,
            neckShaping: neckLists[2]!.values[i]?.value ?? 0,
            armShaping: armLists[1]!.values[i]?.value ?? 0,
            armStraight: armLists[2]!.values[i]?.value ?? 0,
        };
        const counts = flatCounts(model);
        const noDeep = deepMore === undefined;
        if (shoulder === undefined || neckMore === undefined || centreCastOn === undefined || backRepeat === undefined || underarm === undefined
            || frontRepeat !== backRepeat || frontDeepMore !== deepMore
            || leftLists[0]!.values[i]?.value !== shoulder
            || leftLists[3]!.values[i]?.value !== counts.front
            || rightLists[0]!.values[i]?.value !== shoulder
            || rightLists[1]!.values[i]?.value !== neckMore
            || rightLists[2]!.values[i]?.value !== counts.front
            || backAfter.values[i]?.value !== counts.after
            || underarms[1]!.values[i]?.value !== counts.half
            || underarms[2]!.values[i]?.value !== counts.half
            || bodyTotal.values[i]?.value !== counts.body
            || hemLists[0]!.values[i]?.value !== counts.hemSetup
            || hemLists[1]!.values[i]?.value !== counts.hemHalf
            || castOn.values[i]?.value !== counts.castOn
            || totalFront.values[i]?.value !== counts.castOn
            || neckLists[0]!.values[i]?.value !== counts.backNeck
            || neckLists[3]!.values[i]?.value !== model.centre
            || neckLists[4]!.values[i]?.value !== model.neckShaping
            || neckLists[5]!.values[i]?.value !== model.neckStraight
            || neckRanges.low[i]?.value !== counts.neckbandLow
            || neckRanges.high[i]?.value !== counts.neckband
            || armLists[0]!.values[i]?.value !== model.underarm
            || armLists[3]!.values[i]?.value !== model.armStraight
            || armLists[4]!.values[i]?.value !== model.armShaping
            || armRanges.low[i]?.value !== counts.armbandLow
            || armRanges.high[i]?.value !== counts.armband
            || (noDeep && frontDeepMore !== undefined)) {
            return null;
        }
        models.push(model);
    }

    const old = models[context.resolved.position - 1];
    if (!old) return null;
    const fresh = rescaleFlatPieces(old, pattern, knitter);
    if (!fresh) return null;
    const was = flatCounts(old);
    const now = flatCounts(fresh);
    const placements = new Placements();
    const add = (list: SizeList, expected: number, to: number, times = false) => addCount(placements, list, context.resolved!.position, expected, to, times);
    add(castOn, was.castOn, now.castOn);
    add(backTimes[0]!, old.armhole - 1, fresh.armhole - 1, true);
    if (old.deep) add(backTimes[1]!, old.deep - 1, fresh.deep - 1, true);
    add(backAfter, was.after, now.after);
    add(leftLists[0]!, old.shoulder, fresh.shoulder);
    add(leftLists[1]!, old.shoulder, fresh.shoulder);
    add(leftLists[2]!, old.neck - 1, fresh.neck - 1, true);
    add(leftLists[3]!, was.front, now.front);
    add(rightLists[0]!, old.shoulder, fresh.shoulder);
    add(rightLists[1]!, old.neck - 1, fresh.neck - 1, true);
    add(rightLists[2]!, was.front, now.front);
    add(centre, old.centre, fresh.centre);
    add(totalFront, was.castOn, now.castOn);
    add(frontTimes[0]!, old.armhole - 1, fresh.armhole - 1, true);
    if (old.deep) add(frontTimes[1]!, old.deep - 1, fresh.deep - 1, true);
    add(frontAfter, was.after, now.after);
    add(underarms[0]!, old.underarm, fresh.underarm);
    add(underarms[1]!, was.half, now.half);
    add(underarms[2]!, was.half, now.half);
    add(bodyTotal, was.body, now.body);
    add(hemLists[0]!, was.hemSetup, now.hemSetup);
    add(hemLists[1]!, was.hemHalf, now.hemHalf);
    add(neckLists[0]!, was.backNeck, now.backNeck);
    add(neckLists[1]!, old.neckStraight, fresh.neckStraight);
    add(neckLists[2]!, old.neckShaping, fresh.neckShaping);
    add(neckLists[3]!, old.centre, fresh.centre);
    add(neckLists[4]!, old.neckShaping, fresh.neckShaping);
    add(neckLists[5]!, old.neckStraight, fresh.neckStraight);
    placements.add(neckRanges.low[context.resolved.position - 1], was.neckbandLow, now.neckbandLow);
    placements.add(neckRanges.high[context.resolved.position - 1], was.neckband, now.neckband);
    add(armLists[0]!, old.underarm, fresh.underarm);
    add(armLists[1]!, old.armShaping, fresh.armShaping);
    add(armLists[2]!, old.armStraight, fresh.armStraight);
    add(armLists[3]!, old.armStraight, fresh.armStraight);
    add(armLists[4]!, old.armShaping, fresh.armShaping);
    placements.add(armRanges.low[context.resolved.position - 1], was.armbandLow, now.armbandLow);
    placements.add(armRanges.high[context.resolved.position - 1], was.armband, now.armband);
    const placed = result(placements, [
        [was.castOn, now.castOn], [was.after, now.after], [was.front, now.front], [was.body, now.body], [was.hemHalf, now.hemHalf],
    ]);
    return placed && { ...placed, settled: [{ start, end }], countsWithin: { start, end } };
}

export function readFlatPieces(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!context.resolved) return null;
    return readGeneralFlatPieces(context, pattern, knitter)
        ?? readFlatVest(context, pattern, knitter);
}
