// Compares what was stamped on a PDF with a stamp key: the numbers and notes a
// person has checked for one pattern, size and gauge. Used by npm run score.

import { allNumbers, numberAt, readNumber } from "../rules/numberWords.js";
import type { Verdict } from "./sumCheck.js";

interface KeyEntry {
    page: number;
    // Where the number is in the pattern's text. A note's is the one it's about.
    offset: number;
    from: number;
    // The words around it, for whoever is checking, and for finding it again if
    // the text shifts.
    near: string;
    // Which copy this is, and of how many, if those words are repeated. Filled in
    // when drafting; without it, a number that moves can only be
    // followed if its words aren't repeated.
    copy?: number;
    copies?: number;
    // Not scored until someone has checked it.
    approved: boolean;
}

export interface KeyStamp extends KeyEntry {
    // The same as "from" if the number should stay as it is.
    to: number;
}

export interface KeyNote extends KeyEntry {
    // Empty if there shouldn't be one.
    text: string;
}

export interface StampKey {
    file: string;
    size: string;
    knitter: { sts: number; rows: number };
    stamps: KeyStamp[];
    notes: KeyNote[];
    // Entries whose number couldn't be found after the text shifted. They're
    // kept, so nothing checked by hand is lost, but they aren't scored.
    lost?: (KeyStamp | KeyNote)[];
}

interface Stamped {
    stamps: { page: number; numberOffset: number; originalNumber: string; rescaledNumber: number; text: string }[];
    notes: { page: number; offset: number; text: string }[];
}

export interface StampScore {
    // Approved numbers and notes, and how each came out.
    expected: number;
    right: number;
    // Not what the key says, but it fits the pattern's own sums. Accepted, and
    // listed for someone to check: it may be the key that's wrong.
    fits: number;
    wrong: number;
    missing: number;
    // Changes the key doesn't have, so the pattern's number should have stayed.
    extra: number;
    mistakes: string[];
}

// What the sums say about the number at an offset, given what's stamped at each.
export type SumCheck = (offset: number, newValue: (offset: number) => number | undefined) => Verdict;

// The key's entries that don't point at their number any more, which happens if
// text extraction changes. Scoring with them would blame the stamps.
export function staleEntries(key: StampKey, patternText: string): (KeyStamp | KeyNote)[] {
    return [...key.stamps, ...key.notes].filter(({ offset, from }) => readNumber(numberAt(patternText, offset) ?? "") !== from);
}

// A number stamped with its own value looks the same as one left alone, so
// neither counts as a change. An approved number that should stay is still a
// check, whichever way it comes out. `check` says what the pattern's sums make
// of a stamp; without it, anything that isn't what the key says is wrong.
export function scoreStamps(key: StampKey, stamped: Stamped, check?: SumCheck): StampScore {
    const score: StampScore = { expected: 0, right: 0, fits: 0, wrong: 0, missing: 0, extra: 0, mistakes: [] };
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
            const verdict = check?.(offset, at => drawn.get(at)?.rescaledNumber);
            if (verdict === "fits") {
                score.fits++;
                score.mistakes.push(`fits the sums: page ${page}, ${from}, key says ${to}, got ${got} ("${near}")`);
                continue;
            }
            score.wrong++;
            score.mistakes.push(`wrong: page ${page}, ${from} should be ${to}, got ${got}${verdict === "breaks" ? ", and a sum it's in doesn't add up" : ""} ("${near}")`);
        }
    }
    const extras = stamped.stamps.filter(s => !keyed.has(s.numberOffset) && s.rescaledNumber !== readNumber(s.originalNumber));
    // One of them may be a number that went missing, so there's no telling if
    // it's right. Each missing number accounts for one at most.
    for (const entry of key.lost ?? []) {
        // One that should stay was never going to be stamped.
        if ("text" in entry || entry.to === entry.from) continue;
        const same = extras.filter(s => readNumber(s.originalNumber) === entry.from);
        const likeliest = same.find(s => s.rescaledNumber === entry.to && s.page === entry.page) ?? same.find(s => s.rescaledNumber === entry.to) ?? same[0];
        if (likeliest) extras.splice(extras.indexOf(likeliest), 1);
    }
    for (const { page, originalNumber, rescaledNumber, text } of extras) {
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
        if (exact[i] || (text === "" && !got)) {
            score.right++;
        } else if (got) {
            score.wrong++;
            score.mistakes.push(`wrong note: page ${page}, should be ${text ? `"${text}"` : "no note"}, got "${got.text}"`);
        } else {
            score.missing++;
            score.mistakes.push(`missing note: page ${page}, "${text}"`);
        }
    });
    for (const entry of key.lost ?? []) if ("text" in entry) take(n => n.text === entry.text);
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

// Where each number is, by the words around it.
function numbersByWords(patternText: string): Map<string, number[]> {
    const found = new Map<string, number[]>();
    for (const { offset, text } of allNumbers(patternText)) {
        const near = wordsAround(patternText, offset, text.length);
        found.set(near, [...(found.get(near) ?? []), offset]);
    }
    return found;
}

// Points a key's entries at their numbers again after the pattern's text has
// shifted, using the words around them. Repeated wording is told apart by which
// copy it is, as long as there are still as many. An entry that can't be placed
// for certain goes in the key's lost list, and stays there until someone has
// dealt with it.
export function followMovedEntries(key: StampKey, patternText: string): StampKey {
    const stale = new Set(staleEntries(key, patternText));
    if (stale.size === 0) return key;
    const now = numbersByWords(patternText);
    const newOffset = ({ near, copy, copies }: KeyEntry): number | undefined => {
        const places = now.get(near) ?? [];
        if (copy !== undefined) return places.length === copies ? places[copy - 1] : undefined;
        // Added by hand, so there's no telling copies apart.
        const isOnly = places.length === 1 && new Set([...key.stamps, ...key.notes].filter(e => e.near === near).map(e => e.offset)).size === 1;
        return isOnly ? places[0] : undefined;
    };

    const lost = [...(key.lost ?? [])];
    const taken = new Set<number>();
    const follow = <T extends KeyStamp | KeyNote>(entries: T[], once: boolean) => entries.flatMap(entry => {
        const offset = newOffset(entry) ?? (stale.has(entry) ? undefined : entry.offset);
        if (offset === undefined || readNumber(numberAt(patternText, offset) ?? "") !== entry.from || (once && taken.has(offset))) {
            lost.push(entry);
            return [];
        }
        if (once) taken.add(offset);
        return [{ ...entry, offset }];
    });
    // A number is stamped once, but can have more than one note.
    return { ...key, stamps: follow(key.stamps, true), notes: follow(key.notes, false), ...(lost.length ? { lost } : {}) };
}

// A key for someone to check, from what was stamped. Drafting again only adds
// to the existing key: everything already in it may have been checked or
// corrected by hand.
export function draftStampKey(target: Pick<StampKey, "file" | "size" | "knitter">, stamped: Stamped, patternText: string, existing?: StampKey): StampKey {
    const entryAt = (page: number, offset: number) => {
        const number = numberAt(patternText, offset) ?? "";
        return { page, offset, from: readNumber(number), near: wordsAround(patternText, offset, number.length), approved: false };
    };
    const places = numbersByWords(patternText);
    const withCopy = <T extends KeyEntry>(entry: T): T => {
        const offsets = places.get(entry.near) ?? [];
        const copy = offsets.indexOf(entry.offset) + 1;
        return copy ? { ...entry, copy, copies: offsets.length } : entry;
    };
    const stamps = stamped.stamps
        .filter(s => s.rescaledNumber !== readNumber(s.originalNumber) && !existing?.stamps.some(old => old.offset === s.numberOffset))
        .map(s => ({ ...entryAt(s.page, s.numberOffset), to: s.rescaledNumber }));
    const notes = stamped.notes
        .filter(n => !existing?.notes.some(old => old.offset === n.offset && (old.text === n.text || old.text === "")))
        .map(n => ({ ...entryAt(n.page, n.offset), text: n.text }));
    return {
        ...target,
        stamps: [...(existing?.stamps ?? []), ...stamps].map(withCopy).sort((a, b) => a.offset - b.offset),
        notes: [...(existing?.notes ?? []), ...notes].map(withCopy).sort((a, b) => a.offset - b.offset),
        ...(existing?.lost?.length ? { lost: existing.lost } : {}),
    };
}

// What the app stamps now where that isn't what the key says, by offset.
export function differencesFrom(key: StampKey, stamped: Stamped): Map<number, number> {
    const drawn = new Map(stamped.stamps.map(s => [s.numberOffset, s.rescaledNumber]));
    return new Map(key.stamps.map(s => [s.offset, drawn.get(s.offset) ?? s.from] as const).filter(([offset, now]) => now !== key.stamps.find(s => s.offset === offset)!.to));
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
    // How many of the key's entries are in its lost list, or not approved yet.
    lost?: number;
    unchecked?: number;
}

export const shortError = (err: any): string => `${err?.status ? `${err.status} ` : ""}${err?.message ?? err}`.slice(0, 300);

// Scores each parse, keeping its run number. One that failed, or that can't be
// stamped, is recorded and the rest carry on.
export async function scoreStampRuns(key: StampKey, runs: { run: number; parse?: any; error?: string }[], stamp: (parse: any) => Promise<Stamped>, checkFor?: (parse: any) => SumCheck): Promise<StampRun[]> {
    const results: StampRun[] = [];
    for (const { run, parse, error } of runs) {
        if (error !== undefined) {
            results.push({ run, error });
            continue;
        }
        try {
            results.push({ run, score: scoreStamps(key, await stamp(parse), checkFor?.(parse)) });
        } catch (err) {
            results.push({ run, error: shortError(err) });
        }
    }
    return results;
}

// A key read from a file that people edit by hand, so it says which entry has a
// mistake in it.
export function parseStampKey(json: string): StampKey {
    const key = JSON.parse(json);
    const isCount = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
    const isGauge = (value: unknown) => typeof value === "number" && value > 0;
    if (typeof key?.file !== "string" || typeof key.size !== "string" || !isGauge(key.knitter?.sts) || !isGauge(key.knitter?.rows) || !Array.isArray(key.stamps) || !Array.isArray(key.notes) || !Array.isArray(key.lost ?? [])) {
        throw new Error("it needs a file, size, knitter gauge, stamps and notes");
    }
    const check = (list: string, entries: any[], isNote: (entry: any) => boolean) => entries.forEach((entry, i) => {
        const wrong = ["page", "offset", "from"].filter(field => !isCount(entry?.[field]));
        if (isNote(entry) ? typeof entry?.text !== "string" : !isCount(entry?.to)) wrong.push(isNote(entry) ? "text" : "to");
        for (const field of ["copy", "copies"]) if (entry?.[field] !== undefined && !isCount(entry[field])) wrong.push(field);
        if (typeof entry?.near !== "string") wrong.push("near");
        if (typeof entry?.approved !== "boolean") wrong.push("approved");
        if (wrong.length) throw new Error(`${list} entry ${i + 1}${entry?.near ? ` ("${entry.near}")` : ""} has a missing or mistyped ${wrong.join(", ")}; numbers and true/false don't take quotes`);
    });
    check("stamps", key.stamps, () => false);
    check("notes", key.notes, () => true);
    check("lost", key.lost ?? [], entry => entry?.text !== undefined);
    const offsets = key.stamps.map((s: KeyStamp) => s.offset);
    const repeated = key.stamps.find((s: KeyStamp, i: number) => offsets.indexOf(s.offset) !== i);
    if (repeated) throw new Error(`stamps has two entries for the same number ("${repeated.near}")`);
    return key;
}

export function addStampScores(scores: StampScore[]): Omit<StampScore, "mistakes"> {
    const sum = (field: "expected" | "right" | "fits" | "wrong" | "missing" | "extra") => scores.reduce((total, s) => total + s[field], 0);
    return { expected: sum("expected"), right: sum("right"), fits: sum("fits"), wrong: sum("wrong"), missing: sum("missing"), extra: sum("extra") };
}

// A change that shouldn't be there costs a point. With nothing to check there's
// no score, which isn't the same as 0%.
export function stampPercent({ expected, right, extra }: Omit<StampScore, "mistakes">): string {
    return expected + extra ? `${(100 * right / (expected + extra)).toFixed(1)}%` : "not scored";
}

const scoresOf = (result: StampResult) => result.runs.flatMap(r => r.score ?? []);

// The totals, with what couldn't be scored, so a good figure can't hide it.
export function summarizeStamps(results: StampResult[]) {
    return {
        ...addStampScores(results.flatMap(scoresOf)),
        runsFailed: results.reduce((total, r) => total + r.runs.filter(run => run.error !== undefined).length, 0),
        keysSkipped: results.filter(r => r.skipped).length,
        lostEntries: results.reduce((total, r) => total + (r.lost ?? 0), 0),
        uncheckedEntries: results.reduce((total, r) => total + (r.unchecked ?? 0), 0),
    };
}

export function formatStampReport(results: StampResult[]): string[] {
    if (results.length === 0) return ["Stamps: no approved stamp keys for these patterns."];
    const overall = summarizeStamps(results);
    const unscored = [
        ...(overall.runsFailed ? [`${overall.runsFailed} run(s) failed`] : []),
        ...(overall.keysSkipped ? [`${overall.keysSkipped} key(s) skipped`] : []),
        ...(overall.lostEntries ? [`${overall.lostEntries} lost entries to check again`] : []),
        ...(overall.uncheckedEntries ? [`${overall.uncheckedEntries} entries not approved yet`] : []),
    ];
    const lines = [
        `Stamps right:          ${stampPercent(overall)}   (numbers and notes on the PDF, ${overall.right} of ${overall.expected})`,
        ...(overall.fits ? [`With sums that fit:    ${stampPercent({ ...overall, right: overall.right + overall.fits })}   (${overall.fits} more differ from the key but fit the pattern's own sums)`] : []),
        `Wrong: ${overall.wrong}, missing: ${overall.missing}, extra: ${overall.extra}`,
        ...(unscored.length ? [`NOT SCORED: ${unscored.join(", ")}`] : []),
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
        if (result.lost) cell += `  ${result.lost} lost, to check again`;
        if (result.unchecked) cell += `  ${result.unchecked} not approved yet`;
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
