// Compares what was stamped on a PDF with a stamp key: the numbers and notes a
// person has checked for one pattern, size and gauge. Used by npm run score.

export interface KeyStamp {
    page: number;
    // Where the number is in the pattern's text.
    offset: number;
    from: number;
    to: number;
    // The words around it, for whoever is checking.
    near: string;
    // Not scored until someone has checked it.
    approved: boolean;
}

export interface KeyNote {
    page: number;
    offset: number;
    text: string;
    approved: boolean;
}

export interface StampKey {
    file: string;
    size: string;
    knitter: { sts: number; rows: number };
    stamps: KeyStamp[];
    notes: KeyNote[];
}

interface Stamped {
    stamps: { page: number; numberOffset: number; originalNumber: string; rescaledNumber: number; text: string }[];
    notes: { page: number; offset: number; text: string }[];
}

export interface StampScore {
    // Approved numbers and notes, and how each came out.
    expected: number;
    right: number;
    wrong: number;
    missing: number;
    // Changes the key doesn't have, so the pattern's number should have stayed.
    extra: number;
    mistakes: string[];
}

// The key's entries that don't point at their number any more, which happens if
// text extraction changes. Scoring with them would blame the stamps.
export function staleEntries(key: StampKey, patternText: string): KeyStamp[] {
    return key.stamps.filter(({ offset, from }) => {
        const number = /^\d+/.exec(patternText.slice(offset))?.[0];
        return number !== String(from) || /\d/.test(patternText[offset - 1] ?? "");
    });
}

// A number stamped with its own value looks the same as one left alone, so
// neither counts as a change.
export function scoreStamps(key: StampKey, stamped: Stamped): StampScore {
    const score: StampScore = { expected: 0, right: 0, wrong: 0, missing: 0, extra: 0, mistakes: [] };
    const drawn = new Map(stamped.stamps.map(s => [s.numberOffset, s]));
    const keyed = new Map(key.stamps.map(s => [s.offset, s]));

    for (const { page, offset, from, to, near, approved } of key.stamps) {
        if (!approved) continue;
        const got = drawn.get(offset)?.rescaledNumber ?? from;
        if (to === from && got === from) continue;
        score.expected++;
        if (got === to) {
            score.right++;
        } else if (got === from) {
            score.missing++;
            score.mistakes.push(`missing: page ${page}, ${from} should be ${to} ("${near}")`);
        } else {
            score.wrong++;
            score.mistakes.push(`wrong: page ${page}, ${from} should be ${to}, got ${got} ("${near}")`);
        }
    }
    for (const { numberOffset, page, originalNumber, rescaledNumber, text } of stamped.stamps) {
        if (keyed.has(numberOffset) || rescaledNumber === Number(originalNumber)) continue;
        score.extra++;
        score.mistakes.push(`extra: page ${page}, ${originalNumber} should stay, got ${rescaledNumber} ("${text.trim()}")`);
    }

    for (const { page, offset, text, approved } of key.notes) {
        if (!approved) continue;
        score.expected++;
        const got = stamped.notes.find(n => n.offset === offset);
        if (got?.text === text) {
            score.right++;
        } else if (got) {
            score.wrong++;
            score.mistakes.push(`wrong note: page ${page}, should be "${text}", got "${got.text}"`);
        } else {
            score.missing++;
            score.mistakes.push(`missing note: page ${page}, "${text}"`);
        }
    }
    for (const { page, offset, text } of stamped.notes) {
        if (key.notes.some(n => n.offset === offset)) continue;
        score.extra++;
        score.mistakes.push(`extra note: page ${page}, "${text}"`);
    }
    return score;
}

// A key for someone to check, from what was stamped. Entries that were already
// approved stay as they are, even where the stamps now differ.
export function draftStampKey(target: Pick<StampKey, "file" | "size" | "knitter">, stamped: Stamped, patternText: string, existing?: StampKey): StampKey {
    const near = (offset: number, length: number) => {
        const tidy = (text: string) => text.replace(/\s+/g, " ");
        return `${tidy(patternText.slice(Math.max(0, offset - 40), offset))}[${patternText.slice(offset, offset + length)}]${tidy(patternText.slice(offset + length, offset + length + 30))}`.trim();
    };
    const keptStamps = existing?.stamps.filter(s => s.approved) ?? [];
    const keptNotes = existing?.notes.filter(n => n.approved) ?? [];
    const stamps = stamped.stamps
        .filter(s => s.rescaledNumber !== Number(s.originalNumber) && !keptStamps.some(kept => kept.offset === s.numberOffset))
        .map(s => ({ page: s.page, offset: s.numberOffset, from: Number(s.originalNumber), to: s.rescaledNumber, near: near(s.numberOffset, s.originalNumber.length), approved: false }));
    const notes = stamped.notes
        .filter(n => !keptNotes.some(kept => kept.offset === n.offset))
        .map(({ page, offset, text }) => ({ page, offset, text, approved: false }));
    return {
        ...target,
        stamps: [...keptStamps, ...stamps].sort((a, b) => a.offset - b.offset),
        notes: [...keptNotes, ...notes].sort((a, b) => a.offset - b.offset),
    };
}
