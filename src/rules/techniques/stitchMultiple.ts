// A stitch count keeps the pattern's repeat and its leftover. Fixed edge
// stitches stay outside the repeat.
export function remainder(count: number, multiple: number): number {
    const repeat = multiple > 0 ? multiple : 1;
    return ((count % repeat) + repeat) % repeat;
}

export function validCount(nearest: number, multiple: number, original: number): number {
    const repeat = multiple > 0 ? multiple : 1;
    const base = remainder(original, repeat);
    const repeats = Math.floor((nearest - base) / repeat + 0.5);
    const smallest = base > 0 ? base : repeat;
    return Math.max(smallest, base + repeats * repeat);
}

export function countWithEdges(nearest: number, edgeStitches: number, multiple: number, original: number): number | null {
    if (!(edgeStitches >= 0 && Number.isInteger(edgeStitches))) return null;
    const interior = nearest - edgeStitches;
    if (interior < 1) return null;
    const originalInterior = original - edgeStitches;
    if (originalInterior < 1) return null;
    const repeat = multiple > 0 ? multiple : 1;
    const freshInterior = validCount(interior, repeat, originalInterior);
    return freshInterior + edgeStitches;
}
