// Short-row turns stay symmetric: a turn may leave stitches on each side,
// but the two sides must be the same parity as the pattern.
export function symmetricSplit(total: number, ideal: number): number | null {
    if (!Number.isInteger(total) || !Number.isInteger(ideal) || total < 2) return null;
    const side = total % 2 === 0 ? 2 * Math.round(ideal / 2) : 2 * Math.floor(ideal / 2) + 1;
    return side >= 1 && side <= total - 1 ? side : null;
}
