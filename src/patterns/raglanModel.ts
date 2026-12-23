// What a top-down raglan's numbers have to satisfy, whatever the pattern calls
// them. The wording tables (raglanWording.ts) find the numbers; this says
// whether they add up. A reading that doesn't is left to the general rules.

export interface RaglanFacts {
    // Stitches when the increases start.
    start: number;
    // Stitches one increase round or short-row pair adds, over all sections.
    perUnit: number;
    // How many such rounds and pairs there are, short rows included.
    units: number;
    // At the split: the whole round, each front or back, each sleeve, and the
    // stitches between sections that a pattern counts separately.
    total: number;
    frontBack: number;
    sleeve: number;
    seam: number;
    // Where each front or back, and each sleeve, starts, if printed.
    frontBackStart?: number;
    sleeveStart?: number;
    // Cast on under each arm, and the round once the sleeves are held.
    underarm?: number;
    onNeedles?: number;
}

// Each increase round adds a stitch at both edges of every section.
const PER_EDGE = 2;

// What doesn't add up, in words, or an empty list.
export function raglanProblems(f: RaglanFacts): string[] {
    const problems: string[] = [];
    if (f.start + f.perUnit * f.units !== f.total) problems.push("start plus the increases is not the total");
    if (2 * f.frontBack + 2 * f.sleeve + f.seam !== f.total) problems.push("the parts are not the total");
    if (f.frontBackStart !== undefined && f.frontBackStart + PER_EDGE * f.units !== f.frontBack) problems.push("the front and back don't grow by the increases");
    if (f.sleeveStart !== undefined && f.sleeveStart + PER_EDGE * f.units !== f.sleeve) problems.push("the sleeves don't grow by the increases");
    if (f.underarm !== undefined && f.onNeedles !== undefined && f.total - 2 * f.sleeve + 2 * f.underarm !== f.onNeedles) problems.push("the body after the split is not the body plus underarms");
    return problems;
}

// A repeat count can mean "N more" or "N in all, counting the one written out",
// and the words alone don't always say which. Whether the totals add up does.
// Given the repeat counts as printed, the units already written out, and the
// units the totals call for, returns how many each repeat adds (the printed
// count, or one more where the count includes the first), or null when no
// reading fits or more than one does.
export function readRepeats(printed: number[], written: number, units: number): number[] | null {
    const fits: number[][] = [];
    for (let mask = 0; mask < 2 ** printed.length; mask++) {
        const worked = printed.map((n, i) => n + ((mask >> i) & 1));
        if (written + worked.reduce((sum, n) => sum + n, 0) === units) fits.push(worked);
    }
    return fits.length === 1 ? fits[0]! : null;
}

// A sleeve's numbers: the held stitches and the underarm picked up make the
// arm, and each decrease round, the one written out and the repeats, takes two
// off it. `more` is the printed repeat count, after the one written out.
export function sleeveProblems(sleeve: number, underarm: number, arm: number, more: number, end: number): string[] {
    const problems: string[] = [];
    if (sleeve + underarm !== arm) problems.push("the sleeve and underarm are not the arm");
    if (arm - 2 * (more + 1) !== end) problems.push("the decreases don't take the arm to where it ends");
    return problems;
}
