import { fullSizeLists, type SizeList } from "./links.js";
import { isClaimed, type MatchContext } from "./matchRules.js";
import { isRatio } from "./rescale.js";

// A row that divides the stitches, as where a yoke splits into body and
// sleeves:
//   "Knit 20 (23, 25) sts, place 32 (35, 37) sts to rest, CO 10 (10, 12) sts,
//   knit 44 (48, 52) sts, ... = 104 (114, 126) sts."
// The pieces knitted and held are the stitches there were, a total printed
// before the row, give or take a few the same in every size ("K1, K2 tog,
// YO"). That's how it's known the row was read right. Pieces already given a
// new count keep it and the others share what's left of the new total. Then
// the cast-ons are rescaled, and the total after is what was knitted and cast on.

const FEWEST_SIZES = 3;
// Between one piece of a row and the next.
const BETWEEN = 150;
// How far before the row its total can be, and after it the one it makes.
const BEFORE_REACH = 2000;
const AFTER_REACH = 200;
// Stitches of a row that aren't in any piece.
const MOST_FIXED = 8;
// A number with no size list that's still a piece ("CO 12 sts"), not a "k2".
const FEWEST_ALONE = 3;
// Where the cast-on is picked up again.
const PICK_REACH = 5000;

const NUMBER = String.raw`(?=\(?\d)\(?`;
const VERBS = {
    knit: new RegExp(String.raw`(?<![a-z])(?:knit|k|work)\s*(?:across\s+)?(?:the\s+)?(?:(?:remaining|next|first|last)\s+)?${NUMBER}`, "gi"),
    hold: new RegExp(String.raw`\b(?:place|put|slip|move|transfer)\s+(?:the\s+)?(?:(?:next|following)\s+)?${NUMBER}`, "gi"),
    cast: new RegExp(String.raw`(?:\bCO|\bC\/O|\bcast\s+on)\s+(?:another\s+|an?\s+additional\s+)?${NUMBER}`, "gi"),
};
// A new row: "... K22 sts Girl: K22, place ...", or "Rnd 14: knit ...".
const NEW_ROW = /(?:\b(?:row|rnd|round|size|section)\s+\d+|[a-z]):\s/i;
const CAST_AGAIN = /^[\s)\]]*new(?:ly)?\s+cast[\s-]+on\b/i;
// A stitch or two worked beside a piece, in its part of the garment:
// "K1, K2 tog, YO, K17". How many of the needle's stitches each uses.
const STEP = String.raw`(?:k2\s*tog|p2\s*tog|ssk|yo|m1[lr]?|[kp][12](?!\d))\b`;
const STEPS_BEFORE = new RegExp(String.raw`(?:\b${STEP}\s*,\s*)+$`, "i");
const STEPS_AFTER = new RegExp(String.raw`^[\s)\]]*(?:(?:sts?|stitches)\b)?(?:\s*,\s*${STEP})+`, "i");
// After a number that isn't a piece: "k2 tog", "work 4 rounds", "knit 3 cm".
const NOT_A_PIECE = /^[\s)\]]*(?:tog|(?:(?:more|additional)\s+)?(?:times?|rows?|rounds?|rnds?)\b|cm\b|mm\b|inch|in\.|["”])/i;
const PICK_BEFORE = /\bpick\s*up(?:\s+and\s+(?:knit|k))?\s+$/i;

interface Piece {
    kind: keyof typeof VERBS;
    start: number;
    end: number;
    // Where the knitter's number is, and its values by size.
    own: number;
    values: number[];
    list: boolean;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

const stitchesIn = (steps: string) => sum([...steps.matchAll(new RegExp(STEP, "gi"))]
    .map(([step]) => /tog|ssk/i.test(step) ? 2 : /^(?:yo|m1)/i.test(step) ? 0 : Number(step[1])));

// `total` shared in proportion to the knitter's size, parts printed the same
// in every size staying the same: of the ways to do that, the nearest to each
// part's own share. Null if none comes to the total.
function shareMatching(parts: number[][], mine: number, total: number): number[] | null {
    const keys = parts.map(values => values.join());
    const groups = [...new Set(keys)].map(key => ({ key, count: keys.filter(k => k === key).length, printed: parts[keys.indexOf(key)]![mine]! }));
    const printed = sum(parts.map(values => values[mine]!));
    if (!(printed > 0)) return null;
    let best: { off: number; shares: number[] } | null = null;
    const choose = (i: number, left: number, off: number, shares: number[]) => {
        const group = groups[i];
        if (!group) {
            if (left === 0 && (!best || off < best.off)) best = { off, shares };
            return;
        }
        const exact = group.printed * total / printed;
        for (let share = Math.floor(exact) - 1; share <= Math.ceil(exact) + 1; share++) {
            choose(i + 1, left - group.count * share, off + group.count * (share - exact) ** 2, [...shares, share]);
        }
    };
    choose(0, total, 0, []);
    const found = best as { shares: number[] } | null;
    return found && keys.map(key => found.shares[groups.findIndex(g => g.key === key)]!);
}

// The new value for each number, by where the knitter's is printed. The
// arguments are underarmTotalFixes()'s, and `last` what the late rules set on
// the pass before: worked out afresh, not held to.
export function dividingRowFixes(context: MatchContext, stamped: Map<number, number>, others: Map<number, number>, ratio: { sts: number }, last: Set<number> = new Set(), settled?: Set<number>): Map<number, number> {
    const fixes = new Map<number, number>();
    const { resolved, patternText: text, slots } = context;
    if (!resolved || resolved.totalSizes < FEWEST_SIZES || !isRatio(ratio.sts)) return fixes;
    const sizes = resolved.totalSizes, mine = resolved.position - 1;
    const all = fullSizeLists(context).filter(list => list.values.every(v => v !== null)) as Array<Omit<SizeList, "values"> & { values: number[] }>;
    const stampedAt = (offset: number) => others.get(offset) ?? (last.has(offset) ? undefined : stamped.get(offset));

    const pieces: Piece[] = [];
    for (const [kind, verb] of Object.entries(VERBS) as Array<[keyof typeof VERBS, RegExp]>) {
        for (const m of text.matchAll(verb)) {
            const at = m.index + m[0].length;
            const list = all.find(l => l.start === at || l.start === at - 1);
            if (list) {
                if (!NOT_A_PIECE.test(text.slice(list.end, list.end + 30))) pieces.push({ kind, start: m.index, end: list.end, own: list.own, values: list.values, list: true });
                continue;
            }
            const digits = /^\d+/.exec(text.slice(at))?.[0];
            if (!digits || slots.has(at) || Number(digits) < FEWEST_ALONE || NOT_A_PIECE.test(text.slice(at + digits.length, at + digits.length + 30))) continue;
            pieces.push({ kind, start: m.index, end: at + digits.length, own: at, values: Array(sizes).fill(Number(digits)), list: false });
        }
    }
    pieces.sort((a, b) => a.start - b.start);

    const rows: Piece[][] = [];
    for (const piece of pieces) {
        const last = rows.at(-1)?.at(-1);
        if (last && piece.start - last.end <= BETWEEN && !NEW_ROW.test(text.slice(last.end, piece.start))) rows.at(-1)!.push(piece);
        else rows.push([piece]);
    }

    for (const row of rows) {
        const onNeedles = row.filter(p => p.kind !== "cast");
        if (!row.some(p => p.kind === "hold") || onNeedles.filter(p => p.list).length < 2) continue;
        const bySize = (some: Piece[]) => Array.from({ length: sizes }, (_, s) => sum(some.map(p => p.values[s]!)));
        const made = bySize(onNeedles);
        // The nearest total before it that the pieces come to.
        const total = all.filter(list => list.end <= row[0]!.start && row[0]!.start - list.end <= BEFORE_REACH && new Set(list.values).size > 1)
            .reverse().find(list => {
                const rest = list.values[0]! - made[0]!;
                return rest >= 0 && rest <= MOST_FIXED && list.values.every((v, s) => v - made[s]! === rest);
            });
        if (!total) continue;
        const rest = total.values[mine]! - made[mine]!;
        const newTotal = stampedAt(total.own) ?? (isClaimed(context, total.own) ? total.values[mine]! : Math.round(total.values[mine]! * ratio.sts));

        const done = onNeedles.filter(p => stampedAt(p.own) !== undefined || isClaimed(context, p.own) || !p.list);
        const open = onNeedles.filter(p => !done.includes(p));
        const newValue = new Map<Piece, number>(done.map(p => [p, stampedAt(p.own) ?? p.values[mine]!]));
        const left = newTotal - rest - sum([...newValue.values()]);
        if (open.length) {
            const beside = open.map(p => besides(p, row));
            const whole = open.map((p, i) => p.values.map(v => v + beside[i]!));
            const shares = shareMatching(whole, mine, left + sum(beside))?.map((share, i) => share - beside[i]!);
            if (!shares || shares.some(share => share < 1)) continue;
            open.forEach((p, i) => newValue.set(p, shares[i]!));
        } else if (left !== 0) continue;

        const casts = row.filter(p => p.kind === "cast");
        for (const p of casts) {
            // One that's even in every size stays even, and none stays none.
            const step = p.values.every(v => v % 2 === 0) ? 2 : 1;
            newValue.set(p, stampedAt(p.own) ?? (isClaimed(context, p.own) ? p.values[mine]! : p.values[mine] === 0 ? 0 : step * Math.max(1, Math.round(p.values[mine]! * ratio.sts / step))));
        }

        // Only what's worked out here: the rest is another rule's.
        for (const [p, to] of newValue) if (stampedAt(p.own) === undefined) fixes.set(p.own, to);
        if (stampedAt(total.own) === undefined) fixes.set(total.own, newTotal);
        for (const p of casts) for (const at of pickedUp(p)) if (others.get(at) === undefined) fixes.set(at, newValue.get(p)!);

        // The total it makes, where one is printed. One size may be a misprint.
        const kept = [...onNeedles.filter(p => p.kind === "knit"), ...casts];
        const after = bySize(kept), end = row.at(-1)!.end;
        const result = all.find(list => {
            if (list.start < end || list.start - end > AFTER_REACH || new Set(list.values).size === 1 || NOT_A_PIECE.test(text.slice(list.end, list.end + 30))) return false;
            const extra = list.values[mine]! - after[mine]!;
            return extra >= 0 && extra <= MOST_FIXED && list.values.filter((v, s) => v - after[s]! !== extra).length <= 1;
        });
        if (result && !isClaimed(context, result.own) && others.get(result.own) === undefined) fixes.set(result.own, result.values[mine]! - after[mine]! + sum(kept.map(p => newValue.get(p)!)));
    }

    for (const offset of fixes.keys()) settled?.add(offset);
    // Only what changes.
    for (const [offset, to] of fixes) {
        const printed = Number(/^\d+/.exec(text.slice(offset))![0]);
        if (printed === to && (stamped.get(offset) ?? to) === to) fixes.delete(offset);
    }
    return fixes;

    // The stitches worked beside a knitted piece. Ones between two pieces are
    // counted with the second, if that's knitted.
    function besides(piece: Piece, row: Piece[]): number {
        if (piece.kind !== "knit") return 0;
        const before = STEPS_BEFORE.exec(text.slice(Math.max(0, piece.start - 60), piece.start))?.[0] ?? "";
        let after = STEPS_AFTER.exec(text.slice(piece.end, piece.end + 60))?.[0] ?? "";
        const next = row[row.indexOf(piece) + 1];
        if (next?.kind === "knit" && /^\s*,\s*$/.test(text.slice(piece.end + after.length, next.start))) after = "";
        return stitchesIn(before) + stitchesIn(after);
    }

    // The same cast-on where it's picked up again.
    function pickedUp(cast: Piece): number[] {
        if (!cast.list) return [];
        return all.filter(list => list.start > cast.end && list.start - cast.end <= PICK_REACH && !isClaimed(context, list.own)
            && list.values.join() === cast.values.join() && (PICK_BEFORE.test(text.slice(Math.max(0, list.start - 30), list.start)) || CAST_AGAIN.test(text.slice(list.end, list.end + 30))))
            .map(list => list.own);
    }
}
