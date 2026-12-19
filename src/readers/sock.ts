import type { MatchContext } from "../rules/matchRules.js";
import { rescaleCount } from "../rules/rescale.js";
import type { Gauge, Printed, YokeResult } from "../types.js";
import { findInText, pick, Placements, result, type TextRange } from "../patterns/placements.js";

export interface ToeUpSock {
    castOn: number;
    // The increase rounds have already been shown once.
    toeMore: number;
    // The first gusset round and the next pair have already been worked once.
    gussetMore: number;
    // The heel turn, heel-side leg, and instep short rows.
    turnRows: number;
    legRows: number;
    instepRows: number;
}

export function toeUpSockCounts(s: ToeUpSock) {
    // Each toe increase round adds four; each gusset increase round adds two.
    const toe = s.castOn + 4 * (s.toeMore + 1);
    const half = toe / 2;
    const gussetRounds = s.gussetMore + 2;
    return {
        toe, half, gussetRounds,
        heelSide: half + 2 * gussetRounds, total: toe + 2 * gussetRounds,
        turnDs: (s.turnRows - 1) / 2,
        flapTimes: half / 2 - 1, flapPlain: half - 2,
        flapMore: gussetRounds - 2, flapEnd: half + 2,
        legDsRight: s.legRows / 2 - 1, legDsLeft: s.legRows / 2,
        instepDsRight: s.instepRows / 2 - 1, instepDsLeft: s.instepRows / 2,
    };
}

const MOST_PER_4_IN = 200;
const oddUp = (n: number) => n % 2 ? n : n + 1;
// Keep the heel turn on a right-side row.
const turnRowsFor = (half: number) => oddUp(half / 2 + 2);

export function rescaleToeUpSock(old: ToeUpSock, pattern: Gauge, knitter: Gauge): ToeUpSock | null {
    if (![pattern, knitter].every(gauge => gauge.sts > 0 && gauge.sts <= MOST_PER_4_IN)) return null;
    const was = toeUpSockCounts(old);
    const wider = (n: number) => n * knitter.sts / pattern.sts;
    // The cast-on divides evenly into both sides and three needles.
    const castOn = rescaleCount(pattern.sts, knitter.sts, old.castOn, 4, "sock", "cast-on");
    if (castOn < 4 || castOn % 4 !== 0) return null;
    const toeRounds = Math.max(1, Math.round((wider(was.toe) - castOn) / 4));
    // The gusset adds two stitches per round and wraps around the instep.
    const gussetRounds = Math.max(2, Math.round(wider(was.gussetRounds)));
    const half = (castOn + 4 * toeRounds) / 2;
    const turnRows = turnRowsFor(half) + old.turnRows - turnRowsFor(was.half);
    const legRows = turnRows + old.legRows - old.turnRows;
    const instepRows = Math.max(4, legRows + old.instepRows - old.legRows);
    if (turnRows < 3) return null;
    return { castOn, toeMore: toeRounds - 1, gussetMore: gussetRounds - 2, turnRows, legRows, instepRows };
}

const INSTRUCTIONS = {
    castOn: String.raw`make # (?:wraps|loops) to (?:CO|cast on) # (?:sts|stitches)`,
    sides: String.raw`as follows: # (?:sts|stitches) each on two sides`,
    needles: String.raw`The first # (?:sts|stitches) on the first needle, and # (?:sts|stitches) each on the other two`,
    toe: String.raw`(?:repeat|work) rounds? 1 (?:&|and) 2, # (?:more|additional) times,? (?:until you have|until you reach) # (?:sts|stitches) (?:total|in all)`,
    gusset: String.raw`(?:repeat|work) rounds? 3 (?:&|and) 4, # (?:more|additional) times[.] # (?:sts|stitches) on the heel side of the sock; # (?:sts|stitches) total`,
    turn: String.raw`(?:until you have completed|work) # rows,? (?:ending|finishing) with (?:a )?(?:RS|right-side) row[.]? (?:you will have|there will be) # (?:DSes|double stitches) on each side`,
    transition: String.raw`(?:purl|work) all (?:the )?# (?:DS|double stitches)`,
    flap: String.raw`(?:\(k1, slip 1 purlwise\)|k1, slip 1 purlwise) # times, SSK, turn[.] 1 gusset st(?:itch)? decreased[.] Row 2 \(WS\): Slip 1 purlwise, p#, p2tog`,
    flapMore: String.raw`(?:repeat|work) rows? 1 (?:&|and) 2, # (?:more|additional) times,? until all but one of the gusset stitches on each side have been decreased[.] # (?:sts|stitches) on the heel`,
    legHalf: String.raw`continue working on the # (?:sts|stitches) of the heel`,
    legFlap: String.raw`(?:\(k1, slip 1 purlwise\)|k1, slip 1 purlwise) # times, SSK, turn`,
    legPlain: String.raw`k#, k2tog`,
    legRows: String.raw`until you have completed # rows`,
    legDs: String.raw`you will have # (?:DS|double stitches) to the right`,
    legDsLeft: String.raw`and # (?:DS|double stitches) to the left`,
    instep: String.raw`only on the # (?:sts|stitches) of front side`,
    instepRows: String.raw`until you have completed # rows`,
    instepDs: String.raw`you will have # (?:DS|double stitches) to the right`,
    instepDsLeft: String.raw`and # (?:DS|double stitches) to the left`,
    edging: String.raw`heel gap\)[.] # (?:sts|stitches)[.]`,
};

// Keep the previous exact matcher until comparisons confirm the general reader.
const LEGACY_INSTRUCTIONS = {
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
} satisfies Record<keyof typeof INSTRUCTIONS, string>;

type SockInstruction = keyof typeof INSTRUCTIONS;
type Found = Record<SockInstruction, { groups: TextRange[]; start: number; end: number }>;
type Count = (s: ToeUpSock, c: ReturnType<typeof toeUpSockCounts>) => number;
type InstructionMatcher = (text: string, instruction: string, sizes: number, from?: number) => { groups: TextRange[]; start: number; end: number } | null;

function findSockInstruction(text: string, instruction: string, sizes: number, from = 0) {
    const number = String.raw`(?:-|\d+(?:\.\d+)?)(?![\d.])`;
    const list = String.raw`((?:[\s,()]*${number}){${sizes}}\)?)`;
    const source = instruction.replaceAll(" ", String.raw`\s+`).replaceAll("#", String.raw`\s*${list}\s*`);
    const regex = new RegExp(source, "dgi");
    regex.lastIndex = from;
    const match = regex.exec(text);
    if (!match) return null;
    return {
        groups: match.indices!.slice(1).map(group => ({ start: group![0], end: group![1] })),
        start: match.index,
        end: match.index + match[0].length,
    };
}

const CAST_ON_LINES: Array<[SockInstruction, number, Count]> = [
    ["castOn", 0, s => s.castOn / 2], ["castOn", 1, s => s.castOn],
    ["sides", 0, s => s.castOn / 2], ["needles", 0, s => s.castOn / 2], ["needles", 1, s => s.castOn / 4],
];
const LINES: Array<[SockInstruction, number, Count, boolean?]> = [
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
    if (old.castOn % 4 || old.turnRows % 2 === 0 || old.legRows % 2 || old.instepRows % 2) return null;
    const counts = toeUpSockCounts(old);
    return [...CAST_ON_LINES, ...LINES].every(([key, group, count]) => value(`${key}/${group}`) === count(old, counts)) ? { old, printed } : null;
}

function readToeUpSockWithMatcher(
    context: MatchContext,
    pattern: Gauge,
    knitter: Gauge,
    instructions: Record<SockInstruction, string>,
    matchInstruction: InstructionMatcher
): YokeResult | null {
    if (!context.resolved) return null;
    const { position, totalSizes: sizes } = context.resolved;
    const { patternText: text } = context;
    const found = {} as Found;
    let at = 0;
    for (const [key, instruction] of Object.entries(instructions)) {
        const match = matchInstruction(text, instruction, sizes, at);
        if (!match) return null;
        found[key as SockInstruction] = match;
        at = match.end;
    }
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
        const printed = own.printed.get(`${key}/${group}`);
        if (isTimes) placements.addTimes(printed, count(own.old, was), count(fresh, now));
        else placements.add(printed, count(own.old, was), count(fresh, now));
    }
    const placed = result(placements, [
        [own.old.castOn, fresh.castOn], [was.toe, now.toe], [was.total, now.total], [was.heelSide, now.heelSide], [was.flapEnd, now.flapEnd], [was.half, now.half],
    ]);
    const settled: TextRange = { start: found.castOn.start, end: found.edging.end };
    return placed && { ...placed, settled: [settled], countsWithin: settled };
}

export function readGeneralToeUpSock(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    return readToeUpSockWithMatcher(context, pattern, knitter, INSTRUCTIONS, findSockInstruction);
}

export function readToeUpSock(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    return readToeUpSockWithMatcher(context, pattern, knitter, LEGACY_INSTRUCTIONS, findInText);
}

export function readSock(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    return readGeneralToeUpSock(context, pattern, knitter);
}
