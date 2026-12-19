// Split a total between symmetric parts while preserving each part's repeat.
export function splitEven(total: number, repeat: number): number[] | null {
    if (!(total > 0 && repeat > 0) || total % 2 !== 0) return null;
    const part = total / 2;
    if (!Number.isInteger(part) || part % repeat !== 0) return null;
    return [part, part];
}
