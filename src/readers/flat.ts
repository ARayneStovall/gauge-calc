import type { MatchContext } from "../rules/matchRules.js";
import type { Gauge, YokeResult } from "../types.js";
import { readFlatVest } from "../patterns/flatVest.js";

// Construction entry point for pieces worked flat and joined after shaping.
export function readFlatPieces(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    return context.resolved ? readFlatVest(context, pattern, knitter) : null;
}
