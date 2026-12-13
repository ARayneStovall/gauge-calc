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
// neither counts as a change. An approved number that should stay is still a
// check, whichever way it comes out.
export function scoreStamps(key: StampKey, stamped: Stamped): StampScore {
    const score: StampScore = { expected: 0, right: 0, wrong: 0, missing: 0, extra: 0, mistakes: [] };
    const drawn = new Map(stamped.stamps.map(s => [s.numberOffset, s]));
    const keyed = new Map(key.stamps.map(s => [s.offset, s]));

    for (const { page, offset, from, to, near, approved } of key.stamps) {
        if (!approved) continue;
        const got = drawn.get(offset)?.rescaledNumber ?? from;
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

    // Two notes can be about the same number, so each is paired off once: with
    // the same note if it's there, and otherwise with another at its number.
    const unpaired = [...stamped.notes];
    const take = (matches: (note: { offset: number; text: string }) => boolean) => {
        const index = unpaired.findIndex(matches);
        return index === -1 ? undefined : unpaired.splice(index, 1)[0];
    };
    const exact = key.notes.map(({ offset, text }) => take(n => n.offset === offset && n.text === text));
    key.notes.forEach(({ page, offset, text, approved }, i) => {
        const got = exact[i] ?? take(n => n.offset === offset);
        if (!approved) return;
        score.expected++;
        if (exact[i]) {
            score.right++;
        } else if (got) {
            score.wrong++;
            score.mistakes.push(`wrong note: page ${page}, should be "${text}", got "${got.text}"`);
        } else {
            score.missing++;
            score.mistakes.push(`missing note: page ${page}, "${text}"`);
        }
    });
    for (const { page, text } of unpaired) {
        score.extra++;
        score.mistakes.push(`extra note: page ${page}, "${text}"`);
    }
    return score;
}

// The words around a number, with the number itself in brackets.
function wordsAround(patternText: string, offset: number, length: number): string {
    const tidy = (text: string) => text.replace(/\s+/g, " ");
    return `${tidy(patternText.slice(Math.max(0, offset - 40), offset))}[${patternText.slice(offset, offset + length)}]${tidy(patternText.slice(offset + length, offset + length + 30))}`.trim();
}

// Points a key's entries at their numbers again after the pattern's text has
// shifted. One is found by the words around it; if they aren't there exactly
// once, it's given up as lost, to be checked again.
export function followMovedEntries(key: StampKey, patternText: string): { key: StampKey; lost: (KeyStamp | KeyNote)[] } {
    const stale = new Set(staleEntries(key, patternText));
    if (stale.size === 0) return { key, lost: [] };
    const numbers = [...patternText.matchAll(/\d+/g)].map(m => ({ offset: m.index, near: wordsAround(patternText, m.index, m[0].length) }));
    // Where each entry's number is now, by where it was.
    const moved = new Map<number, number | undefined>();
    for (const stamp of key.stamps) {
        const found = stale.has(stamp) ? numbers.filter(n => n.near === stamp.near) : [stamp];
        moved.set(stamp.offset, found.length === 1 ? found[0]!.offset : undefined);
    }
    const lost: (KeyStamp | KeyNote)[] = [];
    const follow = <T extends KeyStamp | KeyNote>(entries: T[]) => entries.flatMap(entry => {
        const offset = moved.get(entry.offset);
        if (offset === undefined) lost.push(entry);
        return offset === undefined ? [] : [{ ...entry, offset }];
    });
    return { key: { ...key, stamps: follow(key.stamps), notes: follow(key.notes) }, lost };
}

// A key for someone to check, from what was stamped. Entries that were already
// approved stay as they are, even where the stamps now differ.
export function draftStampKey(target: Pick<StampKey, "file" | "size" | "knitter">, stamped: Stamped, patternText: string, existing?: StampKey): StampKey {
    const keptStamps = existing?.stamps.filter(s => s.approved) ?? [];
    const keptNotes = existing?.notes.filter(n => n.approved) ?? [];
    const stamps = stamped.stamps
        .filter(s => s.rescaledNumber !== Number(s.originalNumber) && !keptStamps.some(kept => kept.offset === s.numberOffset))
        .map(s => ({ page: s.page, offset: s.numberOffset, from: Number(s.originalNumber), to: s.rescaledNumber, near: wordsAround(patternText, s.numberOffset, s.originalNumber.length), approved: false }));
    const notes = stamped.notes
        .filter(n => !keptNotes.some(kept => kept.offset === n.offset && kept.text === n.text))
        .map(({ page, offset, text }) => ({ page, offset, text, approved: false }));
    return {
        ...target,
        stamps: [...keptStamps, ...stamps].sort((a, b) => a.offset - b.offset),
        notes: [...keptNotes, ...notes].sort((a, b) => a.offset - b.offset),
    };
}

// --- Scoring every run, and the report --------------------------------------

export interface StampRun {
    run: number;
    score?: StampScore;
    error?: string;
}

// One key's result: a list of runs, or why there are none.
export interface StampResult {
    label: string;
    runs: StampRun[];
    skipped?: string;
}

export const shortError = (err: any): string => `${err?.status ? `${err.status} ` : ""}${err?.message ?? err}`.slice(0, 300);

// Scores each parse, keeping its run number. One that failed, or that can't be
// stamped, is recorded and the rest carry on.
export async function scoreStampRuns(key: StampKey, runs: { run: number; parse?: any; error?: string }[], stamp: (parse: any) => Promise<Stamped>): Promise<StampRun[]> {
    const results: StampRun[] = [];
    for (const { run, parse, error } of runs) {
        if (error !== undefined) {
            results.push({ run, error });
            continue;
        }
        try {
            results.push({ run, score: scoreStamps(key, await stamp(parse)) });
        } catch (err) {
            results.push({ run, error: shortError(err) });
        }
    }
    return results;
}

// A key read from a file that people edit by hand.
export function parseStampKey(json: string): StampKey {
    const key = JSON.parse(json);
    if (typeof key?.file !== "string" || typeof key.size !== "string" || !(key.knitter?.sts > 0) || !(key.knitter?.rows > 0) || !Array.isArray(key.stamps) || !Array.isArray(key.notes)) {
        throw new Error("it needs a file, size, knitter gauge, stamps and notes");
    }
    return key;
}

export function addStampScores(scores: StampScore[]): Omit<StampScore, "mistakes"> {
    const sum = (field: "expected" | "right" | "wrong" | "missing" | "extra") => scores.reduce((total, s) => total + s[field], 0);
    return { expected: sum("expected"), right: sum("right"), wrong: sum("wrong"), missing: sum("missing"), extra: sum("extra") };
}

// A change that shouldn't be there costs a point. With nothing to check there's
// no score, which isn't the same as 0%.
export function stampPercent({ expected, right, extra }: Omit<StampScore, "mistakes">): string {
    return expected + extra ? `${(100 * right / (expected + extra)).toFixed(1)}%` : "not scored";
}

const scoresOf = (result: StampResult) => result.runs.flatMap(r => r.score ?? []);

export function formatStampReport(results: StampResult[]): string[] {
    if (results.length === 0) return ["Stamps: no approved stamp keys for these patterns."];
    const overall = addStampScores(results.flatMap(scoresOf));
    const lines = [
        `Stamps right:          ${stampPercent(overall)}   (numbers and notes on the PDF, ${overall.right} of ${overall.expected})`,
        `Wrong: ${overall.wrong}, missing: ${overall.missing}, extra: ${overall.extra}`,
        "",
        "Stamps by pattern:",
    ];
    const width = Math.max(...results.map(r => r.label.length));
    for (const result of results) {
        const scores = scoresOf(result);
        const failed = result.runs.length - scores.length;
        let cell = result.skipped ? `skipped: ${result.skipped}` : stampPercent(addStampScores(scores)).padStart(6);
        if (scores.length > 1) cell += `  (runs: ${scores.map(stampPercent).join(", ")})`;
        if (failed) cell += `  ${failed} run(s) failed`;
        lines.push(`${result.label.padEnd(width)}  ${cell}`);
    }
    return lines;
}

export function formatStampMistakes({ label, runs }: StampResult): string[] {
    return runs.flatMap(({ run, score, error }) => {
        if (error !== undefined) return [`  stamps, ${label}, run ${run}: FAILED (${error})`];
        if (!score?.mistakes.length) return [];
        return [`  stamps, ${label}, run ${run}: ${score.right}/${score.expected + score.extra}`, ...score.mistakes.map(m => `    - ${m}`)];
    });
}
