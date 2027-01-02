import { fullSizeLists, isStitchCount, type SizeList } from "./links.js";
import { isClaimed, type MatchContext } from "./matchRules.js";
import { isRatio } from "./rescale.js";
import type { PartsGiven } from "./saidIncreases.js";

// Stitches cast on under both arms, after a list of part counts:
//   "Now: front 54 (58, 62) sts, sleeve 40 (42, 44) sts, back 54 (58, 62) sts,
//   sleeve 40 (42, 44) sts. ... cast on 10 (12, 14) sts under each sleeve. ...
//   a total of 128 (140, 152) sts." And later "a total of 50 (54, 58) sts" for
//   the sleeve, with the underarm picked up again.
// The body is the front and back and two underarms, and the sleeve its own
// stitches and one. Where that holds in every size, the underarm is the one
// that brings them nearest to their new size, and they follow from it.
// Raglan stitches in the part list ("2 raglan sts") stay as they are: the body
// takes all of them, or half with a share for each sleeve, or none. In a rib,
// totals that are whole repeats in every size stay whole repeats.
// underarm.ts works out the splits it can read before the part lists are
// settled, and claims their numbers. These are the ones it can't.

const FEWEST_SIZES = 3;
// How far after the parts the body's total can be, and the sleeve's.
const BODY_REACH = 2500;
const SLEEVE_REACH = 5000;
// The rest of a list cut in two by the foot of a page.
const PAGE_FOOT = 300;
// Stitches a part can be from its new size and still be right as printed.
const MISSED_BY = 2;
const CAST_ON_BEFORE = /(?:\bCO|\bcast\s+on)\s+(?:another\s+)?$/i;
const PICK_BEFORE = /\bpick\s*up(?:\s+and\s+(?:knit|k))?(?:\s+the(?:\s+same)?)?\s+$/i;
const TOTAL_BEFORE = /\btotal\s+of\s+$/i;
const RIB = /\bk(\d+)\s*,\s*p(\d+)\b/gi;
const HALF_COUNT = /^[\s)\]]*(?:(?:front|back|body)\s+)?(?:sts|stitches)\b/i;
const DECREASED = /\b(\d+)\s+(?:sts|stitches)\s+decreased\b/gi;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

// The new value for each number, by where the knitter's is printed. The
// arguments are saidIncreaseFixes()'s, and `settled` gets every number worked
// out, also those that stay the same.
export function underarmTotalFixes(context: MatchContext, runs: PartsGiven[], stamped: Map<number, number>, others: Map<number, number>, ratio: { sts: number }, settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text, slots } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES || !isRatio(ratio.sts)) return fixes;
    const mine = resolved.position - 1;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null)) as Array<Omit<SizeList, "values"> & { values: number[] }>;
    const latest = (list: SizeList) => others.get(list.own) ?? stamped.get(list.own) ?? list.values[mine]!;
    const before = (at: number) => text.slice(Math.max(0, at - 40), at);
    const free = (list: SizeList) => !isClaimed(context, list.own);
    const varies = (list: SizeList) => new Set(list.values).size > 1;
    const scaled = (list: SizeList) => list.values[mine]! * ratio.sts;

    const inOrder = [...runs].sort((a, b) => a.start - b.start);
    for (const [i, run] of inOrder.entries()) {
        const raglan = run.numbers.filter(n => n.fixed && n.parts.join() === "raglan").reduce((total, n) => total + n.value * n.weight, 0);
        const parts = run.numbers.filter(n => !(n.fixed && n.parts.join() === "raglan")).map(n => {
            const list = all.find(l => l.own === n.offset);
            return list && n.parts.length === 1 && n.weight === 1 && !n.fixed ? { list, part: n.parts[0]! } : null;
        });
        if (!parts.every(p => p !== null)) continue;
        const sleeves = parts.filter(p => p.part === "sleeve").map(p => p.list);
        const across = parts.filter(p => p.part === "front" || p.part === "back").map(p => p.list);
        if (sleeves.length !== 2 || !across.length || sleeves.length + across.length !== parts.length) continue;
        if (sleeves[0]!.values.join() !== sleeves[1]!.values.join() || latest(sleeves[0]!) !== latest(sleeves[1]!)) continue;

        // Parts still as printed that should have moved were missed: the underarm
        // can't make up for them.
        const isMissed = (list: SizeList) => !others.has(list.own) && !stamped.has(list.own) && Math.abs(scaled(list) - list.values[mine]!) > MISSED_BY;
        if ([...across, ...sleeves].some(isMissed)) continue;

        // Up to the next part list.
        const until = Math.min(run.end + BODY_REACH, inOrder[i + 1]?.start ?? Infinity);
        const after = all.filter(list => list.start > run.end && list.start < until && free(list) && varies(list) && isStitchCount(text, list));
        const castOns = after.filter(list => CAST_ON_BEFORE.test(before(list.start)));
        const castOn = castOns[0];
        if (castOns.length !== 1 || !castOn) continue;
        // The raglan stitches the body takes.
        const bodiesWith = (taken: number) => after.filter(list => list.start > castOn.end && list.values.every((v, s) => v === sum(across.map(a => a.values[s]!)) + taken + 2 * castOn.values[s]!));
        const taken = [...new Set([0, raglan / 2, raglan])].find(n => bodiesWith(n).length);
        if (taken === undefined) continue;
        const bodies = bodiesWith(taken), body = bodies[0]!, perSleeve = (raglan - taken) / 2;
        const later = all.filter(list => list.start > body.end && list.start - run.end <= SLEEVE_REACH && free(list) && isStitchCount(text, list));
        // Wherever it's given, as the body's is.
        const sleeveTotals = later.filter(list => list.values.every((v, s) => v === sleeves[0]!.values[s]! + perSleeve + castOn.values[s]!)), sleeve = sleeveTotals[0];

        const bodyOf = (underarm: number) => sum(across.map(latest)) + taken + 2 * underarm;
        const sleeveOf = (underarm: number) => latest(sleeves[0]!) + perSleeve + underarm;
        const off = (underarm: number) => 2 * (underarm - scaled(castOn)) ** 2 + (bodyOf(underarm) - scaled(body)) ** 2 + (sleeve ? (sleeveOf(underarm) - scaled(sleeve)) ** 2 : 0);
        // One that's even in every size has a middle, and keeps it.
        const step = castOn.values.every(v => v % 2 === 0) ? 2 : 1;
        const ribs = new Set([...text.slice(run.end, (sleeve ?? body).end).matchAll(RIB)].map(m => Number(m[1]) + Number(m[2])));
        const rib = ribs.size === 1 ? [...ribs][0]! : 1;
        const inRib = (list: SizeList | undefined, make: (underarm: number) => number) => (underarm: number) =>
            rib < 2 || !list || list.values.some(v => v! % rib !== 0) || make(underarm) % rib === 0;
        const ribbed = [inRib(body, bodyOf), inRib(sleeve, sleeveOf)];
        const choices: number[] = [];
        for (let underarm = step; underarm <= 2 * scaled(castOn) + step; underarm += step) choices.push(underarm);
        const whole = choices.filter(underarm => ribbed.every(fits => fits(underarm)));
        // With the parts as they are, there may be none.
        const best = (whole.length ? whole : choices).reduce((a, b) => off(b) < off(a) ? b : a);

        fixes.set(castOn.own, best);
        for (const list of bodies) fixes.set(list.own, bodyOf(best));
        // "Divide the stitches in half and place 79 (84) front stitches ...".
        const halves = all.filter(list => list.start > body.end && list.start - run.end <= SLEEVE_REACH && free(list) && HALF_COUNT.test(text.slice(list.end, list.end + 30))
            && /\bhalf\b/i.test(text.slice(body.end, list.start)) && list.values.every((v, s) => 2 * v === body.values[s]!));
        if (bodyOf(best) % 2 === 0) for (const list of halves) fixes.set(list.own, bodyOf(best) / 2);
        for (const at of pickedUp(castOn)) fixes.set(at, best);
        if (!sleeve) continue;
        for (const list of sleeveTotals) fixes.set(list.own, sleeveOf(best));

        // "2 sts decreased" each time, down to the next total: still a whole
        // number of times, or one fewer where two are as near.
        const end = later.find(list => list.start > sleeve.end && !sleeveTotals.includes(list) && TOTAL_BEFORE.test(before(list.start)));
        if (!end) continue;
        const said = new Set([...text.slice(sleeve.end, end.start).matchAll(DECREASED)].map(m => Number(m[1])));
        const each = [...said][0];
        if (said.size !== 1 || !each || !sleeve.values.every((v, s) => v > end.values[s]! && (v - end.values[s]!) % each === 0)) continue;
        const times = Math.ceil((sleeveOf(best) - scaled(end)) / each - 0.5);
        if (times > 0 && sleeveOf(best) - each * times > 0) fixes.set(end.own, sleeveOf(best) - each * times);
    }
    for (const offset of fixes.keys()) settled?.add(offset);
    // Only what changes.
    for (const [offset, to] of fixes) {
        const printed = Number(/^\d+/.exec(text.slice(offset))![0]);
        if (printed === to && (stamped.get(offset) ?? to) === to) fixes.delete(offset);
    }
    return fixes;

    // Where the cast-on is picked up again, by where the knitter's number is:
    // the same list, or as much of it as comes before the foot of the page.
    function pickedUp(castOn: SizeList): number[] {
        const starts = new Set([...slots.values()].map(slot => slot.listStart).filter(at => at > castOn.end && at - castOn.end <= SLEEVE_REACH && PICK_BEFORE.test(before(at))));
        return [...starts].flatMap(at => {
            const listed = [...slots].filter(([, slot]) => slot.listStart === at).sort(([a], [b]) => a - b);
            if (listed.length < FEWEST_SIZES || !listed.every(([offset], s) => Number(/^\d+/.exec(text.slice(offset))?.[0]) === castOn.values[s])) return [];
            let found = listed.map(([offset]) => offset);
            const end = listed[0]![1].listEnd, rest = castOn.values.slice(listed.length);
            if (rest.length) {
                const match = new RegExp(String.raw`(?<![\d.])[\s([]*${rest.map(v => `(${v})`).join(String.raw`[\s()[\],]+`)}[\s)\]]*(?:sts|stitches)\b`, "d").exec(text.slice(end, end + PAGE_FOOT));
                if (!match) return [];
                found = [...found, ...match.indices!.slice(1).map(span => end + span![0])];
            }
            return isClaimed(context, found[mine]!) ? [] : [found[mine]!];
        });
    }
}
