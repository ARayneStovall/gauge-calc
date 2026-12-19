import type { MatchContext } from "../rules/matchRules.js";
import { rescaleCount } from "../rules/rescale.js";
import { findInText, pick, Placements, result, type Gauge, type Printed, type TextRange, type YokeResult } from "./placements.js";

// Socks knit from the toe up with a short-row heel and a heel flap worked over
// the gusset, like Utsubo: the toe increases 4 stitches every other round from a
// Turkish cast-on, half the round becomes the heel, the gusset adds a stitch each
// side of it every other round, the heel is turned in short rows, the flap
// decreases the gusset away again, and the leg is shaped in short rows on each
// half. The toe's round decides the halves; the gusset's rounds decide the rest.

export interface ToeUpSock {
    castOn: number;
    // Rounds 1 and 2 repeated "N more times", and the gusset's rounds 3 and 4.
    toeMore: number;
    gussetMore: number;
    // Short rows: the heel turn, then each half of the leg.
    turnRows: number;
    legRows: number;
    instepRows: number;
}

export function toeUpSockCounts(s: ToeUpSock) {
    const toe = s.castOn + 4 * (s.toeMore + 1);
    const half = toe / 2;
    // Gusset round 1, then rounds 3 and 4 once and N more times.
    const gussetRounds = s.gussetMore + 2;
    return {
        toe, half, gussetRounds,
        heelSide: half + 2 * gussetRounds, total: toe + 2 * gussetRounds,
        turnDs: (s.turnRows - 1) / 2,
        // "(k1, slip 1 purlwise) N times", then "p" or "k" N.
        flapTimes: half / 2 - 1, flapPlain: half - 2,
        // One gusset stitch is left each side.
        flapMore: gussetRounds - 2, flapEnd: half + 2,
        legDsRight: s.legRows / 2 - 1, legDsLeft: s.legRows / 2,
        instepDsRight: s.instepRows / 2 - 1, instepDsLeft: s.instepRows / 2,
    };
}

// A gauge above this is a slip of the keyboard.
const MOST_PER_4_IN = 200;
const oddUp = (n: number) => n % 2 ? n : n + 1;
// The heel turn's rows, for a heel of `half` stitches: about half of them, and
// odd, so the turn ends on a right-side row.
const turnRowsFor = (half: number) => oddUp(half / 2 + 2);

export function rescaleToeUpSock(old: ToeUpSock, pattern: Gauge, knitter: Gauge): ToeUpSock | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.sts <= MOST_PER_4_IN)) return null;
    const was = toeUpSockCounts(old);
    const wider = (n: number) => n * knitter.sts / pattern.sts;
    const castOn = rescaleCount(pattern.sts, knitter.sts, old.castOn, 4, "sock", "cast-on");
    if (castOn < 4 || castOn % 4 !== 0) return null;
    // The toe's increase rounds that come nearest its width, at least the one
    // written out.
    const toeRounds = Math.max(1, Math.round((wider(was.toe) - castOn) / 4));
    // The gusset is the instep's height, around the foot, so it goes by the
    // stitches too: at least round 1 and rounds 3 and 4 once.
    const gussetRounds = Math.max(2, Math.round(wider(was.gussetRounds)));
    const half = (castOn + 4 * toeRounds) / 2;
    // Each size keeps its own rows on top of the rule (the largest turns 2 more).
    const turnRows = turnRowsFor(half) + old.turnRows - turnRowsFor(was.half);
    const legRows = turnRows + old.legRows - old.turnRows;
    // Each half needs a double stitch on either side, so the front works at
    // least 4 rows (a small sock at a loose gauge would otherwise get 2).
    const instepRows = Math.max(4, legRows + old.instepRows - old.legRows);
    if (turnRows < 3) return null;
    return { castOn, toeMore: toeRounds - 1, gussetMore: gussetRounds - 2, turnRows, legRows, instepRows };
}

// Utsubo's wording, in the order it comes, each "#" a list with every size.
const PHRASES = {
    castOn: "make # wraps to CO # sts",
    sides: "as follows: # sts each on two sides",
    needles: "The first # sts on the first needle, and # sts each on the other two",
    toe: "Repeat Rounds 1 & 2, # more times, until you have # sts total",
    gusset: "Repeat Rounds 3 & 4, # more times. # sts on the heel side of the sock; # sts total",
    turn: "until you have completed # rows, ending with a RS row. You will have # DSes on each side",
    transition: "purl all the # DS",
    flap: "(k1, slip 1 purlwise) # times, SSK, turn. 1 gusset st decreased. Row 2 (WS): Slip 1 purlwise, p#, p2tog",
    flapMore: "Repeat Rows 1 & 2, # more times, until all but one of the gusset stitches on each side have been decreased. # sts on the heel",
    legHalf: "continue working on the # sts of the heel",
    legFlap: "(k1, slip 1 purlwise) # times, SSK, turn",
    legPlain: "k#, k2tog",
    legRows: "until you have completed # rows",
    legDs: "you will have # DS to the right",
    legDsLeft: "and # DS to the left",
    instep: "only on the # sts of front side",
    instepRows: "until you have completed # rows",
    instepDs: "you will have # DS to the right",
    instepDsLeft: "and # DS to the left",
    edging: "heel gap). # sts.",
};

type Found = Record<keyof typeof PHRASES, NonNullable<ReturnType<typeof findInText>>>;
type Count = (s: ToeUpSock, c: ReturnType<typeof toeUpSockCounts>) => number;

const CAST_ON_LINES: Array<[keyof typeof PHRASES, number, Count]> = [
    ["castOn", 0, s => s.castOn / 2], ["castOn", 1, s => s.castOn],
    ["sides", 0, s => s.castOn / 2], ["needles", 0, s => s.castOn / 2], ["needles", 1, s => s.castOn / 4],
];
const LINES: Array<[keyof typeof PHRASES, number, Count, boolean?]> = [
    ["toe", 0, s => s.toeMore, true], ["toe", 1, (_, c) => c.toe],
    ["gusset", 0, s => s.gussetMore, true], ["gusset", 1, (_, c) => c.heelSide], ["gusset", 2, (_, c) => c.total],
    ["turn", 0, s => s.turnRows], ["turn", 1, (_, c) => c.turnDs], ["transition", 0, (_, c) => c.turnDs],
    ["flap", 0, (_, c) => c.flapTimes], ["flap", 1, (_, c) => c.flapPlain],
    ["flapMore", 0, (_, c) => c.flapMore, true], ["flapMore", 1, (_, c) => c.flapEnd],
    ["legHalf", 0, (_, c) => c.half], ["legFlap", 0, (_, c) => c.flapTimes], ["legPlain", 0, (_, c) => c.flapPlain],
    ["legRows", 0, s => s.legRows], ["legDs", 0, (_, c) => c.legDsRight], ["legDsLeft", 0, (_, c) => c.legDsLeft],
    ["instep", 0, (_, c) => c.half], ["instepRows", 0, s => s.instepRows],
    ["instepDs", 0, (_, c) => c.instepDsRight], ["instepDsLeft", 0, (_, c) => c.instepDsLeft],
    ["edging", 0, (_, c) => c.toe],
];

function readSize(text: string, found: Found, size: number): { old: ToeUpSock; printed: Map<string, Printed> } | null {
    const printed = new Map<string, Printed>();
    for (const [key, group] of [...CAST_ON_LINES, ...LINES]) {
        const value = pick(text, found[key].groups[group]!, size);
        if (!value) return null;
        printed.set(`${key}/${group}`, value);
    }
    const value = (key: string) => printed.get(key)!.value;
    const old: ToeUpSock = {
        castOn: value("castOn/1"), toeMore: value("toe/0"), gussetMore: value("gusset/0"),
        turnRows: value("turn/0"), legRows: value("legRows/0"), instepRows: value("instepRows/0"),
    };
    // The toe's increases reach its round, the halves split evenly on the needles
    // (a cast-on of a multiple of 4 keeps them even), and the short rows end on
    // the side the pattern says.
    if (old.castOn % 4 || old.turnRows % 2 === 0 || old.legRows % 2 || old.instepRows % 2) return null;
    const counts = toeUpSockCounts(old);
    return [...CAST_ON_LINES, ...LINES].every(([key, group, count]) => value(`${key}/${group}`) === count(old, counts)) ? { old, printed } : null;
}

export function readToeUpSock(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    if (!context.resolved) return null;
    const { position, totalSizes: sizes } = context.resolved;
    const { patternText: text } = context;
    const found = {} as Found;
    let at = 0;
    for (const [key, phrase] of Object.entries(PHRASES)) {
        const match = findInText(text, phrase, sizes, at);
        if (!match) return null;
        found[key as keyof typeof PHRASES] = match;
        at = match.end;
    }
    // Every size has to add up, or this isn't what was read.
    const all = [];
    for (let size = 1; size <= sizes; size++) {
        const sock = readSize(text, found, size);
        if (!sock) return null;
        all.push(sock);
    }
    const own = all[position - 1];
    if (!own) return null;

    const fresh = rescaleToeUpSock(own.old, pattern, knitter);
    if (!fresh) return null;
    const was = toeUpSockCounts(own.old);
    const now = toeUpSockCounts(fresh);
    const placements = new Placements();
    for (const [key, group, count] of CAST_ON_LINES) {
        const from = count(own.old, was);
        const to = count(fresh, now);
        if (from !== to) placements.add(own.printed.get(`${key}/${group}`), from, to);
    }
    for (const [key, group, count, isTimes] of LINES) {
        const printed: Printed | undefined = own.printed.get(`${key}/${group}`);
        if (isTimes) placements.addTimes(printed, count(own.old, was), count(fresh, now));
        else placements.add(printed, count(own.old, was), count(fresh, now));
    }
    const placed = result(placements, [
        [own.old.castOn, fresh.castOn], [was.toe, now.toe], [was.total, now.total], [was.heelSide, now.heelSide], [was.flapEnd, now.flapEnd], [was.half, now.half],
    ]);
    // Lengths in inches and the short rows' examples ("2 sts before marker")
    // stay as printed.
    const settled: TextRange = { start: found.castOn.start, end: found.edging.end };
    return placed && { ...placed, settled: [settled], countsWithin: settled };
}
