import { isClaimed, type MatchContext } from "./matchRules.js";
import type { Gauge, PlacedCount, YokeNote } from "../patterns/placements.js";
import { rescaleCount } from "./rescale.js";

// A top-down back cast on as shoulder, neck, shoulder:
//   "Cast on 103 sts ... as follows: Cast on 30 sts, PM, cast on 43 sts (= neck
//   opening), PM, cast on 30 sts."
// The front is then picked up on each shoulder, grown at the neck and joined:
//   "pick up and knit 30 sts ... shoulder", "a total of 6 times = 36 sts",
//   "cast on 2 sts" ... "cast on 3 sts" ... "= 41 sts", "cast on 21 sts ... = a
//   total of 103 sts".
// The parts name no piece, so partCounts.ts can't read them, and each later
// number is built on the shoulder. The increases and short cast-ons stay as
// printed and every other count follows from the new shoulder. A number is only
// read when it adds up in every size. At a gauge so coarse that the halves
// leave no middle, nothing is changed.

// A size list, or one number for every size.
const AMOUNT = String.raw`([(\[]?\d+(?:[\s,()\[\]]+\d+)*[)\]]?)`;
const STS = String.raw`(?:sts?|stitches)\b`;

const phrase = (source: string, flags: string) => new RegExp(source.replaceAll(" ", String.raw`\s+`).replaceAll("#", AMOUNT).replaceAll("STS", STS), flags);

const SPLIT = phrase(String.raw`cast on # STS[^:]{0,100}as follows: cast on # STS, PM, cast on # STS(?: \([^)]*\))?, PM, cast on # STS`, "dgi");
// What the front does with the shoulder, in the order it can be said.
const STEP = phrase([
    String.raw`pick up(?: and knit)? # STS[^.]{0,80}?\bshoulder`,
    String.raw`a total of # times = # STS`,
    String.raw`= a total of # STS`,
    String.raw`= # STS`,
    String.raw`cast on # STS`,
    String.raw`place the # STS on hold`,
].join("|"), "dgi");
// The furthest the front's steps run on from the back's cast-on.
const REACH = 5000;

// The shoulder's short rows: "K 7 sts. Turn" (or "K1, p 6 sts. Turn"), then
// "until 6 sts past the previous turn" in rows worked "a total of 3 times". The
// back can print its own rows, between its cast-on and the front's pick-up.
const FIRST_TURN = phrase(String.raw`\bK(1, p(?:url)?)? # (?:STS)?\.? Turn`, "di");
const PAST_TURN = phrase(String.raw`until # (?:STS|m) past the previous turn`, "di");
const TURNS = phrase(String.raw`row 3-4 a total of # times`, "di");
const SHORT_ROWS_REACH = 1500;

// A count in every size, with the knitter's number and where it's printed.
interface Amount {
    all: number[];
    value: number;
    offset: number;
}

// `kept` is the offsets of the numbers read that come out as printed: they are
// settled too, and nothing else may rescale them.
export function readCastOnSplit(context: MatchContext, pattern: Gauge, knitter: Gauge): { placed: PlacedCount[]; kept: number[]; notes: YokeNote[] } {
    const { patternText: text, resolved } = context;
    if (!resolved || !(pattern.sts > 0 && knitter.sts > 0)) return { placed: [], kept: [], notes: [] };
    const { totalSizes, position } = resolved;

    const amount = (match: RegExpMatchArray, group: number, from = 0): Amount | undefined => {
        const start = from + match.indices![group]![0];
        const numbers = [...match[group]!.matchAll(/\d+/g)];
        if (numbers.length !== 1 && numbers.length !== totalSizes) return undefined;
        const own = numbers[numbers.length === 1 ? 0 : position - 1]!;
        const all = Array.from({ length: totalSizes }, (_, i) => Number(numbers[numbers.length === 1 ? 0 : i]![0]));
        return { all, value: Number(own[0]), offset: start + own.index };
    };
    const adds = (total: Amount, ...parts: Amount[]) => total.all.every((n, i) => n === parts.reduce((sum, p) => sum + p.all[i]!, 0));
    const same = (a: Amount, b: Amount) => adds(a, b);

    // The short rows are printed as stitch counts and stay, so a much narrower
    // shoulder can't hold them: say how many turns it can.
    // It goes where the back says how often to turn, when the back says it
    // before the front does.
    const shortRowNote = (backFrom: number, from: number, was: number, now: number): YokeNote | undefined => {
        const rows = text.slice(from, from + SHORT_ROWS_REACH);
        const [first, past, times] = [FIRST_TURN, PAST_TURN, TURNS].map(wording => wording.exec(rows));
        if (!first || !past || !times) return undefined;
        const start = amount(first, 2, from), step = amount(past, 1, from), turns = amount(times, 1, from);
        if (!start || !step || !turns || !(step.value > 0)) return undefined;
        const lead = start.value + (first[1] ? 1 : 0);
        const needed = lead + step.value * turns.value;
        if (needed <= now || needed > was) return undefined;
        const fit = Math.floor((now - lead) / step.value);
        const onBack = TURNS.exec(text.slice(backFrom, from));
        const back = onBack ? amount(onBack, 1, backFrom) : undefined;
        const both = back && same(back, turns);
        const where = both ? "on back and front " : "";
        const work = fit < 0 ? `too few for the first short row turn, leave out the short rows${both ? " on back and front" : ""}`
            : fit === 0 ? `${where}leave out short rows 3-4`
            : `${where}work short rows 3-4 ${fit === 1 ? "once" : `${fit} times`}, not ${turns.value}${fit === 1 ? " times" : ""}`;
        return { offset: (both ? back : turns).offset, needed: true, noRetry: true, text: `shoulder is ${now} sts: ${work}` };
    };

    const placed: PlacedCount[] = [];
    const kept: number[] = [];
    const notes: YokeNote[] = [];

    for (const split of text.matchAll(SPLIT)) {
        const [total, shoulder, neck, other] = [1, 2, 3, 4].map(group => amount(split, group));
        if (!total || !shoulder || !neck || !other || !same(shoulder, other) || !adds(total, shoulder, neck, other)) continue;

        const newTotal = rescaleCount(pattern.sts, knitter.sts, total.value, 1, "", "stitches");
        const ratio = knitter.sts / pattern.sts;
        // The two shoulders stay equal, and the three still make the total.
        const off = (s: number) => 2 * Math.abs(s - shoulder.value * ratio) + Math.abs(newTotal - 2 * s - neck.value * ratio);
        const nearest = Math.round(shoulder.value * ratio);
        const newShoulder = [-2, -1, 0, 1, 2].map(d => nearest + d).filter(s => s > 0 && newTotal - 2 * s > 0).sort((a, b) => off(a) - off(b))[0];
        if (newShoulder === undefined) continue;
        const own: PlacedCount[] = [];
        const unchanged: number[] = [];
        const place = ({ offset, value }: Amount, to: number) => {
            if (isClaimed(context, offset)) return;
            if (to === value) unchanged.push(offset);
            else own.push({ offset, from: value, to });
        };
        let note: YokeNote | undefined;
        let noMiddle = false;
        place(total, newTotal);
        place(shoulder, newShoulder);
        place(neck, newTotal - 2 * newShoulder);
        place(other, newShoulder);

        // The stitches on the needle for the half being worked, and those cast
        // on since that count was last printed.
        let half: { old: Amount; now: number } | undefined;
        let castOns: Amount[] = [];
        const end = split.index + split[0].length;
        for (const step of text.slice(0, end + REACH).matchAll(STEP)) {
            if (step.index < end) continue;
            const [picked, times, grown, joined, equals, castOn, held] = [1, 2, 3, 4, 5, 6, 7].map(group => step[group] === undefined ? undefined : amount(step, group));
            // Not "pick up 1 st in each st along the shoulder".
            if (picked && picked.all.some(n => n !== 1)) {
                half = same(picked, shoulder) ? { old: picked, now: newShoulder } : undefined;
                castOns = [];
                if (half) {
                    place(picked, newShoulder);
                    note ??= shortRowNote(end, step.index, shoulder.value, newShoulder);
                }
            }
            if (!half) continue;
            if (times && grown && adds(grown, half.old, times)) {
                half = { old: grown, now: half.now + times.value };
                place(grown, half.now);
            }
            if (castOn) castOns.push(castOn);
            const count = equals ?? held;
            if (count && adds(count, half.old, ...castOns)) {
                half = { old: count, now: half.now + castOns.reduce((sum, c) => sum + c.value, 0) };
                castOns = [];
                place(count, half.now);
            }
            // The two halves and the neck's middle make the front.
            const middle = castOns[0];
            if (joined && middle && castOns.length === 1 && same(joined, total) && adds(joined, half.old, middle, half.old)) {
                noMiddle = newTotal - 2 * half.now <= 0;
                place(middle, newTotal - 2 * half.now);
                place(joined, newTotal);
                break;
            }
        }
        if (noMiddle) continue;
        placed.push(...own);
        kept.push(...unchanged);
        if (note) notes.push(note);
    }
    return { placed, kept, notes };
}
