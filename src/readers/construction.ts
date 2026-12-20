import type { WorkingSection } from "../types.js";

export type Construction =
    | "top-down-yoke"
    | "bottom-up-body"
    | "flat-pieces"
    | "sock"
    | "unknown";

const SOCK = /\b(?:socks?|heel|toe)\b/i;
const TOP_DOWN_YOKE = /\b(?:top[- ]down|from the neck|neck down|raglan|yoke)\b/i;
const BOTTOM_UP_BODY = /\b(?:bottom[- ]up|from the hem|hem and split|split for (?:the )?(?:body|arm)|cast on(?: for)? (?:the )?(?:body|back))\b/i;
const FLAT_PIECES = /\b(?:worked flat|flat pieces?|left front|right front|both (?:front|back) pieces?|join(ed)? at the shoulder)\b/i;

export function classifyConstruction(patternText: string, sections: WorkingSection[] = []): Construction {
    const names = sections.map(section => section.name ?? "").join("\n");
    const text = `${patternText}\n${names}`;
    if (SOCK.test(text)) return "sock";
    if (TOP_DOWN_YOKE.test(text)) return "top-down-yoke";
    if (BOTTOM_UP_BODY.test(text)) return "bottom-up-body";
    if (FLAT_PIECES.test(text)) return "flat-pieces";
    return "unknown";
}

export function constructionReaderEnabled(): boolean {
    // On by default; set CONSTRUCTION_READERS=0 to fall back to the legacy yoke-then-sock chain.
    return process.env.CONSTRUCTION_READERS !== "0";
}
