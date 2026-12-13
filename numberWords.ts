// Numbers written as words: "Repeat Round 1 nineteen more times".

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

// Any number from two to ninety-nine. The tens come first, and the longer of
// "six" and "sixteen", so the whole word is read.
export const NUMBER_WORD = `(?:(?:${TENS.slice(2).join("|")})(?:(?:\\s*-\\s*|\\s+)(?:${ONES.slice(1, 10).join("|")}))?|${ONES.slice(2).reverse().join("|")})\\b`;

export function toNumberWord(value: number): string {
    if (value < 20) return ONES[value] ?? String(value);
    if (value > 99) return String(value);
    const ones = value % 10;
    return TENS[Math.floor(value / 10)]! + (ones ? `-${ONES[ones]}` : "");
}

// A number's word in the same capitals as the one it replaces.
export function toNumberWordLike(value: number, printed: string): string {
    const word = toNumberWord(value);
    if (printed === printed.toUpperCase()) return word.toUpperCase();
    return /^[A-Z]/.test(printed) ? word[0]!.toUpperCase() + word.slice(1) : word;
}

// The value of a number in digits or words, or NaN.
export function readNumber(text: string): number {
    if (/^\d+$/.test(text)) return Number(text);
    const [first, second, ...rest] = text.toLowerCase().split(/[\s-]+/);
    const ones = ONES.indexOf(first ?? "");
    if (second === undefined && ones !== -1) return ones;
    const tens = TENS.indexOf(first || "none");
    const unit = second === undefined ? 0 : ONES.indexOf(second);
    return tens > 1 && unit >= 0 && unit < 10 && rest.length === 0 && second !== "zero" ? 10 * tens + unit : NaN;
}

const NUMBER_AT = new RegExp(`\\d+|\\b${NUMBER_WORD}`, "iy");

// The whole number starting at an offset, as printed.
export function numberAt(text: string, offset: number): string | undefined {
    if (/\d/.test(text[offset - 1] ?? "")) return undefined;
    NUMBER_AT.lastIndex = offset;
    return NUMBER_AT.exec(text)?.[0];
}

export function allNumbers(text: string): { offset: number; text: string }[] {
    return [...text.matchAll(new RegExp(NUMBER_AT.source, "gi"))].map(m => ({ offset: m.index, text: m[0] }));
}
