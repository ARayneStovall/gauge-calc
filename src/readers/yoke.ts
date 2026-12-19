import type { MatchContext } from "../rules/matchRules.js";
import type { Gauge, YokeResult } from "../types.js";
import { readCardigan, readMarkedYoke, readPanelYoke } from "../patterns/yoke.js";
import { readSetupRaglan } from "../patterns/setupRaglan.js";
import { readMeasuredRaglan } from "../patterns/measuredRaglan.js";
import { readShortRowRaglan } from "../patterns/shortRowRaglan.js";
import { readSlitHemRaglan } from "../patterns/slitHemRaglan.js";
import { readRibRaglan } from "../patterns/ribRaglan.js";
import { readVNeckYoke } from "../patterns/vNeckYoke.js";
import { readCollarYoke } from "../patterns/collarYoke.js";
import { readChartYoke } from "../patterns/chartYoke.js";

// Construction entry point for top-down raglans. It delegates to the yoke
// features while the existing pattern fallback chain remains available.
export function readTopDownYoke(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    const sized = context.resolved
        ? readMarkedYoke(context, pattern, knitter)
            ?? readPanelYoke(context, pattern, knitter)
            ?? readVNeckYoke(context, pattern, knitter)
            ?? readSetupRaglan(context, pattern, knitter)
            ?? readSlitHemRaglan(context, pattern, knitter)
            ?? readRibRaglan(context, pattern, knitter)
            ?? readCollarYoke(context, pattern, knitter)
            ?? readCardigan(context, pattern, knitter)
            ?? readChartYoke(context, pattern, knitter)
        : null;
    return sized
        ?? readMeasuredRaglan(context, pattern, knitter)
        ?? (context.resolved ? readShortRowRaglan(context, pattern, knitter) : null);
}
