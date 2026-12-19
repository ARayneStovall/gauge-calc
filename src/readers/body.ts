import type { MatchContext } from "../rules/matchRules.js";
import type { Gauge, YokeResult } from "../types.js";
import { readSplitBody } from "../patterns/splitBody.js";
import { readVNeckTank } from "../patterns/vNeckTank.js";

// Construction entry point for garments split from the hem or worked bottom up
// in two halves. The pattern-specific readers remain fallback while migrations
// move into construction-only code.
export function readBottomUpBody(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    return context.resolved
        ? readSplitBody(context, pattern, knitter) ?? readVNeckTank(context, pattern, knitter)
        : null;
}
