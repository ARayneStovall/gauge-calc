import type { MatchContext } from "../rules/matchRules.js";
import type { Gauge, YokeResult } from "../types.js";
import { readMarkedYoke } from "../patterns/yoke.js";
import { readSetupRaglan } from "../patterns/setupRaglan.js";
import { readMeasuredRaglan } from "../patterns/measuredRaglan.js";
import { readShortRowRaglan } from "../patterns/shortRowRaglan.js";

// Construction entry point for top-down raglans. It currently delegates to the
// two general marked/setup readers while their exact-pattern readers remain
// available as fallback.
export function readTopDownYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const sized = context.resolved
        ? readMarkedYoke(context, pattern, knitter) ?? readSetupRaglan(context, pattern, knitter)
        : null;
    return sized
        ?? readMeasuredRaglan(context, pattern, knitter)
        ?? (context.resolved ? readShortRowRaglan(context, pattern, knitter) : null);
}
