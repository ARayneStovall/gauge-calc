// A hat crown closed in equal sections: one decrease in every section per
// round, with a short plain edge between decreases.
export const CROWN_STITCHES_PER_SECTION = 2;
export const CROWN_FEWEST_STITCHES_PER_SECTION = 5;

export interface Crown {
    castOn: number;
    sections: number;
    plain: number;
    left: number;
}

// Returns null when the sections can no longer hold the decrease needed to
// close the crown.
export function crownFor(castOn: number, sections: number): Crown | null {
    const section = castOn / sections;
    if (!Number.isInteger(section) || section - CROWN_STITCHES_PER_SECTION < CROWN_FEWEST_STITCHES_PER_SECTION) return null;
    const leftPerSection = section % 2
        ? CROWN_FEWEST_STITCHES_PER_SECTION - CROWN_STITCHES_PER_SECTION
        : CROWN_FEWEST_STITCHES_PER_SECTION - 1;
    return {
        castOn,
        sections,
        plain: section - CROWN_FEWEST_STITCHES_PER_SECTION,
        left: sections * leftPerSection,
    };
}
