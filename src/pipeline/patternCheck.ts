// Thrown for a crochet pattern. The rescaling rules only know knitting, so a
// crochet pattern came back with a few odd numbers changed and most left as
// printed. server.ts shows the message instead.
export class CrochetPatternError extends Error {}

export const CROCHET_MESSAGE = "This looks like a crochet pattern. gaugeCalc only recalculates knitting patterns for now.";

// Crochet stitches as patterns print them: sc, dc, hdc and the UK htr, tr,
// dtr, with a count or ending ("sc2tog", "dc3inc") and a front/back post or
// loop prefix ("FPdc", "BLsc"); chains ("ch", "ch3"); slip stitch ("sl st",
// "SLST"); and the names spelled out.
const CROCHET_WORDS = /\b(?:(?:fp|bp|bl|fl)?(?:sc|dc|hdc|htr|tr|dtr)\d*(?:tog|inc|dec)?|ch\d*|sl\s*st|(?:single|double|treble) crochets?)\b/gi;
// Knitting stitches: k and p alone ("k to end") or with a count and ending
// ("k2", "k1tbl", "p2sso", "k3tog"), ssk, ssp, kfb, pfb, m1 and its kinds,
// yo, slipped stitches ("sl1", "sl1k"), and knit or purl spelled out.
const KNITTING_WORDS = /\b(?:[kp]|[kp]\d+\w*|ssk|ssp|kfb|pfb|m1\w*|yo|sl\d\w*|knit\w*|purl\w*)\b/gi;
// Tunisian crochet is worked with a hook but names its stitches "Tunisian
// knit stitch" and the like, which would count as knitting.
const TUNISIAN = /\btunisian\b/gi;

// Crochet patterns print their stitches (sc, dc, ch) all through the
// directions. A knitting pattern may name some in its abbreviation list or a
// crochet edging, but its knitting words far outnumber them. On 47 sample
// PDFs the two crochet patterns had 229 and 237 crochet words against 1 and 0
// knitting words; the knitting patterns had at most 17 crochet words (an
// abbreviation list) and at least 8 knitting words.
export const MIN_CROCHET_WORDS = 20;
export const MIN_TUNISIAN_WORDS = 3;

export function isCrochetPattern(patternText: string): boolean {
    if ((patternText.match(TUNISIAN)?.length ?? 0) >= MIN_TUNISIAN_WORDS) return true;
    const crochet = patternText.match(CROCHET_WORDS)?.length ?? 0;
    const knitting = patternText.match(KNITTING_WORDS)?.length ?? 0;
    return crochet >= MIN_CROCHET_WORDS && crochet > knitting;
}

// Run by readPatternSizes and checkPreferredSize (parse.ts), the website's
// first look at a PDF, on text they've already read. parsePattern and
// stampPattern don't, so the scoring scripts can still parse a crochet
// pattern for its answer key.
export function refuseCrochet(patternText: string): void {
    if (isCrochetPattern(patternText)) throw new CrochetPatternError(CROCHET_MESSAGE);
}
