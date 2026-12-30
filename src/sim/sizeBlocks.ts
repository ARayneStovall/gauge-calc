// Finds the stretches of a pattern that only some sizes work: "Sizes 2, 3 and
// 6 only", "Sizes XL (2XL, 3XL) only", "Sizes 1 (2) - (-) 5 only".
export interface SizeBlock {
    start: number;
    end: number;
    // Indexes of the sizes that work it. Null when it can't be told which, or
    // where the block stops.
    members: Set<number> | null;
}

const PHRASE = /\b(?:for\s+)?sizes?\s+([^.:]{1,60}?)\s*\bonly\b/gi;
const ALL_SIZES = /\ball\s+sizes\b/gi;
// How far a block may run before we stop believing we know where it ends.
const LONGEST = 600;

const same = (label: string) => label.toLowerCase().replace(/\s+/g, "");

export function membersOf(list: string, sizes: number, labels: string[]): Set<number> | null {
    const tokens = list.replace(/[()[\]{}]/g, " ").split(/(?:[,\s&]|\band\b)+/i).filter(Boolean);
    if (!tokens.length) return null;
    // A dash for every size that's left out, lined up with the full list. A
    // single dash in a bare list, as in "1 - 3", is a range instead.
    const dashes = tokens.filter(t => /^[-–]$/.test(t)).length;
    if (dashes > 1 || (dashes === 1 && /[()[\]{},]/.test(list))) {
        if (tokens.length !== sizes) return null;
        return new Set(tokens.flatMap((t, i) => (/^[-–]$/.test(t) ? [] : [i])));
    }
    const named = labels.length === sizes ? labels.map(same) : [];
    const index = (token: string) => {
        const found = named.indexOf(same(token));
        if (found >= 0) return found;
        // With no names to go by, "Size 2" is the second.
        return !named.length && /^\d+$/.test(token) && Number(token) >= 1 && Number(token) <= sizes ? Number(token) - 1 : null;
    };
    const members = new Set<number>();
    for (let i = 0; i < tokens.length; i++) {
        const to = /^(?:to|-|–)$/i.test(tokens[i + 1] ?? "") ? tokens[i + 2] : undefined;
        const first = index(tokens[i]!);
        const last = to === undefined ? first : index(to);
        if (first === null || last === null || last < first) return null;
        for (let n = first; n <= last; n++) members.add(n);
        if (to !== undefined) i += 2;
    }
    return members;
}

// `totals` find a printed stitch count, which is how such a block usually ends.
export function findSizeBlocks(text: string, sizes: number, labels: string[], totals: RegExp[]): SizeBlock[] {
    const phrases = [...text.matchAll(PHRASE)];
    const resumes = [...text.matchAll(ALL_SIZES)].map(m => m.index);
    return phrases.map((phrase, i) => {
        const start = phrase.index;
        const from = start + phrase[0].length;
        const window = text.slice(from, from + LONGEST);
        const ends = totals.flatMap(total => {
            const found = total.exec(window);
            return found ? [from + found.index + found[0].length] : [];
        });
        const next = phrases[i + 1]?.index;
        const resume = resumes.find(at => at >= from);
        for (const at of [next, resume]) if (at !== undefined && at <= from + LONGEST) ends.push(at);
        const members = membersOf(phrase[1]!, sizes, labels);
        return ends.length ? { start, end: Math.min(...ends), members } : { start, end: from + LONGEST, members: null };
    });
}
