import type { MatchContext } from "../rules/matchRules.js";
import { findInText, pick, readPhrase, type Printed } from "./placements.js";

// How top-down raglan patterns word the parts of their yoke. Each slot is a
// short list of phrasings of the same thing, in readPhrase's notation ("#" for
// a list of numbers, one per size). A new way of saying one is another row,
// not another reader. Which of the numbers found is the one meant is decided by
// whether the stitches add up (raglanModel.ts), not by the order of the rows.

const STS = "(?:sts|stitches)";
const AND = "(?:&|and)";
const RND = "(?:rounds?|rnds?)";

// The numbers a phrase gives, by what each one is.
export interface Row<Names extends string> {
    phrase: string;
    names: Names[];
}

type Slot<Names extends string> = Array<Row<Names>>;

// "Repeat rounds 1 & 2 # more times": how often the increase rounds are worked
// again, or in all.
export const INCREASE_REPEATS: Slot<"times"> = [
    { phrase: `rep(?:eat)? (?:the )?(?:raglan )?${RND} 1 ${AND} 2 # more times`, names: ["times"] },
    { phrase: `rep(?:eat)? (?:the )?(?:raglan )?${RND} 1 ${AND} 2 another # times`, names: ["times"] },
    { phrase: `(?:work|rep(?:eat)?) (?:the )?(?:raglan )?${RND} 1 ${AND} 2 a total of # times`, names: ["times"] },
    { phrase: `rep(?:eat)? (?:these|the last|last) (?:two|2) ${RND} # (?:more )?times`, names: ["times"] },
];

// The same for short rows worked back and forth in pairs.
export const SHORT_ROW_REPEATS: Slot<"times"> = [
    { phrase: `repeat (?:short )?rows 3 ${AND} 4 another # more times`, names: ["times"] },
    { phrase: `repeat (?:short )?rows 3 ${AND} 4 # more times`, names: ["times"] },
    { phrase: `repeat (?:short )?rows 3 ${AND} 4 another # times`, names: ["times"] },
];

// The stitches the round has when the increases start.
export const START_TOTAL: Slot<"start"> = [
    { phrase: String.raw`\[# ${STS}\]`, names: ["start"] },
    { phrase: `(?:you (?:should )?(?:now )?have|there are) # ${STS} (?:on|in) (?:the|your) (?:round|needles)`, names: ["start"] },
    { phrase: `= # ${STS}`, names: ["start"] },
    // After short rows that raised the neck: "(32 sts inc'd; 112 (116, 120) sts)".
    { phrase: String.raw`\(\d+ ${STS} inc(?:reased|['’]d); # ${STS}\)`, names: ["start"] },
];

// The parts the increases start from, when the pattern gives them.
export const START_PARTS: Slot<"frontBack" | "sleeve"> = [
    { phrase: `# ${STS} each (?:front ${AND} back|back ${AND} front|front/back)[;,.]? # ${STS} each sleeve`, names: ["frontBack", "sleeve"] },
];

const PM = "(?:pm|place marker)";

// The same parts when the round is marked out in one go: "K 25 (28, 32), pm,
// K 8 (8, 10), pm". Written once for the front and back and once for the sleeve.
export const MARKED_PARTS: Slot<"frontBack" | "sleeve"> = [
    { phrase: `(?:K|knit) #,? ${PM},? (?:K|knit) #,? ${PM}`, names: ["frontBack", "sleeve"] },
];

// The round marked out from the middle of the back, so it starts with half the
// back and ends the round in the other half: sleeve, front and back, sleeve.
export const MARKED_FROM_BACK_CENTRE: Slot<"half" | "sleeve" | "frontBack" | "otherSleeve"> = [
    { phrase: `(?:K|knit) #,? ${PM},? (?:K|knit) #,? ${PM},? (?:K|knit) #,? ${PM},? (?:K|knit) #,? ${PM}`, names: ["half", "sleeve", "frontBack", "otherSleeve"] },
];

// The stitches cast on for the neckband.
export const CAST_ON: Slot<"castOn"> = [
    { phrase: `(?:CO|cast on) # ${STS}`, names: ["castOn"] },
];

// "K 6, m1L, rep from * 16 times, K 2 to end of round": the increases spread
// evenly round the neckband to make the start. A size that needs none has a
// dash in each list.
const EVEN_ROUND_PHRASES = ["K", "knit"].flatMap(knit => ["m1L", "m1R", "m1", "M1", "inc 1", "kfb"].flatMap(increase => ["rep", "repeat"].map(
    repeat => `${knit} #, ${increase}, ${repeat} from * # times, ${knit} # to end`)));

export interface EvenRound {
    between: Printed;
    times: Printed;
    rest: Printed;
}

export function readEvenRounds(context: MatchContext): EvenRound[] {
    const { resolved } = context;
    if (!resolved) return [];
    // A size with nothing to do has "--" in its place: one size, kept as long as it was.
    const patternText = context.patternText.replaceAll("--", "- ");
    const found: EvenRound[] = [];
    for (const phrase of EVEN_ROUND_PHRASES) {
        for (let from = 0; ;) {
            const match = findInText(patternText, phrase, resolved.totalSizes, from);
            if (!match) break;
            from = match.end;
            const [between, times, rest] = match.groups.map(group => pick(patternText, group, resolved.position));
            if (between && times && rest) found.push({ between, times, rest });
        }
    }
    return found;
}

// "(8 sts increased)": the stitches each increase round adds. It doesn't change
// with the gauge, so it's only worth finding to leave alone.
export function readIncreasedBy(context: MatchContext): Printed[] {
    return [...context.patternText.matchAll(new RegExp(String.raw`\((\d+)\s*${STS}\s+increased`, "dgi"))]
        .map(match => ({ value: Number(match[1]), offset: match.indices![1]![0] }));
}

// The round at the split, with its parts.
export const SPLIT_PARTS: Slot<"total" | "frontBack" | "sleeve"> = [
    { phrase: `# ${STS}[:;]? # ${STS} (?:(?:on|for) )?each (?:front ${AND} back|back ${AND} front|front/back)[;,.]? # ${STS} (?:(?:on|for) )?each sleeve`, names: ["total", "frontBack", "sleeve"] },
    { phrase: `# total ${STS}[;:,]? # ${STS} (?:at|on) each sleeve[;,]? # ${STS} (?:at|on) each front ${AND} back`, names: ["total", "sleeve", "frontBack"] },
];

// Stitches cast on under each arm.
export const UNDERARM: Slot<"underarm"> = [
    { phrase: `(?:CO|cast on) # ${STS} (?:for|under) (?:the |each )?(?:underarm|sleeve|arm)`, names: ["underarm"] },
    { phrase: `(?:CO|cast on) # underarm ${STS}`, names: ["underarm"] },
    { phrase: `backwards? loop (?:method )?(?:to )?(?:CO|cast on) # ${STS}`, names: ["underarm"] },
];

// The round once the sleeves are held.
export const ON_NEEDLES: Slot<"onNeedles"> = [
    { phrase: `# ${STS} on (?:the|your) needles`, names: ["onNeedles"] },
    { phrase: `you (?:should )?(?:now )?have # ${STS}`, names: ["onNeedles"] },
    { phrase: `# ${STS} remain for (?:the )?body`, names: ["onNeedles"] },
];

// The sleeve stitches taken off to wait.
export const SLEEVE_HELD: Slot<"sleeve"> = [
    { phrase: `(?:place|put) # ${STS} of one sleeve`, names: ["sleeve"] },
    { phrase: `(?:place|put) # held sleeve ${STS}`, names: ["sleeve"] },
];

// Stitches picked up under the arm: all of them in one go, or half each side.
export const SLEEVE_PICKUP: Slot<"pickUp"> = [
    { phrase: `pick up and knit # (?:more )?${STS} in (?:the )?underarm`, names: ["pickUp"] },
    { phrase: `pick up and knit # ${STS} from the cast[- ]on edge under the arm`, names: ["pickUp"] },
];

// The sleeve with its underarm picked up.
export const ARM_TOTAL: Slot<"arm"> = [
    { phrase: `more ${STS} in (?:the )?underarm\\s*[—–-]\\s*# ${STS}`, names: ["arm"] },
    { phrase: `# ${STS} total`, names: ["arm"] },
];

// The sleeve's decreases, written once and then repeated, and where they end.
// "Every" is only there when the pattern says how often.
export const SLEEVE_DECREASE_EVERY: Slot<"every" | "times" | "end"> = [
    { phrase: `rep(?:eat)? (?:the )?dec(?:rease)? ${RND} every # ${RND} # more times\\s*[—–-]?\\s*# ${STS} remain`, names: ["every", "times", "end"] },
];
export const SLEEVE_DECREASE: Slot<"times" | "end"> = [
    { phrase: `rep(?:eat)? (?:the )?last \\w+ ${RND} # more times\\.?\\s*# ${STS} remain`, names: ["times", "end"] },
];

export interface Found<Names extends string> {
    row: Row<Names>;
    // The knitter's size's number for each name, one entry per match.
    matches: Array<Record<Names, Printed>>;
}

// Every row of a slot that is found at least once, in the order of the table.
export function readSlot<Names extends string>(context: MatchContext, slot: Slot<Names>): Array<Found<Names>> {
    const found: Array<Found<Names>> = [];
    for (const row of slot) {
        const matches = readPhrase(context, row.phrase).map(printed => Object.fromEntries(row.names.map((name, i) => [name, printed[i]!])) as Record<Names, Printed>);
        if (matches.length) found.push({ row, matches });
    }
    return found;
}
