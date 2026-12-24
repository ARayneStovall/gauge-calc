// The line a designer or shop prints at the foot of every page: "© Some Name 2024",
// and the stock number some shops add ("shop-pattern-sku:1000-000-0000"). The
// numbers in them don't change with gauge, and each page's footer lands in the
// middle of the instructions when the text is read, so the readers skip them.
// These match the shape, not any one designer's or shop's name.

// "© " then one to four name words, then a year. The name may hold accents or
// punctuation, but no digits.
export const COPYRIGHT_LINE = String.raw`©\s*(?:[^\d\s|©]+\s+){1,4}\d{4}`;

// A "…sku:" label and what follows it, up to the next space.
export const SKU_LINE = String.raw`[\w-]*sku:[\w-]*`;
