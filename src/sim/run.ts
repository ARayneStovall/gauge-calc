// Works one parsed row on a needle, for one size.
import { OPS, type Effect } from "./ops.js";
import type { Count, Node, Until } from "./parseRow.js";

export interface Needle {
    // Stitches between markers, in the order they're worked. In the round, the
    // first starts and the last ends at the beginning-of-round marker.
    segments: number[];
    round: boolean;
}

export interface Size {
    index: number;
    sizes: number;
    // Inside a block for some sizes, its lists may give only theirs.
    local?: { index: number; sizes: number } | undefined;
}

// This size's number from a list. Null if the list isn't one it's in.
export function valueFor(count: Count, size: Size): number | null {
    if (count.length === 1) return count[0] ?? 0;
    if (count.length === size.sizes) return count[size.index] ?? 0;
    return count.length === size.local?.sizes ? (count[size.local.index] ?? 0) : null;
}

export type Ran =
    // `turned`: the row stopped part way, as a short row does.
    | { status: "ok"; needle: Needle; turned: boolean; change: number }
    | { status: "fails" | "cant-check"; reason: string };

class Stop extends Error {
    constructor(readonly status: "fails" | "cant-check", reason: string) {
        super(reason);
    }
}

const fails = (reason: string) => new Stop("fails", reason);
const cantCheck = (reason: string) => new Stop("cant-check", reason);
// Far more than any row holds, so a repeat that never ends is cut off.
const MOST_REPEATS = 2000;

class Work {
    // Finished segments, then the one being worked: `made` stitches on the
    // right needle and `left` still to work.
    done: number[] = [];
    made = 0;
    left: number;
    ahead: number[];
    used = 0;
    turned = false;
    readonly total: number;

    constructor(needle: Needle, readonly size: Size) {
        const [first = 0, ...rest] = needle.segments;
        this.left = first;
        this.ahead = rest;
        this.total = needle.segments.reduce((a, b) => a + b, 0);
        this.round = needle.round;
    }
    readonly round: boolean;

    unworked(): number {
        return this.ahead.reduce((a, b) => a + b, this.left);
    }

    value(count: Count): number {
        const value = valueFor(count, this.size);
        if (value === null) throw cantCheck(`a list of ${count.length} numbers for ${this.size.sizes} sizes`);
        return value;
    }

    work({ uses, leaves }: Effect): void {
        if (uses > this.left) {
            throw fails(uses > this.unworked() ? "not enough stitches" : "runs into a marker it doesn't slip");
        }
        this.left -= uses;
        this.used += uses;
        this.made += leaves;
    }

    // Moves past the marker ahead.
    slip(): void {
        if (this.left) throw fails("slips a marker it hasn't reached");
        const next = this.ahead.shift();
        if (next === undefined) throw fails("no marker to slip");
        this.done.push(this.made);
        this.made = 0;
        this.left = next;
    }

    // Works up to `n` stitches short of the end, passing any markers.
    toLast(n: number): void {
        if (n > this.unworked()) throw fails(`fewer than ${n} stitches left`);
        while (this.unworked() > n) {
            if (!this.left) this.slip();
            else {
                const stitches = Math.min(this.left, this.unworked() - n);
                this.work({ uses: stitches, leaves: stitches });
            }
        }
    }

    // How many stitches short of its target the row still is: negative once
    // it has gone past.
    distance(until: Until): number {
        if (until.to === "end") return this.unworked();
        if (until.to === "last") return this.unworked() - this.value(until.count);
        if (until.to === "past") throw cantCheck(`where "${until.mark}" is`);
        const mark = until.mark.toLowerCase();
        const short = until.count ? this.value(until.count) : 0;
        if (/\bbor\b|\bend\b/.test(mark)) return this.unworked() - short;
        if (/\b(?:ds|gap|instep|second|third)\b/.test(mark)) throw cantCheck(`where "${until.mark}" is`);
        if (/\blast\b/.test(mark)) {
            if (!this.ahead.length) throw fails("no marker ahead");
            return this.unworked() - this.ahead[this.ahead.length - 1]! - short;
        }
        // In the round, the marker after the last segment is the round's start.
        if (!this.ahead.length && !this.round) throw fails(`no marker ahead for "${until.mark}"`);
        return this.left - short;
    }

    reach(until: Until): void {
        if (until.to === "end") return this.toLast(0);
        if (until.to === "last") return this.toLast(this.value(until.count));
        const distance = this.distance(until);
        if (distance < 0) throw fails(`already past the stop before "${until.mark}"`);
        if (/\bbor\b|\bend\b|\blast\b/i.test(until.mark)) return this.toLast(this.unworked() - distance);
        this.work({ uses: distance, leaves: distance });
    }

    // A stitch or a stretch "in pattern", which leaves as many as it uses.
    plain(node: Extract<Node, { type: "stitch" | "asSet" }>, alone: boolean): void {
        if (node.count) {
            const n = this.value(node.count);
            this.work({ uses: n, leaves: n });
        }
        if (node.until) this.reach(node.until);
        if (node.count || node.until) return;
        // "Knit." on its own is the whole row; "p" among others is one stitch.
        if (alone) this.toLast(0);
        else if (node.type === "stitch") this.work({ uses: 1, leaves: 1 });
        else throw cantCheck("how far to work in pattern");
    }

    group(node: Extract<Node, { type: "group" }>): void {
        if (node.times) {
            for (let i = this.value(node.times); i > 0 && !this.turned; i--) this.run(node.body);
            // "4 times more to last 2 sts" says both, so they have to agree.
            if (node.until && this.distance(node.until) !== 0) throw fails("the repeats don't end where the row says");
            return;
        }
        const until = node.until!;
        for (let i = 0; !this.turned; i++) {
            const distance = this.distance(until);
            if (distance === 0) return;
            if (distance < 0) throw fails("the repeat doesn't fit");
            const before = this.used;
            this.run(node.body);
            if (this.used === before || i >= MOST_REPEATS) throw cantCheck("a repeat that doesn't move along the row");
        }
    }

    run(nodes: Node[], alone = false): void {
        for (const node of nodes) {
            if (this.turned) throw cantCheck("instructions after the turn");
            switch (node.type) {
                case "stitch":
                case "asSet":
                    this.plain(node, alone && nodes.length === 1);
                    break;
                case "fixed":
                    this.work(OPS[node.op]!);
                    break;
                case "doubleStitch":
                    this.work({ uses: 1, leaves: 1 });
                    break;
                case "bindOff":
                    this.work({ uses: this.value(node.count), leaves: 0 });
                    break;
                case "castOn":
                    this.made += this.value(node.count);
                    break;
                case "turn":
                    this.turned = true;
                    break;
                case "group":
                    this.group(node);
                    break;
                case "marker":
                    this.marker(node.action);
            }
        }
    }

    marker(action: "place" | "slip" | "remove"): void {
        if (action === "place") {
            this.done.push(this.made);
            this.made = 0;
        } else if (action === "slip") {
            // At either end of a round it's the round's own marker.
            const atStart = !this.used && !this.done.length && this.left > 0;
            const atEnd = !this.left && !this.ahead.length;
            if (!(this.round && (atStart || atEnd))) this.slip();
        } else {
            if (this.left) throw fails("removes a marker it hasn't reached");
            const next = this.ahead.shift();
            if (next === undefined) throw fails("no marker to remove");
            this.left = next;
        }
    }
}

export function runRow(nodes: Node[], needle: Needle, size: Size = { index: 0, sizes: 1 }): Ran {
    const work = new Work(needle, size);
    try {
        work.run(nodes, true);
        if (!work.turned && work.unworked()) throw fails(`${work.unworked()} stitches left unworked`);
    } catch (error) {
        if (error instanceof Stop) return { status: error.status, reason: error.message };
        throw error;
    }
    const segments = [...work.done, work.made + work.left, ...work.ahead];
    const after = segments.reduce((a, b) => a + b, 0);
    return { status: "ok", needle: { segments, round: needle.round }, turned: work.turned, change: after - work.total };
}
