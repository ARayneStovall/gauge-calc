// Turns one row's wording into a tree of operations. It reads only ordinary
// knitting vocabulary, and stops at the first thing it doesn't know.
import { OPS } from "./ops.js";

// One number per size. A plain number has one entry, and null is a dash.
export type Count = (number | null)[];

export type Until =
    | { to: "end" }
    | { to: "last"; count: Count }
    | { to: "marker" | "before" | "past"; count?: Count; mark: string };

export type Node =
    | { type: "stitch"; op: "k" | "p" | "sl"; count?: Count; until?: Until }
    | { type: "fixed"; op: string }
    | { type: "marker"; action: "place" | "slip" | "remove" }
    | { type: "bindOff" | "castOn"; count: Count }
    // "work in pattern": taken to leave as many stitches as it uses, which lace
    // and cables needn't. A row with one is "assumed", never "ok".
    | { type: "asSet"; count?: Count; until?: Until }
    | { type: "turn" }
    | { type: "doubleStitch" }
    | { type: "group"; body: Node[]; times?: Count; until?: Until };

export type Parsed =
    | { ok: true; assumed: boolean; nodes: Node[] }
    | { ok: false; blockedAt: string };

const VALUE = String.raw`(?:\d+|[-–])`;
const LIST = String.raw`[([{]\s*${VALUE}(?:\s*[,/]\s*${VALUE})*\s*[)\]}]`;
// "5", "5 (6, 7) [8]", "- (18 / -)", "2 (3) (4)".
const COUNT = String.raw`(?:\d+(?![\d.]*["”])|[-–](?=\s*[([{]))(?:\s*${LIST}(?:\s*,?\s*${VALUE}(?=\s*[([{]))?)*`;
const WORD_TIMES: Record<string, number> = { once: 1, twice: 2 };
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

export function toCount(text: string): Count {
    return [...text.matchAll(/\d+|[-–]/g)].map(m => (/\d/.test(m[0]) ? Number(m[0]) : null));
}

const STS = String.raw`(?:\s*(?:sts?|stitch(?:es)?)\b)`;
// A distance, which may be spelled: "three stitches before the marker".
const AMOUNT = String.raw`(?:${COUNT}|(?:${NUMBER_WORDS.join("|")})\b)`;
const OF = String.raw`(?:\s+of\s+(?:(?:the|this)\s+)?(?:row|round|rnd|needle|instep|sole|heel)\b)?`;
const MARK = String.raw`(?:(?:the|next|first|last|second|third)\s+)*(?:(?!(?:and|then|to|turn|sm|pm)\b)[a-z]+\s+){0,3}?(?:marker|stm|m|BOR(?:\s+(?:marker|m))?|DS|gap|instep)\b`;
const END = String.raw`(?:the\s+)?end(?:\s+of(?:\s+(?:the|this))?\s+(?:row|round|rnd|needle))?\b`;

class Reader {
    at = 0;
    constructor(readonly text: string) {}

    // Matches at the current position, after any spaces.
    eat(source: string): RegExpExecArray | null {
        const re = new RegExp(String.raw`\s*(?:${source})`, "iy");
        re.lastIndex = this.at;
        const match = re.exec(this.text);
        if (match) this.at = re.lastIndex;
        return match;
    }

    done(): boolean {
        return !this.text.slice(this.at).trim();
    }
}

function toAmount(text: string): Count {
    const word = NUMBER_WORDS.indexOf(text.toLowerCase());
    return word < 0 ? toCount(text) : [word + 1];
}

function readUntil(reader: Reader): Until | null {
    // "knit all", "purl all the sts", "knit across round".
    if (reader.eat(String.raw`all(?:\s+(?:the\s+)?(?:sts?|stitch(?:es)?))?\b(?!\s+(?:the\s+)?(?:\d|DS\b))`)) return { to: "end" };
    if (reader.eat(String.raw`(?:across|around)(?:\s+(?:the\s+)?(?:row|round|rnd))?\b(?!\s+(?:these|the|to|all|gusset|heel|sleeve|top)\b)`)) return { to: "end" };
    const start = reader.at;
    if (!reader.eat(String.raw`(?:(?:un)?til(?:l)?|to)\b`)) return null;
    if (reader.eat(END)) return { to: "end" };
    const last = reader.eat(String.raw`(?:the\s+)?last\s+(?:(${AMOUNT})${STS}?|(?:sts?|stitch)\b)${OF}`);
    if (last) return { to: "last", count: last[1] ? toAmount(last[1]) : [1] };
    const remain = reader.eat(String.raw`(${AMOUNT})${STS}?\s+(?:rem(?:ain(?:s|ing)?)?\b|from\s+${END})`);
    if (remain) return { to: "last", count: toAmount(remain[1]!) };
    const near = reader.eat(String.raw`(${AMOUNT})${STS}?\s+(before|bef|past)\s+(${MARK}|${END})`);
    if (near) {
        const side = near[2]!.toLowerCase() === "past" ? "past" : "before";
        return { to: side, count: toAmount(near[1]!), mark: near[3]! };
    }
    const mark = reader.eat(`(${MARK})`);
    if (mark) return { to: "marker", mark: mark[1]! };
    reader.at = start;
    return null;
}

// How often a bracketed or starred group is worked.
function readTimes(reader: Reader): { times?: Count; until?: Until } | null {
    const counted = reader.eat(String.raw`(?:(?:x|×)\s*(${COUNT})|(?:a\s+total\s+of\s+)?(${COUNT})\s*(?:more\s+)?times?\b)`);
    if (counted) {
        const more = /more/i.test(counted[0]) || reader.eat(String.raw`more\b`);
        const times = toCount(counted[1] ?? counted[2]!);
        return { times: more ? times.map(n => (n === null ? null : n + 1)) : times };
    }
    const word = reader.eat(String.raw`(once|twice)(?:\s+more)?\b|(${NUMBER_WORDS.join("|")})\s+(?:more\s+)?times\b`);
    if (word) {
        const times = word[1] ? WORD_TIMES[word[1].toLowerCase()]! : NUMBER_WORDS.indexOf(word[2]!.toLowerCase()) + 1;
        return { times: [/more/i.test(word[0]) ? times + 1 : times] };
    }
    const until = readUntil(reader);
    return until ? { until } : null;
}

// Names that are longer go first, so "m1lp" isn't read as "m1l".
const FIXED = Object.keys(OPS).sort((a, b) => b.length - a.length).join("|");
// Ways of working a stitch that don't change how many there are.
const HOW = String.raw`(?:\s*(?:pwyif|pwyib|wyif|wyib|pwise|kwise|purlwise|knitwise|tbl|through\s+(?:the\s+)?back\s+loops?)\b)`;

// "in pattern", "as established", "in the established rib pattern (k2, p2)".
const AS_SET = String.raw`(?:(?:in|as)\s+(?:(?:the|a)\s+)?(?:(?:established|est\.?|set)(?:\s+(?:(?:rib(?:bing)?|stitch|st|lace|cable)\s+)?(?:pattern|patt?)\b)?|(?:(?:rib(?:bing)?|stitch|st|lace|cable)\s+)?(?:pattern|patt?)\b(?:\s+as\s+(?:established|est\.?|set)\b)?)(?:\s*\((?:[kp]\d+[,\s]*)+\))?)`;

function readAsSet(reader: Reader): Node | null {
    const start = reader.at;
    if (!reader.eat(String.raw`(?:work|continue|cont\.?|knit|k)\b`)) return null;
    const count = reader.eat(`(?:(?:the\\s+)?next\\s+)?(${COUNT})${STS}`);
    reader.eat(String.raw`(?:even|across)\b`);
    const before = reader.eat(AS_SET);
    let until = readUntil(reader);
    const after = reader.eat(AS_SET);
    until ??= readUntil(reader);
    if (!before && !after) {
        reader.at = start;
        return null;
    }
    return { type: "asSet", ...(count ? { count: toCount(count[1]!) } : {}), ...(until ? { until } : {}) };
}

function readOne(reader: Reader): Node | null {
    const asSet = readAsSet(reader);
    if (asSet) return asSet;
    const fixed = reader.eat(String.raw`(${FIXED})(?:(?<=m1[lr])-?[pfb]|(?<=2tog)[lr])?(?![a-z0-9])${HOW}*`);
    if (fixed) return { type: "fixed", op: fixed[1]!.toLowerCase() };
    const marker = reader.eat(String.raw`(pm|sm|slm|rm|(?:place|slip|remove)\s+(?:(?:the|a|new|next|BOR)\s+)*(?:marker|m))\b`);
    if (marker) {
        const word = marker[1]!.toLowerCase();
        // A name or a purpose: "PM (shoulder)", "PM to mark the beginning of the round".
        reader.eat(String.raw`\([a-z ]+\)|to\s+mark\s+(?:the\s+)?(?:beginning|start|end)(?:\s+of\s+(?:the\s+)?(?:round|row))?`);
        return { type: "marker", action: word[0] === "p" ? "place" : word[0] === "r" ? "remove" : "slip" };
    }
    const edge = reader.eat(String.raw`(bind[- ]?\s?off|cast[- ]off|BO|cast[- ]on|CO)\b\s*(?:the\s+)?(?:next\s+)?(${COUNT})(?:${STS})?`);
    if (edge) return { type: /^(?:ca.*on|co)$/i.test(edge[1]!) ? "castOn" : "bindOff", count: toCount(edge[2]!) };
    if (reader.eat(String.raw`(?:wrap\s*(?:and|&)\s*turn|w\s*&\s*t|turn(?:\s+(?:the\s+)?work)?|tw)\b`)) return { type: "turn" };
    // Making one, in short or in full ("slip first stitch and create double
    // stitch"), or working one, which is a single stitch ("knit through both
    // legs of double stitch").
    if (reader.eat(String.raw`(?:(?:slip|sl)\s+(?:the\s+)?(?:first|next|1st|1)\s+(?:st|stitch)\s*(?:,|and|then)\s*)?(?:(?:make|create|work)\s+(?:a\s+)?)?(?:MDS\b|DS\b|double\s+stitch\b)`)) return { type: "doubleStitch" };
    if (reader.eat(String.raw`(?:knit|purl|k|p)\s+through\s+both\s+legs\s+of\s+(?:the\s+)?(?:DS|double\s+stitch)\b`)) return { type: "doubleStitch" };
    const stitch = reader.eat(String.raw`(knit|purl|slip|sl|k|p)(?![a-z])`);
    if (!stitch) return null;
    const word = stitch[1]!.toLowerCase();
    const op = word.startsWith("k") ? "k" : word.startsWith("p") ? "p" : "sl";
    const count = reader.eat(`(${COUNT})`);
    reader.eat(String.raw`(?:(?:the\s+)?(?:next\s+)?(?:sts?|stitch(?:es)?)\b)`);
    reader.eat(`${HOW}+`);
    const until = readUntil(reader);
    reader.eat(`${HOW}+`);
    return {
        type: "stitch", op,
        ...(count ? { count: toCount(count[1]!) } : {}),
        ...(until ? { until } : {}),
    };
}

// Notes about the row that aren't instructions, checked against it later.
const NOTE = String.raw`[([–—-]?\s*\+?(?:${COUNT})${STS}?\s*(?:(?:have\s+been\s+)?(?:inc(?:'d|’d|reased)?|dec(?:'d|’d|reased)?|remain(?:ing)?|sts?\b|on\s+(?:the\s+)?needles?|at\s+(?:the\s+)?end)\b)[^.)\]]{0,30}[)\]]?`;

// "rep from *", "repeat from * to *", "rep *-*".
const REPEAT = String.raw`(?:rep(?:eat)?\b\.?(?:\s+(?:from\s+)?\*+(?:\s*(?:to|-|–|_)\s*\*+)?)?)`;

function readSequence(reader: Reader, close: string | null): Node[] {
    const nodes: Node[] = [];
    for (;;) {
        reader.eat(String.raw`(?:(?:[,;]|and\b|then\b|slipping\s+(?:all\s+)?markers(?:\s+as\s+you\s+(?:go|come\s+to\s+them))?)\s*)+`);
        if (close && reader.eat(close)) return nodes;
        const bracket = reader.eat(String.raw`([([])(?!\s*(?:${VALUE}))`);
        if (bracket) {
            const inner = new Reader(reader.text);
            inner.at = reader.at;
            const body = readSequence(inner, bracket[1] === "(" ? String.raw`\)` : String.raw`\]`);
            if (body.length && reader.text.slice(0, inner.at).trimEnd().match(/[)\]]$/)) {
                reader.at = inner.at;
                nodes.push({ type: "group", body, ...(readTimes(reader) ?? { times: [1] }) });
                continue;
            }
            reader.at = bracket.index;
            return nodes;
        }
        const star = reader.at;
        if (close !== String.raw`\*` && reader.eat(String.raw`\*+`)) {
            const body = readSequence(reader, String.raw`\*`);
            const repeat = reader.eat(String.raw`[,;]?\s*${REPEAT}`);
            const times = readTimes(reader);
            // "4 times more to last 2 sts" says both.
            const stop = times?.times ? readUntil(reader) : null;
            if (body.length && (times || repeat)) {
                nodes.push({ type: "group", body, ...(times ?? { until: { to: "end" } }), ...(stop ? { until: stop } : {}) });
                continue;
            }
            reader.at = star;
            return nodes;
        }
        // "k2, p2; rep from * to end": the closing star is left out.
        if (close === String.raw`\*` && reader.eat(String.raw`(?=rep(?:eat)?\b)`)) return nodes;
        const node = readOne(reader);
        if (!node) return nodes;
        nodes.push(node);
    }
}

function isAssumed(node: Node): boolean {
    return node.type === "asSet" || (node.type === "group" && node.body.some(isAssumed));
}

export function parseRow(row: string): Parsed {
    const reader = new Reader(row);
    const nodes = readSequence(reader, null);
    while (reader.eat(String.raw`(?:${NOTE}|[.,;:])`)) { /* notes and stops */ }
    if (nodes.length && reader.done()) return { ok: true, assumed: nodes.some(isAssumed), nodes };
    return { ok: false, blockedAt: row.slice(reader.at).trim() };
}
