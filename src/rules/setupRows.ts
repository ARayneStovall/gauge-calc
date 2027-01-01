import { fullSizeLists, isStitchCount, solveSplit, type SizeList, type SplitPart } from "./links.js";
import { isClaimed, type MatchContext } from "./matchRules.js";

// A row that places markers, spelled out between them:
//   "K34, pm, p1, k16, p1, pm, knit to end" out of a cast-on of 86
//   "P9 (17, 9, 17), PM, (k16, p5) 4 (4, 6, 6) times, k16, PM, p9 (17, 9, 17)"
//   "K 5 (8, 11) sts, PM, K53 sts (all sizes), PM, K 6 (9, 12) sts - 64 (70, 76) sts"
// Once the count it adds up to has a new value, the row has to add up to that
// too. A stretch between markers that is one run with a size list takes the
// change. Anything else (a panel, a run the same in every size) stays, at
// whatever it's now stamped. A row that can't be made to add up is left alone.

// Fewer sizes than this and a row could add up by chance.
const FEWEST_SIZES = 3;
// Where the total can be: in the last few steps, or just after the row.
const TOTAL_BEFORE = 2500;
const TOTAL_AFTER = 120;
// Where a later row can name a side again ("to last 17 sts").
const NAMED_AGAIN = 600;

const MARKER = /(?:pm|sm|slm|sl\s?m|(?:place|slip)\s+(?:(?:a|unique)\s+)?marker)\b(?:\s+for\s+(?:(?:first|second)\s+)?(?:front|back|sleeve|side)\b)?/iy;
const RUN = /(?:knit|purl|k|p)\s?(?=\d)/iy;
const AFTER_RUN = /(?:\s+(?:(?:front|back|sleeve|side)\s+)?(?:sts?|stitches)\b(?:\s*\([^()\d]*\))?)?/iy;
const TO_END = /(?:knit|purl|k|p)\s+(?:to|until)\s+(?:the\s+)?end\b/iy;
const SEPARATOR = /[\s,;]*/y;
const TIMES = /\s*times\b/iy;
// More stitches straight after what was read, so the row goes on.
const GOES_ON = /^[\s,;]*(?:[kp]\d|\*|(?:ssk|ssp|yo|m1[lrp]?|kfb|pfb|sl\d)\b)/i;
// A comma before a row is fine after these; after a stitch it's mid-row.
const LEAD_IN = /(?:\b(?:rows?(?:\s+\d+)?|round|rnd|follows|then)|\b[rw]s\b\s*\)?),\s*$/i;

// A later row working up to a side: right after a marker, or opening the row
// with a marker next.
const KP = "(?:knit|purl|k|p)\\s?";
const AFTER_MARKER = new RegExp(`\\b(?:${MARKER.source})[\\s,]+${KP}$`, "i");
const OPENS_ROW = new RegExp(`(?:\\brows?\\s*\\d+\\s*(?:\\([rw]s\\))?\\s*:|[:.])\\s*${KP}$`, "i");
const BEFORE_MARKER = new RegExp(`^[\\s)\\]]*,?\\s*(?:${MARKER.source})`, "i");

interface Reader {
    text: string;
    lists: Map<number, SizeList>;
    sizes: number;
    at: number;
}

interface Amount { values: number[]; own: number; listed: boolean }

function take(reader: Reader, pattern: RegExp): string | null {
    pattern.lastIndex = reader.at;
    const found = pattern.exec(reader.text);
    if (!found) return null;
    reader.at = pattern.lastIndex;
    return found[0];
}

// A number and its size list.
function amount(reader: Reader): Amount | null {
    const list = reader.lists.get(reader.at);
    if (list) {
        reader.at = list.end;
        // The list's closing bracket.
        if (/[)\]]/.test(reader.text[reader.at] ?? "")) reader.at++;
        return { values: list.values as number[], own: list.own, listed: true };
    }
    const own = reader.at;
    // Not a decimal, or part of a stitch's name ("k2tog", "p1fb").
    const printed = take(reader, /\d+(?!\d|\.\d|[a-z])/iy);
    // A size list that can't be read.
    if (printed === null || /^\s*[([]\s*\d/.test(reader.text.slice(reader.at, reader.at + 6))) return null;
    return { values: Array(reader.sizes).fill(Number(printed)), own, listed: false };
}

function run(reader: Reader): Amount | null {
    const from = reader.at;
    if (take(reader, RUN) === null) return null;
    const count = amount(reader);
    if (!count) {
        reader.at = from;
        return null;
    }
    take(reader, AFTER_RUN);
    return count;
}

// Stitches in a stretch or a repeat: `values` as printed, in each size, and
// `now` with each number as it's been changed.
interface Count { values: number[]; now: (current: (own: number) => number | undefined) => number }

const counted = (count: Amount, mine: number): Count =>
    ({ values: count.values, now: current => current(count.own) ?? count.values[mine]! });

const added = (counts: Count[]): Count => ({
    values: counts[0]!.values.map((_, i) => counts.reduce((sum, count) => sum + count.values[i]!, 0)),
    now: current => counts.reduce((sum, count) => sum + count.now(current), 0)
});

// "(k16, p5) 4 (4, 6, 6) times"
function repeat(reader: Reader, mine: number): Count | null {
    const from = reader.at;
    if (take(reader, /[([{]\s*/y) === null) return null;
    const runs: Count[] = [];
    for (let next = run(reader); next; next = run(reader)) {
        runs.push(counted(next, mine));
        take(reader, SEPARATOR);
    }
    const closed = runs.length > 0 && take(reader, /[)\]}]\s*/y) !== null;
    const times = closed ? amount(reader) : null;
    if (!times || take(reader, TIMES) === null) {
        reader.at = from;
        return null;
    }
    const once = added(runs), many = counted(times, mine);
    return { values: once.values.map((v, i) => v * times.values[i]!), now: current => once.now(current) * many.now(current) };
}

// What's between two markers. `side`: one run with a size list.
interface Stretch extends Count { side: Amount | null }

const varies = (values: number[]) => new Set(values).size > 1;

function stretch(reader: Reader, mine: number): Stretch | null {
    const items: Array<{ count: Count; run: Amount | null }> = [];
    for (;;) {
        const from = reader.at;
        const next = run(reader);
        const group = next ? counted(next, mine) : repeat(reader, mine);
        if (!group) break;
        items.push({ count: group, run: next });
        take(reader, SEPARATOR);
        if (reader.at === from) break;
    }
    if (items.length === 0) return null;
    const only = items.length === 1 ? items[0]!.run : null;
    return { ...added(items.map(item => item.count)), side: only?.listed && varies(only.values) ? only : null };
}

interface Row { start: number; end: number; stretches: Stretch[]; toEnd: boolean }

// The row starting here: stretches with a marker between each, and at least two.
function rowAt(reader: Reader, start: number, mine: number): Row | null {
    reader.at = start;
    const stretches: Stretch[] = [];
    let markers = 0, toEnd = false, end = start;
    for (;;) {
        const next = stretch(reader, mine);
        if (!next) {
            toEnd = markers > 0 && take(reader, TO_END) !== null;
            if (toEnd) end = reader.at;
            break;
        }
        stretches.push(next);
        end = reader.at;
        take(reader, SEPARATOR);
        if (take(reader, MARKER) === null) break;
        markers++;
        take(reader, SEPARATOR);
    }
    // Not part of a row with more to it than could be read.
    const before = reader.text.slice(Math.max(0, start - 30), start);
    const after = reader.text.slice(end, end + 12);
    const midRow = /(?:\bpm|\bm)\s*$/i.test(before) || /,\s*$/.test(before) && !LEAD_IN.test(before);
    if (markers < 2 || midRow || !toEnd && (/^\s*,/.test(after) || GOES_ON.test(after))) return null;
    return { start, end, stretches, toEnd };
}

// The new value for each number in these rows, by where the knitter's is
// printed. `stamped`: what's been changed so far; `ours`: numbers this rule
// set in an earlier pass; `others`: what other rules are setting, which is left
// to them.
export function setupRowFixes(context: MatchContext, stamped: Map<number, number>, ours: Set<number>, others: Map<number, number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES) return fixes;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null));
    const reader: Reader = { text, lists: new Map(all.map(list => [list.start, list])), sizes: resolved.totalSizes, at: 0 };
    const mine = resolved.position - 1;
    const isFree = (offset: number) => !isClaimed(context, offset) && !others.has(offset) && (!stamped.has(offset) || ours.has(offset));
    const current = (offset: number) => others.get(offset) ?? stamped.get(offset);

    let after = 0;
    for (const m of text.matchAll(/(?<![a-z0-9])(?:knit|purl|k|p)\s?\d/gi)) {
        if (m.index < after) continue;
        const row = rowAt(reader, m.index, mine);
        if (!row) continue;
        after = row.end;
        const sides = row.stretches.flatMap(s => s.side ? [s.side] : []);
        if (sides.length === 0 || !sides.every(side => isFree(side.own))) continue;
        // One end changing and the other not, though it differs by size too:
        // the row would come out lopsided.
        const ends = [row.stretches[0]!, row.stretches.at(-1)!];
        if (!row.toEnd && ends.some(end => end.side) && ends.some(end => !end.side && varies(end.values))) continue;

        const printed = resolved.totalSizes;
        const sum = Array.from({ length: printed }, (_, i) => row.stretches.reduce((s, part) => s + part.values[i]!, 0));
        // "knit to end": as many again as the one side before the panel.
        const again = row.toEnd ? (row.stretches.length === 2 && sides.length === 1 && row.stretches[0]!.side ? sides[0]! : null) : null;
        if (row.toEnd && !again) continue;
        const total = sum.map((v, i) => v + (again?.values[i] ?? 0));

        const adds = (list: SizeList) => list.values.every((v, i) => v === total[i]) && isStitchCount(text, list);
        const found = all.find(list => list.start >= row.end && list.start - row.end <= TOTAL_AFTER && adds(list))
            ?? all.findLast(list => list.end <= row.start && row.start - list.end <= TOTAL_BEFORE && adds(list));
        const newTotal = found && current(found.own);
        if (newTotal === undefined || newTotal === total[mine]) continue;

        const parts: SplitPart[] = sides.map(side => ({ offset: side.own, value: side.values[mine]!, parts: [side.values.join()], weight: side === again ? 2 : 1, fixed: false }));
        const kept = row.stretches.reduce((s, part) => s + (part.side ? 0 : part.now(current)), 0);
        if (kept > 0) parts.push({ offset: -1, value: kept, parts: ["kept"], weight: 1, fixed: true });
        const split = solveSplit(parts, newTotal);
        if (!split) continue;
        for (const side of sides) fixes.set(side.own, split.get(side.own)!);

        // Later rows that work up to a side by its count: "P17, SM, work
        // Row 1 of the cable to last 17 sts, SM, p17".
        for (const side of sides) {
            for (const list of all) {
                if (list.start < row.end || list.start - row.end > NAMED_AGAIN || !list.values.every((v, i) => v === side.values[i]) || !isFree(list.own)) continue;
                const before = text.slice(Math.max(0, list.start - 30), list.start);
                if (/\bto\s+(?:the\s+)?last\s*$/i.test(before) || AFTER_MARKER.test(before)
                    || OPENS_ROW.test(before) && BEFORE_MARKER.test(text.slice(list.end, list.end + 24))) {
                    fixes.set(list.own, split.get(side.own)!);
                }
            }
        }
    }
    // Only what changes.
    for (const [offset, to] of fixes) if (Number(/^\d+/.exec(text.slice(offset))?.[0]) === to) fixes.delete(offset);
    return fixes;
}
