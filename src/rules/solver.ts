// General bounded search helpers for construction solvers. Callers supply
// constraints and measurement errors; this file does not know any garment.
export function integerRange(ideal: number, spread: number, smallest = 1): number[] {
    if (!Number.isFinite(ideal) || !Number.isFinite(spread) || spread < 0) return [];
    const center = Math.round(ideal);
    const first = Math.max(smallest, center - Math.ceil(spread));
    const last = center + Math.ceil(spread);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

export function evenRange(ideal: number, spread: number, smallest = 2): number[] {
    return integerRange(ideal, spread, smallest).filter(value => value % 2 === 0);
}

export function nearestIntegers(ideal: number, below: number, above: number, smallest = 1): number[] {
    if (!Number.isFinite(ideal)) return [];
    const center = Math.floor(ideal);
    return Array.from({ length: below + above + 1 }, (_, i) => center - below + i)
        .filter(value => value >= smallest);
}

export interface Candidate<T> {
    value: T;
    error: number;
}

export function bestCandidate<T>(candidates: Iterable<Candidate<T>>, tolerance = 1e-9): Candidate<T> | null {
    let best: Candidate<T> | null = null;
    for (const candidate of candidates) {
        if (!Number.isFinite(candidate.error)) continue;
        if (!best || candidate.error < best.error - tolerance) best = candidate;
    }
    return best;
}

export function considerCandidate<T>(best: Candidate<T> | null, value: T, error: number, tolerance = 1e-9): Candidate<T> | null {
    if (!Number.isFinite(error)) return best;
    return !best || error < best.error - tolerance ? { value, error } : best;
}
