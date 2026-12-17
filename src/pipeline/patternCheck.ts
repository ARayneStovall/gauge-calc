import { extractPatternText } from "./pdfText.js";
import { InsufficientPatternTextError, MIN_PATTERN_TEXT_LENGTH, NO_TEXT_MESSAGE } from "./parse.js";

// Thrown for a crochet pattern. The rescaling rules only know knitting, so a
// crochet pattern came back with a few odd numbers changed and most left as
// printed. server.ts shows the message instead.
export class CrochetPatternError extends Error {}

export const CROCHET_MESSAGE = "This looks like a crochet pattern. gaugeCalc only recalculates knitting patterns for now.";

const CROCHET_WORDS = /\b(?:sc|dc|hdc|ch|sl st)\b/gi;
const KNITTING_WORDS = /\b(?:k2tog|ssk|[kp]\d+|knit\w*|purl\w*)\b/gi;

// Crochet patterns print their stitches (sc, dc, ch) all through the
// directions. A knitting pattern may name a few in its abbreviation list or a
// crochet edging, but its knitting words far outnumber them. On 47 sample
// PDFs the two crochet patterns had 124 and 218 crochet words against 0 and
// 2 knitting words; no knitting pattern had more than 5 crochet words.
export const MIN_CROCHET_WORDS = 20;

export function isCrochetPattern(patternText: string): boolean {
    const crochet = patternText.match(CROCHET_WORDS)?.length ?? 0;
    const knitting = patternText.match(KNITTING_WORDS)?.length ?? 0;
    return crochet >= MIN_CROCHET_WORDS && crochet > knitting;
}

// Refuses a PDF the website can't do anything useful with: one with no text
// to read (usually a scan), or a crochet pattern. The command-line scripts
// don't call this, so they can still parse a crochet pattern for its answer key.
export async function checkKnittingPattern(pdfBuffer: Buffer): Promise<void> {
    const { patternText } = await extractPatternText(pdfBuffer);
    if (patternText.trim().length < MIN_PATTERN_TEXT_LENGTH) throw new InsufficientPatternTextError(NO_TEXT_MESSAGE);
    if (isCrochetPattern(patternText)) throw new CrochetPatternError(CROCHET_MESSAGE);
}
