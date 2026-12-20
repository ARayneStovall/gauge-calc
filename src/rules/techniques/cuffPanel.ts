// A panel down the front of a sock ("k6 (7, 8), p18 (18, 20), knit to end", as in
// tin can knits' RYE). It sits in the middle of the half that becomes the top of
// the foot, so it's worked out from the new cast-on: scaled on its own it could
// end up off-center, or wider than the half it's on.
import { everySize, readPhrase } from "../../patterns/placements.js";
import type { PlacedCount, Printed } from "../../types.js";
import type { MatchContext } from "../matchRules.js";
import type { SectionCounts } from "../../types.js";

// The stitches on each side of the panel, and the panel itself. The two sides
// have to match, so the panel takes the rounding. Null if there's no room.
export function rescalePanel(side: number, panel: number, newRound: number): { side: number; panel: number } | null {
    const half = 2 * side + panel;
    const newHalf = newRound / 2;
    if (!(side > 0 && panel > 0) || !Number.isInteger(newHalf)) return null;
    const newSide = Math.max(1, Math.round(side * newHalf / half));
    const newPanel = newHalf - 2 * newSide;
    return newPanel > 0 ? { side: newSide, panel: newPanel } : null;
}

interface CuffPanel {
    castOn: Printed;
    side: Printed;
    panel: Printed;
}

// Only panels in the middle of half the round in every size.
function readCuffPanels(context: MatchContext): CuffPanel[] {
    const castOns = readPhrase(context, "cast on#(?:sts|s(?:ti|\uFFFD)tches)").map(([castOn]) => castOn!);
    return readPhrase(context, "k#, p#, knit to end").flatMap(([side, panel]) => {
        const castOn = castOns.filter(({ offset }) => offset < side!.offset).at(-1);
        if (!castOn) return [];
        const [rounds, sides, panels] = [castOn, side!, panel!].map(printed => everySize(context, printed)) as [number[], number[], number[]];
        if (rounds.length !== context.resolved?.totalSizes || sides.length !== rounds.length || panels.length !== rounds.length) return [];
        return rounds.every((round, i) => 2 * (2 * sides[i]! + panels[i]!) === round) ? [{ castOn, side: side!, panel: panel! }] : [];
    });
}

// Every number a panel could take, before its new counts are known.
export function cuffPanelOffsets(context: MatchContext): Set<number> {
    return new Set(readCuffPanels(context).flatMap(({ castOn, side, panel }) => [castOn.offset, side.offset, panel.offset]));
}

// The parse can give a round with a panel an odd multiple, or none once the cuff
// is missing, and half of an odd round isn't a whole number of stitches. Every
// section on that round needs the same even one.
export function keepPanelRoundsEven<T extends SectionCounts>(sections: T[], context: MatchContext): T[] {
    const rounds = new Set(readCuffPanels(context).map(({ castOn }) => castOn.value));
    const multipleOf = (s: SectionCounts) => Number(s.repeat_multiple ?? 1) || 1;
    const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
    const shared = new Map([...rounds].map(round => [round, sections.filter(s => Number(s.stitch_count) === round).map(multipleOf).reduce((a, b) => a * b / gcd(a, b), 2)]));
    return sections.map(s => {
        const multiple = shared.get(Number(s.stitch_count));
        return multiple === undefined || multiple === multipleOf(s) ? s : { ...s, repeat_multiple: multiple };
    });
}

// `newRoundFor` gives the new count for the round that's cast on. That's placed
// as well, since the parse can miss the cuff, and a new panel doesn't fit the
// old cast-on. Each count comes with its cast-on, to name the part it's in.
export function findCuffPanel(context: MatchContext, newRoundFor: (castOn: Printed) => number | undefined): (PlacedCount & { castOn: Printed })[] {
    const placed = readCuffPanels(context).flatMap(({ castOn, side, panel }) => {
        const newRound = newRoundFor(castOn) ?? 0;
        const fresh = rescalePanel(side.value, panel.value, newRound);
        if (!fresh) return [];
        return [
            { offset: castOn.offset, from: castOn.value, to: newRound, castOn },
            { offset: side.offset, from: side.value, to: fresh.side, castOn },
            { offset: panel.offset, from: panel.value, to: fresh.panel, castOn },
        ];
    });
    // Each round the panel is in comes with the same cast-on.
    return [...new Map(placed.map(count => [count.offset, count])).values()];
}
