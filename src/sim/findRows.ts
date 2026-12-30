// Finds the rows a pattern writes out under a heading: "Row 3 (RS): ...".
export interface FoundRow {
    offset: number;
    heading: string;
    text: string;
}

const HEADING = /\b(?:set[- ]?up\s+(?:row|round|rnd)|(?:short[- ]?)?(?:row|round|rnd)s?)\s*\d*(?:\s*(?:-|–|,|and|&)\s*\d+)*\s*(?:\((?!s\))[^)]{0,30}\)\s*)?:/gi;
// A full stop that ends the row. "rep." and "st." don't, and neither does a
// decimal point.
const STOP = /(?<!\b(?:rep|st|sts|approx|incl?|dec))\.(?=\s+[A-Z(*[]|\s*$)/;

export function findRows(text: string): FoundRow[] {
    const headings = [...text.matchAll(HEADING)];
    return headings.map((match, i) => {
        const start = match.index + match[0].length;
        const rest = text.slice(start, headings[i + 1]?.index ?? start + 600);
        const stop = STOP.exec(rest);
        const row = stop ? rest.slice(0, stop.index) : rest;
        // A sentence about the rows just given isn't part of the last one.
        const after = /\b(?:work|repeat)\s+(?:short[- ])?(?:rows?|rounds?|rnds?)\b/i.exec(row);
        return { offset: match.index, heading: match[0], text: (after ? row.slice(0, after.index) : row).trim() };
    }).filter(row => row.text);
}
