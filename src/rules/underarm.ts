import { isClaimed, isKnittersSlot, type MatchContext } from "./matchRules.js";
import type { Gauge, PlacedCount } from "../patterns/placements.js";
import type { Range, SectionCounts as Section } from "../types.js";
import { findPartLists, type Run } from "./partCounts.js";
import { rescaleCount } from "./rescale.js";

// Where a top-down sweater splits into body and sleeves, the sleeves go on hold
// and new stitches are cast on under each arm; later the sleeves pick those
// stitches up again:
//   "place Sleeve sts on holder, CO 14 sts for underarm, knit across Front sts,
//   place next Sleeve sts on holder, CO 14 sts for underarm, work across
//   remaining Back sts —224 sts remain for Body" ... "pick up and knit 7 sts in
//   underarm, work across Sleeve sts, then pick up and knit 7 more sts in
//   underarm—76 sts"
// These numbers depend on each other: the body is the yoke less the sleeves,
// plus the underarms (320 - 2 x 62 + 2 x 14 = 224), and the sleeve is its held
// stitches plus those picked up (62 + 7 + 7 = 76). Rescaled one at a time they
// no longer add up, so they're worked out together here, after the shaping,
// once the yoke's end is known. Only numbers that add up as printed are read.

interface Num {
    offset: number;
    value: number;
    listStart: number;
    listEnd: number;
}

// Putting the sleeve stitches aside: "place next 41 sleeve stitches on waste
// yarn", "place Sleeve sts on holder", "place next 72 sts on hold".
// Long enough for a size list, not to run on into another step.
const HOLD = /\b(?:place|put|slip|move|transfer)\b(?:(?!\b(?:CO|cast\s+on|knit|purl|work|marker|PM|BOR)\b)[^.;:]){0,160}?\b(?:on|onto)\s+(?:a\s+|the\s+)?(?:(?:stitch|st)\s+)?(?:hold(?:er)?|waste|scrap)\b/gi;
// "CO 14", "cast on 4", "CO another 10".
const CAST_ON_BEFORE = /(?:\bCO|\bcast\s+on)\s+(?:another\s+|an?\s+additional\s+)?$/i;
// "knit 108 sts", "knit remaining 64 back stitches"; not "k3", a raglan line.
const KNIT_BEFORE = /\b(?:knit|k)\s+(?:the\s+)?(?:remaining\s+|next\s+)?$/i;
// "pick up and knit 7", "pick up remaining 2", "Pick up and k 3".
const PICK_BEFORE = /\bpick\s*up(?:\s+and\s+(?:knit|k))?\s+(?:remaining\s+)?$/i;
// "1 extra st in the corner": as many at any gauge.
const EXTRA_AFTER = /^[\s)\]]*extra\b/i;
// The held sleeve stitches again: "Place 41 held sleeve stitches", "62 sts of
// one Sleeve", "knit 44 sts from holder", "Put 60 sleeve sts from stitch holder".
const HELD_AFTER = /^[\s)\]]*(?:(?:held\s+)?(?:(?:left|right)\s+)?sleeve\s+(?:sts?|stitches)|(?:sts?|stitches)\s+(?:of\s+one\s+sleeve|from\s+(?:the\s+)?(?:stitch\s+)?holder)|held\s+(?:(?:sleeve\s+)?(?:sts?|stitches)))/i;
const STS_AFTER = /^[\s)\]]*(?:sts?\b|stitches\b|sleeve\s+sts\b|body\s+sts\b)/i;
// Not a new step: "CO 5 sts, PM FOR BOR, CO 6 sts" is one underarm in two.
const ANOTHER_STEP = /\b(?:knit|k|work|purl|p)\b|[.;]/i;
// Worked on as many stitches as the body by chance, not part of it.
const NOT_BODY = /\b(?:sleeves?|neck(?:band|line)?|collar|band)\b/i;
const ROUND_REACH = 500;
const AFTER_REACH = 250;
const SLEEVE_OPENING = 450;
// How far from its own new count a part may move to make the others add up.
const MOST_OFF = 2;

function numbersIn(context: MatchContext, from: number, to: number): Num[] {
    const { patternText, slots } = context;
    const found: Num[] = [];
    const re = /(?<![\d.])\d+(?!\d|\.\d)/g;
    re.lastIndex = Math.max(0, from);
    for (let m = re.exec(patternText); m && m.index < to; m = re.exec(patternText)) {
        const slot = slots.get(m.index);
        // In a list for only some sizes too, as the part lists are read.
        if (slot && !isKnittersSlot(context, slot)) continue;
        found.push({ offset: m.index, value: Number(m[0]), listStart: slot?.listStart ?? m.index, listEnd: slot?.listEnd ?? m.index + m[0].length });
    }
    return found;
}

const before = (text: string, n: Num, reach = 40) => text.slice(Math.max(0, n.listStart - reach), n.listStart);
const after = (text: string, n: Num, reach = 40) => text.slice(n.listEnd, n.listEnd + reach);

// `total` shared the way `values` are, the larger shares first: 7 + 7 as 15
// is 8 + 7.
export function shareLike(values: number[], total: number): number[] | null {
    const sum = values.reduce((a, b) => a + b, 0);
    if (!(sum > 0) || total < values.length) return null;
    const exact = values.map(v => v * total / sum);
    const shares = exact.map(Math.floor);
    let left = total - shares.reduce((a, b) => a + b, 0);
    const order = exact.map((e, i) => i).sort((a, b) => (exact[b]! - shares[b]!) - (exact[a]! - shares[a]!) || a - b);
    for (const i of order) if (left-- > 0) shares[i]!++;
    return shares.some(s => s < 1) ? null : shares;
}

interface Round {
    start: number;
    holds: number;
    held: Num[];
    // Cast-ons, in the groups they're worked in: "CO 5 sts, PM FOR BOR, CO 6 sts".
    castOns: Num[][];
    knits: Num[];
}

function findRounds(context: MatchContext, ranges: Map<number, Range>): Round[] {
    const text = context.patternText;
    const holds = [...text.matchAll(HOLD)].filter(m => /sleeve/i.test(m[0]) || /\d/.test(m[0]));
    const rounds: Round[] = [];
    let i = 0;
    while (i < holds.length) {
        let j = i;
        while (j + 1 < holds.length && holds[j + 1]!.index - holds[j]!.index <= ROUND_REACH) j++;
        // Where some say how many, the ones before them describe the round
        // ("You will now place the sleeve sts on hold").
        const inOne = (h: RegExpExecArray | RegExpMatchArray, n: Num) => n.offset >= h.index! && n.offset < h.index! + h[0].length;
        let cluster = holds.slice(i, j + 1);
        const counted = cluster.filter(h => numbersIn(context, h.index!, h.index! + h[0].length).length > 0);
        if (counted.length) cluster = cluster.slice(cluster.indexOf(counted[0]!));
        const start = cluster[0]!.index!, lastHold = cluster.at(-1)!.index! + cluster.at(-1)![0].length;
        const numbers = numbersIn(context, start, lastHold + AFTER_REACH);
        const inHold = (n: Num) => cluster.some(h => inOne(h, n));
        // Cast on in the round, not in the section after it.
        const nextSection = Math.min(...[...ranges.values()].map(r => r.start).filter(at => at > lastHold));
        const castOns = numbers.filter(n => n.offset < nextSection && CAST_ON_BEFORE.test(before(text, n)));
        const groups: Num[][] = [];
        for (const n of castOns) {
            const last = groups[groups.length - 1]?.at(-1);
            const between = last ? text.slice(last.listEnd, n.listStart) : "";
            if (last && !ANOTHER_STEP.test(between.replace(/\b(?:sts?|stitches)\b/gi, "")) && !holds.some(h => h.index >= last.listEnd && h.index < n.listStart)) groups[groups.length - 1]!.push(n);
            else groups.push([n]);
        }
        rounds.push({
            start, holds: cluster.length,
            held: numbers.filter(n => inHold(n)),
            castOns: groups,
            // Not "pick up and knit 2", "knit 2 tog", or the held sleeve.
            knits: numbers.filter(n => !inHold(n) && KNIT_BEFORE.test(before(text, n)) && !PICK_BEFORE.test(before(text, n)) && !/^[\s)\]]*(?:(?:held\s+)?sleeve|(?:sts?\s+|stitches\s+)?tog)/i.test(after(text, n))),
        });
        i = j + 1;
    }
    return rounds.filter(r => r.castOns.length > 0);
}

// `taken`: numbers only this module settles. `shared`: the held sleeve counts
// a part list is tied to, which rescalePartCounts() also stamps, to the same count.
export interface Underarms {
    placed: PlacedCount[];
    taken: Range[];
    shared: Range[];
}

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
const lcm = (a: number, b: number) => a / gcd(a, b) * b;
const sectionAt = (ranges: Map<number, Range>, offset: number) => [...ranges].find(([, r]) => r.start >= 0 && offset >= r.start && offset < r.end)?.[0];

// The underarm: the cast-on made more than once (any other, a neck closed
// at the same time, is rescaled on its own), with each group's total and all
// cast on. None where no one total is made most often.
function underarmOf(round: Round): { U: number; totals: number[]; CO: number } | undefined {
    const totals = round.castOns.map(g => sum(g.map(n => n.value)));
    const counts = new Map<number, number>();
    totals.forEach(t => counts.set(t, (counts.get(t) ?? 0) + 1));
    const most = Math.max(...counts.values());
    const commons = [...counts].filter(([, c]) => c === most);
    return commons.length === 1 ? { U: commons[0]![0], totals, CO: sum(totals) } : undefined;
}

// Counts after the round's last cast-on that could be the body's total, each
// with the round's parts knitted across before it.
function bodyTotals(context: MatchContext, round: Round, free: (n: Num) => boolean): Array<{ n: Num; knits: Num[] }> {
    const lastCastOn = round.castOns.at(-1)?.at(-1);
    if (!lastCastOn) return [];
    return numbersIn(context, lastCastOn.listEnd, lastCastOn.listEnd + AFTER_REACH)
        .filter(n => free(n) && !round.knits.some(k => k.offset < n.offset && !free(k)) && STS_AFTER.test(after(context.patternText, n, 20)))
        .map(n => ({ n, knits: round.knits.filter(k => k.offset < n.offset) }));
}

// Shaped sections whose end a split round knits across in equal parts ("knit
// 64 front stitches ... knit remaining 64 back stitches"), and how many parts:
// their end has to divide the same way at the new gauge, so the shaping is
// fitted to it. Only where the sleeves held don't change that (as many held
// as parts, or a multiple), and only for a round alignUnderarms() can work
// out: its numbers free, one underarm cast-on, and the body's total printed.
export function underarmEndMultiples(context: MatchContext, sections: Section[], ranges: Map<number, Range>, exclude?: Set<number>): Map<number, number> {
    const multiples = new Map<number, number>();
    const free = (n: Num) => !isClaimed(context, n.offset) && !exclude?.has(n.offset);
    for (const round of findRounds(context, ranges)) {
        const held = new Set(round.held.map(n => n.value));
        const values = round.knits.map(n => n.value);
        const parts = values.length;
        if (held.size !== 1 || parts < 2 || new Set(values).size !== 1 || round.holds % parts !== 0) continue;
        if (![...round.held, ...round.castOns.flat()].every(free)) continue;
        const underarm = underarmOf(round);
        if (!underarm) continue;
        const P = sum(values), H = [...held][0]!, nH = round.holds;
        const totals = bodyTotals(context, round, free);
        const at = sectionAt(ranges, round.start);
        for (const index of at === undefined ? [] : [at, at - 1]) {
            const s = sections[index];
            const T = Number(s?.stitch_count);
            if (!s?.shaping_phases?.length || T - nH * H !== P) continue;
            if (!totals.some(({ n, knits }) => n.value === T - nH * H + underarm.CO && sum(knits.map(k => k.value)) <= T - nH * H)) continue;
            multiples.set(index, lcm(multiples.get(index) ?? 1, parts));
        }
    }
    return multiples;
}

// `runs`: the part lists settlePartTotals() found. Where a list counts the
// stitches before the split, its sleeve part is held to the count chosen here,
// so rescalePartCounts() splits the rest of the list around it.
// `sleeveStart`: the count a sleeve's shaping starts from, if it was fitted
// from one, which can't move now.
export function alignUnderarms(context: MatchContext, sections: Section[], ranges: Map<number, Range>, pattern: Gauge, knitter: Gauge, runs: Run[], sleeveStart: (index: number) => number | undefined, exclude?: Set<number>): Underarms {
    const none = { placed: [], taken: [], shared: [] };
    if (!(pattern.sts > 0 && knitter.sts > 0)) return none;
    const text = context.patternText;
    const ratio = knitter.sts / pattern.sts;
    // Numbers an earlier round here has stamped are used up too.
    const used = new Set<number>();
    const free = (n: Num) => !isClaimed(context, n.offset) && !exclude?.has(n.offset) && !used.has(n.offset);
    const freeRuns = runs.filter(run => ![...run.numbers.map(n => n.offset), ...run.total ? [run.total.offset] : []].some(offset => isClaimed(context, offset)));
    const lists = findPartLists(context, sections, ranges, pattern, knitter, freeRuns);
    const multipleOf = (s: Section | undefined) => Number(s?.repeat_multiple ?? 1) || 1;
    const newCount = (s: Section, count: number) => s.new_stitch_count ?? rescaleCount(pattern.sts, knitter.sts, count, multipleOf(s), s.name ?? "", "stitches");
    const own = (count: number) => rescaleCount(pattern.sts, knitter.sts, count, 1, "", "stitches");
    const shaped = (s: Section | undefined) => !!s?.shaping_phases?.length;

    const placed: PlacedCount[] = [];
    const taken: Range[] = [];
    const shared: Range[] = [];
    const place = (n: Num, to: number, alsoParts = false) => {
        used.add(n.offset);
        if (to !== n.value) placed.push({ offset: n.offset, from: n.value, to });
        (alsoParts ? shared : taken).push({ start: n.listStart, end: n.listEnd });
    };

    for (const round of findRounds(context, ranges)) {
        const allNumbers = [...round.held, ...round.castOns.flat()];
        if (!allNumbers.every(free)) continue;
        // The sleeves' held count, printed or from the list before.
        const heldValues = new Set(round.held.map(n => n.value));
        if (heldValues.size > 1) continue;
        const list = [...lists].reverse().find(l => l.end <= round.start && l.key.split("+").includes("sleeve"));
        const listSleeve = list?.numbers.filter(n => !n.fixed && n.parts.length === 1 && n.parts[0] === "sleeve");
        const listH = listSleeve?.length && new Set(listSleeve.map(n => n.value)).size === 1 ? listSleeve[0]!.value : undefined;
        const H = heldValues.size === 1 ? [...heldValues][0]! : listH;
        if (H === undefined) continue;
        const nH = round.holds;

        const underarm = underarmOf(round);
        if (!underarm) continue;
        const { U, totals, CO } = underarm;
        const underarms = round.castOns.filter((_, k) => totals[k] === U);
        const others = round.castOns.filter((_, k) => totals[k] !== U);
        // In its pieces, or each piece on its own if too few to go round.
        const otherShares = others.map(g => shareLike(g.map(n => n.value), own(sum(g.map(n => n.value)))) ?? g.map(n => own(n.value)));
        const otherNew = otherShares.map(sum);

        // The body: what was on the needles, less the sleeves, plus the cast-ons.
        // A yoke with no shaping of its own can move with the rest, as far as
        // its stitch pattern allows.
        type Before = { T: number; newT: number; list?: typeof list; index?: number };
        const befores: Before[] = [];
        if (list && listH === H) befores.push({ T: list.total, newT: list.newTotal, list });
        const at = sectionAt(ranges, round.start);
        for (const index of at === undefined ? [] : [at, at - 1]) {
            const s = sections[index];
            if (s && Number(s.stitch_count) > 0) befores.push({ T: Number(s.stitch_count), newT: newCount(s, Number(s.stitch_count)), ...!shaped(s) && s.new_stitch_count === undefined ? { index } : {} });
        }
        // The body's parts knitted across on the way, up to its total.
        let body: { before: Before; B: Num; knits: Num[] } | undefined;
        for (const { n, knits } of bodyTotals(context, round, free)) {
            const before = befores.find(b => b.T - nH * H + CO === n.value && sum(knits.map(k => k.value)) <= b.T - nH * H);
            if (before) { body = { before, B: n, knits }; break; }
        }
        // Sections worked on the body's count, and whether one has its count
        // already: a shaped one after it, fitted from where it starts. Past
        // that shaping, a count like the body's is where the shaping ends.
        let bodyFixed: number | undefined;
        const bodySections: number[] = [];
        if (body) {
            const B = body.B.value;
            for (const [index, s] of sections.entries()) {
                const range = ranges.get(index);
                if (!range || range.start < round.start - 200 || NOT_BODY.test(s.name ?? "")) continue;
                if (!shaped(s) && Number(s.stitch_count) === B) {
                    bodySections.push(index);
                    if (s.new_stitch_count !== undefined) bodyFixed ??= s.new_stitch_count;
                } else if (shaped(s) && Number(s.shaping_phases![0]!.start_stitch_count) === B) {
                    bodyFixed ??= s.new_start_count ?? rescaleCount(pattern.sts, knitter.sts, B, multipleOf(s), s.name ?? "", "shaping-start");
                    break;
                }
            }
        }
        const bodyMultiple = bodySections.map(i => multipleOf(sections[i])).reduce((a, b) => Math.max(a, b), 1);

        // The sleeve: its held stitches and the underarm picked up again.
        const sleeveIndex = [...ranges].filter(([i, r]) => r.start > round.start && /sleeve/i.test(sections[i]?.name ?? "")).sort(([, a], [, b]) => a.start - b.start)[0]?.[0];
        const sleeveRange = sleeveIndex === undefined ? undefined : ranges.get(sleeveIndex)!;
        const opening = sleeveRange ? numbersIn(context, sleeveRange.start, Math.min(sleeveRange.start + SLEEVE_OPENING, sleeveRange.end)) : [];
        const picks: Num[] = [], extras: Num[] = [], heldAgain: Num[] = [];
        for (const n of opening) {
            if (PICK_BEFORE.test(before(text, n))) (EXTRA_AFTER.test(after(text, n)) ? extras : picks).push(n);
            else if (n.value === H && HELD_AFTER.test(after(text, n))) heldAgain.push(n);
        }
        const c = sum(picks.map(n => n.value)) - U;
        const S = H + sum(picks.map(n => n.value)) + sum(extras.map(n => n.value));
        // `settled`: the sleeve section's own count is fixed already.
        let sleeve: { total?: Num; fixed?: number; index?: number; settled?: boolean } | undefined;
        if (picks.length && Math.abs(c) <= MOST_OFF && [...picks, ...extras, ...heldAgain].every(free)) {
            const lastPick = [...picks, ...extras].sort((a, b) => a.offset - b.offset).at(-1)!;
            const total = numbersIn(context, lastPick.listEnd, lastPick.listEnd + 150).find(n => n.value === S && free(n) && STS_AFTER.test(after(text, n, 20)));
            const s = sections[sleeveIndex!]!;
            const startsThere = shaped(s) ? Number(s.shaping_phases![0]!.start_stitch_count) === S : Number(s.stitch_count) === S;
            if (total || startsThere) {
                sleeve = { ...total ? { total } : {}, ...startsThere ? { index: sleeveIndex! } : {} };
                // A shaped part right after it, from the sleeve's count, was
                // fitted from where it starts.
                const next = sections[sleeveIndex! + 1];
                const nextFrom = !shaped(s) && shaped(next) && Number(next!.shaping_phases![0]!.start_stitch_count) === S ? sleeveStart(sleeveIndex! + 1) ?? next!.new_start_count : undefined;
                const ownStart = startsThere ? sleeveStart(sleeveIndex!) ?? (shaped(s) ? s.new_start_count : s.new_stitch_count) : undefined;
                const fixed = ownStart ?? nextFrom;
                if (fixed !== undefined) sleeve.fixed = fixed;
                if (ownStart !== undefined) sleeve.settled = true;
            } else if (c === 0 && !numbersIn(context, lastPick.listEnd, lastPick.listEnd + 150).some(n => STS_AFTER.test(after(text, n, 20)) && n.value > S / 2)) {
                // No count given for the sleeve: the pick-ups still follow the
                // cast-on they're picked up from.
                sleeve = {};
            }
        }
        if (!body && !(sleeve && (sleeve.total || sleeve.index !== undefined))) continue;

        // The held count, the underarm and what follows from them, together
        // the nearest to their sizes at the new gauge.
        // A list before it with the same sleeves splits around the held count
        // chosen here, so its mentions agree.
        const pinned = list && listH === H ? list.run : undefined;
        const idealH = pinned ? list!.newValues.get(listSleeve![0]!.offset)! : H * ratio;
        const idealU = U * ratio;
        const castOnShares = (newU: number) => {
            const shares = round.castOns.map(g => sum(g.map(n => n.value)) === U ? shareLike(g.map(n => n.value), newU) : otherShares[others.indexOf(g)]!);
            return shares.every(x => x) ? shares as number[][] : null;
        };
        // The sections around the split on that count move together, and
        // only if none has its count already and no part list adds up to it.
        const alongside = body?.before.index === undefined ? [] : [at!, at! - 1].map(i => sections[i]).filter((s): s is Section => !!s && Number(s.stitch_count) === body!.before.T);
        const moving = alongside.every(s => !shaped(s) && s.new_stitch_count === undefined) && !lists.some(l => l.total === body?.before.T) ? alongside : [];
        const moveBy = moving.map(multipleOf).reduce(lcm, 1);
        const newTs = !body ? [0] : !moving.length ? [body.before.newT]
            : Array.from({ length: 2 * MOST_OFF * moveBy + 1 }, (_, k) => body.before.newT - MOST_OFF * moveBy + k).filter(t => (t - body.before.T) % moveBy === 0);
        const candidates: Array<{ newH: number; newU: number; newT: number; newB?: number; newS: number; knits: number[]; castOns: number[][]; picks: number[]; cost: number }> = [];
        for (const newT of newTs) for (let newH = Math.round(idealH) - MOST_OFF; newH <= Math.round(idealH) + MOST_OFF; newH++) {
            for (let newU = Math.round(idealU) - MOST_OFF; newU <= Math.round(idealU) + MOST_OFF; newU++) {
                if (newH < 1) continue;
                const coShares = castOnShares(newU);
                const pickShares = sleeve ? shareLike(picks.map(n => n.value), newU + c) : [];
                if (!coShares || !pickShares) continue;
                const newS = newH + newU + c + sum(extras.map(n => n.value));
                if (sleeve?.fixed !== undefined && newS !== sleeve.fixed) continue;
                let cost = nH * (newH - idealH) ** 2 + underarms.length * (newU - idealU) ** 2;
                if (sleeve && sleeve.fixed === undefined && (sleeve.total || sleeve.index !== undefined)) cost += (newS - S * ratio) ** 2;
                let newB: number | undefined;
                let knits: number[] = [];
                if (body) {
                    const P = body.before.T - nH * H, newP = newT - nH * newH;
                    if (moving.length) cost += (newT - body.before.T * ratio) ** 2;
                    newB = newP + underarms.length * newU + sum(otherNew);
                    if (bodyFixed !== undefined ? newB !== bodyFixed : (newB - body.B.value) % bodyMultiple !== 0) continue;
                    if (body.knits.length) {
                        // All the body's parts printed: they make it exactly,
                        // the same ones the same.
                        const values = body.knits.map(n => n.value);
                        const shares = sum(values) === P ? shareLike(values, newP) : values.map(v => Math.round(v * newP / P));
                        if (!shares || values.some((v, a) => values.some((w, b) => v === w && shares[a] !== shares[b]))) continue;
                        knits = shares;
                    }
                    if (bodyFixed === undefined) cost += (newB - body.B.value * ratio) ** 2;
                }
                candidates.push({ newH, newU, newT, ...newB !== undefined ? { newB } : {}, newS, knits, castOns: coShares, picks: pickShares, cost });
            }
        }
        candidates.sort((a, b) => a.cost - b.cost || b.newU - a.newU);
        const chosen = candidates.find(k => {
            if (!pinned) return true;
            const had = pinned.given.get("sleeve");
            if (had !== undefined && had !== k.newH) return false;
            pinned.given.set("sleeve", k.newH);
            const again = findPartLists(context, sections, ranges, pattern, knitter, freeRuns).find(l => l.run === pinned);
            const ok = !!again && listSleeve!.every(n => again.newValues.get(n.offset) === k.newH) && (body?.before.list !== list || again.newTotal === body?.before.newT);
            if (!ok) {
                if (had === undefined) pinned.given.delete("sleeve");
                else pinned.given.set("sleeve", had);
            }
            return ok;
        });
        if (!chosen) continue;

        // The cast-ons, each in its own pieces.
        round.castOns.forEach((g, k) => g.forEach((n, m) => place(n, chosen.castOns[k]![m]!)));
        // The held count again where the sleeve takes them back, whether or
        // not its pick-ups add up.
        for (const n of [...round.held, ...heldAgain.filter(free)]) place(n, chosen.newH, !!pinned);
        if (body) {
            body.knits.forEach((n, k) => place(n, chosen.knits[k]!));
            place(body.B, chosen.newB!);
            for (const s of moving) s.new_stitch_count = chosen.newT;
            for (const index of bodySections) if (sections[index]!.new_stitch_count === undefined) sections[index]!.new_stitch_count = chosen.newB!;
        }
        if (sleeve) {
            picks.forEach((n, k) => place(n, chosen.picks[k]!));
            for (const n of extras) {
                used.add(n.offset);
                taken.push({ start: n.listStart, end: n.listEnd });
            }
            if (sleeve.total) place(sleeve.total, chosen.newS);
            if (sleeve.index !== undefined && !sleeve.settled) {
                const s = sections[sleeve.index]!;
                if (shaped(s)) s.new_start_count ??= chosen.newS;
                else s.new_stitch_count ??= chosen.newS;
            }
        }
    }
    return { placed, taken, shared };
}
