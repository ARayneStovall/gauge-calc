import type { Gauge } from "../types.js";

export function stitchesToInches(count: number, gauge: Gauge): number {
    return gauge.sts > 0 ? count / gauge.sts * 4 : 0;
}

export function stitchesToCm(count: number, gauge: Gauge): number {
    return gauge.sts > 0 ? count / gauge.sts * 10 : 0;
}

export function rowsToInches(count: number, gauge: Gauge): number {
    return gauge.rows > 0 ? count / gauge.rows * 4 : 0;
}

export function rowsToCm(count: number, gauge: Gauge): number {
    return gauge.rows > 0 ? count / gauge.rows * 10 : 0;
}

export function gaugeScale(pattern: Gauge, knitter: Gauge): { stitches: number; rows: number } {
    return {
        stitches: pattern.sts > 0 ? knitter.sts / pattern.sts : 0,
        rows: pattern.rows > 0 ? knitter.rows / pattern.rows : 0,
    };
}
