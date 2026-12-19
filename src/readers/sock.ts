import type { MatchContext } from "../rules/matchRules.js";
import type { Gauge, YokeResult } from "../types.js";
import { readToeUpSock } from "../patterns/toeUpSock.js";

// The sock reader handles toe-up construction as a coupled set of counts.
// Other sock sections continue through the shared heel, toe and shaping rules.
export function readSock(context: MatchContext, pattern: Gauge, knitter: Gauge): YokeResult | null {
    return readToeUpSock(context, pattern, knitter);
}
