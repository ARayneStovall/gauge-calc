// Follows a pattern's headed rows in order, for every size, and compares the
// stitch counts it works out with the ones the pattern prints.
//
// It only speaks when it has followed everything that could have changed the
// count. Anything else makes the count unknown until the pattern prints it.
import { findRows, type FoundRow } from "./findRows.js";
import { parseRow, toCount, type Count, type Node } from "./parseRow.js";
import { OPS } from "./ops.js";
import { runRow, type Needle, type Size } from "./run.js";

export interface PrintedCount {
    offset: number;
    // "total": stitches on the needle. "change": how many a row adds or takes.
    kind: "total" | "change";
    verdict: "confirmed" | "failed" | "unchecked";
    detail: string;
}

export interface RowFailure {
    offset: number;
    reason: string;
}

export interface Checked {
    sizes: number;
    counts: PrintedCount[];
    rowFailures: RowFailure[];
}

const NUMBERS = String.raw`(?:\d+|[-–](?=\s*[([{]))(?:\s*[([{]\s*(?:\d+|[-–])(?:\s*[,/]\s*(?:\d+|[-–]))*\s*[)\]}](?:\s*,?\s*(?:\d+|[-–])(?=\s*[([{]))?)*`;
const STS = String.raw`\s*(?:sts?|stitches)\b`;
const re = (source: string) => new RegExp(source, "i");

const CHANGE = re(String.raw`(${NUMBERS})(?:${STS})?\s*(?:have\s+been\s+)?(inc|dec)(?:'d|’d|reased)?\b`);
// Not a part's own count ("23 sts for each sleeve"), and not where to stop.
const NOT_WHOLE = String.raw`(?!\s*(?:for|each|on\s+(?:each|the\s+(?:front|back|sleeve))|between|before|after)\b)`;
const TOTALS = [
    re(String.raw`\[\s*(${NUMBERS})${STS}\s*\]`),
    re(String.raw`(?:should\s+(?:now\s+)?have|you\s+(?:now\s+)?have|there\s+(?:are|should\s+be)\s+(?:now\s+)?|total\s+of)\s*(?:a\s+total\s+of\s+)?:?\s*(${NUMBERS})${STS}${NOT_WHOLE}`),
    re(String.raw`(?<!until\s)(${NUMBERS})${STS}\s+(?:now\s+)?(?:remain(?:ing)?\b|on\s+(?:the\s+|your\s+)?needles?\b)${NOT_WHOLE}`),
];
const CAST_ON = re(String.raw`\b(?:cast[- ]?on|CO)\b\s*(?:loosely\s+)?(${NUMBERS})(?:${STS})?(?!\s*(?:sts?\s+)?(?:for|under|at|to|using\s+the\s+backward)\b)`);
const ROW_NAMES = String.raw`(?:(?:short[- ])?(?:rows?|rounds?|rnds?)|R)`;
const REPEAT = re(String.raw`\b(?:work|repeat|rep\.?)\s+(?:(?:these|the\s+last)\s+(two|2)\s+${ROW_NAMES}|${ROW_NAMES}\s*(\d+)(?:\s*(?:-|–|&|and|to)\s*(?:${ROW_NAMES}\s*)?(\d+))?)\s*,?\s*(?:(a\s+total\s+of\s+)(${NUMBERS})\s*times?|(?:(?:another|a\s+further)\s+)?(${NUMBERS})\s*(?:more\s+)?(?:times?|time\(s\))|(once|one)\s+more)`);
// "..., then Row 1 another 1 time".
const THEN_REPEAT = re(String.raw`\bthen\s+${ROW_NAMES}\s*(\d+)\s+another\s+(${NUMBERS})\s*(?:more\s+)?time`);
const SOME_SIZES = /\bsizes?\b[^.:]{0,40}\bonly\b/i;
// Anything here may change the count in a way the rows don't show.
const SHAPING = /\b(?:k2tog|p2tog|ssk|ssp|kfb|m1[lr]?|yo)\b/i;
const MAY_CHANGE = re(String.raw`\b(?:bind|cast|pick(?:ed)?\s+up|hold|join(?!(?:ed)?\s+(?:in|for\s+working)\b)|divide|graft|inc(?:rease[sd]?|'d)?|dec(?:rease[sd]?|'d)?|k2tog|p2tog|ssk|ssp|kfb|m1[lr]?|yo|BO|CO)\b|\brepeat\b|\brep\b|\buntil\b(?![^.]{0,60}\bmeasur)|\bchart\b|\bwork\s+(?:rows?|rounds?|rnds?)\b|\bsizes?\b[^.]{0,40}\bonly\b`);

interface Pending {
    row: FoundRow;
    numbers: number[];
    nodes: Node[] | null;
    round: boolean;
}

// How many stitches a row adds, without knowing where its markers are. Null if
// that depends on them.
export function changeOf(nodes: Node[], size: Size): number | null {
    let change = 0;
    for (const node of nodes) {
        if (node.type === "fixed") change += OPS[node.op]!.leaves - OPS[node.op]!.uses;
        else if (node.type === "bindOff" || node.type === "castOn") {
            const n = at(node.count, size);
            if (n === null) return null;
            change += node.type === "castOn" ? n : -n;
        } else if (node.type === "group") {
            const inside = changeOf(node.body, size);
            const times = node.times ? at(node.times, size) : null;
            if (inside === null || (inside !== 0 && times === null)) return null;
            change += inside * (times ?? 0);
        }
    }
    return change;
}

function at(count: Count, size: Size): number | null {
    if (count.length === 1) return count[0] ?? 0;
    return count.length === size.sizes ? (count[size.index] ?? 0) : null;
}

// One size's idea of what's on the needle.
class State {
    total: number | null = null;
    needle: Needle | null = null;

    constructor(readonly size: Size, readonly failures: RowFailure[]) {}

    forget(): void {
        this.total = this.needle = null;
    }

    know(total: number, round = false): void {
        if (this.total !== total) this.needle = { segments: [total], round };
        this.total = total;
    }

    work({ nodes, round, row }: Pending): void {
        if (!nodes) return this.forget();
        let change = changeOf(nodes, this.size);
        if (this.needle) {
            const ran = runRow(nodes, { ...this.needle, round }, this.size);
            if (ran.status === "ok") {
                change = ran.change;
                // Flat work comes back the other way; a short row's turn isn't tracked.
                this.needle = ran.turned ? null : { round, segments: round ? ran.needle.segments : [...ran.needle.segments].reverse() };
            } else {
                // A row that can't run on markers we placed ourselves is wrong.
                // With none placed, the markers are just unknown, and the row's
                // change may still be worked out without them.
                if (ran.status === "fails" && this.needle.segments.length > 1) {
                    this.failures.push({ offset: row.offset, reason: `size ${this.size.index + 1}: ${ran.reason}` });
                    change = null;
                }
                this.needle = null;
            }
        }
        this.total = change === null || this.total === null ? null : this.total + change;
    }

    // Works the rows waiting, then goes `again` more times through the block
    // numbered first to last. `seen` has every row of the set, run or not.
    flush(waiting: Pending[], repeat?: { first: number; last: number; again: number | null }, seen = new Map<number, Pending>()): void {
        const reached = Math.max(0, ...waiting.flatMap(p => p.numbers));
        for (const row of waiting) this.work(row);
        if (!repeat) return;
        const block: Pending[] = [];
        for (let n = repeat.first; n <= repeat.last; n++) {
            const found = seen.get(n);
            if (!found) return this.forget();
            block.push(found);
        }
        if (repeat.again === null || repeat.again > 500) return this.forget();
        // Rows given out of order, like "rows 2, 4", finish the first time through.
        if (reached) for (const row of block.slice(Math.max(0, reached + 1 - repeat.first))) this.work(row);
        for (let i = 0; i < repeat.again; i++) for (const row of block) this.work(row);
    }
}

function rowNumbers(heading: string): number[] {
    const range = /(\d+)\s*(?:-|–)\s*(\d+)/.exec(heading);
    if (range) return Array.from({ length: Math.max(0, Number(range[2]) - Number(range[1]) + 1) }, (_, i) => Number(range[1]) + i);
    return [...heading.replace(/\([^)]*\)/g, "").matchAll(/\d+/g)].map(m => Number(m[0]));
}

// The length most of the pattern's size lists have.
function sizeCount(text: string): number {
    const seen = new Map<number, number>();
    for (const match of text.matchAll(new RegExp(NUMBERS, "g"))) {
        const n = toCount(match[0]).length;
        if (n > 1) seen.set(n, (seen.get(n) ?? 0) + 1);
    }
    return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
}

export function checkPattern(text: string): Checked {
    const sizes = sizeCount(text);
    const rows = findRows(text);
    const rowFailures: RowFailure[] = [];
    const states = Array.from({ length: sizes }, (_, index) => new State({ index, sizes }, rowFailures));
    const counts: PrintedCount[] = [];
    let waiting: Pending[] = [];
    const seen = new Map<number, Pending>();
    const flush = (repeat?: { first: number; last: number; again: (size: Size) => number | null }) => {
        for (const state of states) state.flush(waiting, repeat && { first: repeat.first, last: repeat.last, again: repeat.again(state.size) }, seen);
        waiting = [];
    };

    // Compares a printed number with what each size worked out.
    const compare = (offset: number, kind: "total" | "change", printed: Count, row?: Pending) => {
        let checked = 0;
        const wrong: string[] = [];
        for (const state of states) {
            const value = at(printed, state.size);
            const got = kind === "total" ? state.total : row?.nodes ? changeOf(row.nodes, state.size) : null;
            if (value !== null && got !== null) {
                checked++;
                if (Math.abs(got) !== value) wrong.push(`size ${state.size.index + 1}: worked out ${got}, printed ${value}`);
            }
            // Carry on from the pattern's figure, so one miss isn't counted twice.
            if (kind === "total") {
                if (value === null) state.forget();
                else state.know(value);
            }
        }
        const verdict = wrong.length ? "failed" : checked === states.length ? "confirmed" : "unchecked";
        counts.push({ offset, kind, verdict, detail: wrong.join("; ") });
    };

    // Set from "Size 4 only" to the total that block makes, or "All sizes":
    // what's printed there isn't for everyone.
    let someSizes = false;

    const readProse = (prose: string, offset: number, afterRow: boolean) => {
        let ownNote = afterRow;
        for (const sentence of prose.split(/(?<=[.!?])(?<!\b(?:rep|st|sts|approx)\.)\s+|(?<=[)\]])\s+(?=[A-Z])/)) {
            const where = offset + prose.indexOf(sentence);
            const repeat = REPEAT.exec(sentence);
            const change = CHANGE.exec(sentence);
            const total = TOTALS.map(t => t.exec(sentence)).find(Boolean);
            const castOn = CAST_ON.exec(sentence);
            if (castOn) seen.clear();
            // "4 sts decreased" after more shaping belongs to all of it, not the row.
            const shared = change && (SHAPING.test(sentence.slice(0, change.index)) || /^\W*(?:\w+\s+)?in\s+(?:short[- ])?(?:rows?|rounds?|rnds?)\b/i.test(sentence.slice(change.index + change[0].length)));
            if (repeat) {
                const [, two, first, last, asTotal, totalTimes, more, once] = repeat;
                const top = Math.max(0, ...seen.keys());
                const again = (size: Size) => {
                    if (once) return 1;
                    const n = at(toCount(asTotal ? totalTimes! : more!), size);
                    return n === null ? null : asTotal ? Math.max(0, n - 1) : n;
                };
                flush(two ? { first: top - 1, last: top, again } : { first: Number(first), last: Number(last ?? first), again });
                ownNote = false;
            } else if (ownNote && change) {
                if (shared) for (const state of states) state.forget();
                else compare(where + change.index, "change", toCount(change[1]!), waiting[waiting.length - 1]);
                if (shared) waiting = [];
                ownNote = false;
            }
            const then = repeat && THEN_REPEAT.exec(sentence);
            if (then) {
                const [, row, times] = then;
                flush({ first: Number(row), last: Number(row), again: size => at(toCount(times!), size) });
            }
            if (/\ball\s+sizes\b/i.test(sentence)) someSizes = false;
            if (SOME_SIZES.test(sentence)) someSizes = true;
            if (total && someSizes) {
                flush();
                for (const state of states) state.forget();
                counts.push({ offset: where + total.index, kind: "total", verdict: "unchecked", detail: "for some sizes only" });
                // A block for some sizes ends with the count it makes.
                someSizes = false;
            } else if (total) {
                flush();
                compare(where + total.index, "total", toCount(total[1]!));
            } else if (castOn) {
                flush();
                const printed = toCount(castOn[1]!);
                for (const state of states) {
                    const value = at(printed, state.size);
                    state.forget();
                    if (value !== null) state.know(value);
                }
            } else if (!repeat && !change && MAY_CHANGE.test(sentence)) {
                flush();
                for (const state of states) state.forget();
            }
        }
    };

    readProse(text.slice(0, rows[0]?.offset ?? text.length), 0, false);
    rows.forEach((row, i) => {
        const bodyStart = text.indexOf(row.text, row.offset);
        const end = rows[i + 1]?.offset ?? text.length;
        const parsed = parseRow(row.text);
        const numbers = rowNumbers(row.heading);
        // A row numbered no higher than one waiting starts another set.
        if (waiting.some(p => numbers.some(n => p.numbers.includes(n)))) flush();
        if (numbers.includes(1)) seen.clear();
        // A row for some sizes only isn't followed.
        const some = someSizes || /\bsizes?\b[^.:]{0,40}\bonly\b[^.]{0,30}$/i.test(text.slice(Math.max(0, row.offset - 80), row.offset));
        const pending = { row, numbers, nodes: parsed.ok && !some ? parsed.nodes : null, round: /r(?:ou)?nd/i.test(row.heading) };
        waiting.push(pending);
        for (const n of numbers) seen.set(n, pending);
        // Notes printed as part of the row are read with what follows it.
        const note = parsed.ok ? row.text.search(new RegExp(String.raw`[([–—]?\s*(?:${NUMBERS})(?:${STS})?\s*(?:have\s+been\s+)?(?:inc|dec)`, "i")) : -1;
        const proseStart = note >= 0 ? bodyStart + note : bodyStart + row.text.length;
        readProse(text.slice(proseStart, end), proseStart, true);
    });
    flush();
    return { sizes, counts, rowFailures };
}
