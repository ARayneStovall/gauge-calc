// What the server sends back with the new PDF (see describeResults in
// extractStampText.ts), and the tidying the page does before showing it.

export interface PatternChange {
  section: string;
  page: number;
  was: string;
  now: string;
  // The pattern's own words around the number, and where the number starts in them.
  words: string;
  at: number;
}

// A number left at the pattern's gauge. `suggestion` is a rough count, sent
// only for plain stitch counts. `fitRepeat` marks one in a part with a stitch
// repeat, which it may not fit, and `same` a count that doesn't usually change
// with gauge.
export interface MissedChange {
  section: string;
  page: number;
  was: string;
  words: string;
  at: number;
  suggestion: number | null;
  fitRepeat?: boolean;
  same?: boolean;
}

// A total that no longer adds up: the PDF shows `now`, but the numbers it's
// made of add up to `parts`.
export interface UnbalancedTotal {
  page: number;
  words: string;
  at: number;
  was: string;
  now: string;
  parts: number;
}

export interface PatternResults {
  changes: PatternChange[];
  notes: Array<{ page: number; text: string }>;
  // Parts with numbers still at the pattern's gauge.
  missedParts: string[];
  // Those numbers. Missing from a server older than the page.
  missed?: MissedChange[];
  // Likely count-like numbers outside size lists, shown for manual checking.
  manualReview?: MissedChange[];
  // Missing from a server older than the page.
  unbalanced?: UnbalancedTotal[];
}

// Section names come as the pattern prints them: "collar", "RIBBING".
export function partName(section: string) {
  const name = section.trim() || 'Other parts';
  const plain = name === name.toUpperCase() ? name.toLowerCase() : name;
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

export function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Numbers grouped by part, in the order the parts come in the pattern.
export function byPart<T extends { section: string }>(changes: T[]) {
  const parts = new Map<string, T[]>();
  for (const change of changes) {
    const name = partName(change.section);
    parts.set(name, [...(parts.get(name) ?? []), change]);
  }
  return [...parts].map(([name, list]) => ({ name, changes: list }));
}

// Splits the parts into two columns of about the same length.
export function twoColumns<T extends { changes: unknown[] }>(parts: T[]): [T[], T[]] {
  const total = parts.reduce((sum, part) => sum + part.changes.length + 2, 0);
  const left: T[] = [];
  let length = 0;
  for (const part of parts) {
    if (length > 0 && length + (part.changes.length + 2) / 2 > total / 2) break;
    left.push(part);
    length += part.changes.length + 2;
  }
  return [left, parts.slice(left.length)];
}

// Share buttons some designers' PDFs carry as text: "facebook-square instagram
// ravelry pinterest envelope". Only a run of two or more, since "envelope" or
// "Ravelry" on its own can be part of the pattern.
const ICON_WORD = '(?:facebook(?:-square)?|instagram|ravelry|pinterest|envelope|twitter|youtube|tiktok)';
const SHARE_ICONS = new RegExp(`(?:^|\\s)${ICON_WORD}(?:\\s+${ICON_WORD})+(?=\\s|$)`, 'gi');

// Some PDF fonts lose ligatures, and the text then reads "s�tch" or "�mes".
// These are the knitting words they turn up in; any other word keeps a gap.
const LIGATURES = ['ffi', 'ffl', 'ff', 'fi', 'fl', 'ft', 'ti', 'tt'];
const LIGATURE_WORDS = new Set([
  'stitch', 'stitches', 'stitched', 'time', 'times', 'first', 'finish', 'finished', 'finishing',
  'off', 'cuff', 'cuffs', 'left', 'lift', 'after', 'fit', 'fits', 'fitted', 'fitting', 'five',
  'fifth', 'fifteen', 'fifty', 'field', 'final', 'finally', 'fine', 'flat', 'flap', 'float',
  'floats', 'different', 'difference', 'section', 'sections', 'instruction', 'instructions',
  'continue', 'continuing', 'repetition', 'position', 'additional', 'until', 'button', 'buttons',
  'bottom', 'pattern', 'patterns', 'setting', 'knitting', 'knitted', 'specified', 'shifted', 'soft',
  'cast-off', 'stockinette', 'optional', 'directions', 'rotation', 'notice',
]);

function mendLigatures(text: string) {
  return text.replace(/[\p{L}-]*\uFFFD[\p{L}\uFFFD-]*/gu, word => {
    // A word with two gaps may have lost two different ligatures, so only a
    // listed word will do for it.
    const gaps = word.split('\uFFFD').length - 1;
    for (const lig of LIGATURES) {
      const mended = word.replaceAll('\uFFFD', lig);
      if (LIGATURE_WORDS.has(mended.toLowerCase()) || (gaps === 1 && /tions?$/i.test(mended))) return mended;
    }
    return word.replaceAll('\uFFFD', '·');
  });
}

// Web addresses and the footer some PDF makers print on every page:
// "TCPDF (www.tcpdf.org)". Each goes with the space before it, so the sentence
// keeps its own full stop and brackets: "visit www.example.com. Cast on" reads
// "visit. Cast on". An address in brackets goes with its brackets, and so do
// words beside it that only point to it: "(see www.example.com)" would
// otherwise read "(see)". A bracket with any other word, such as "(or 44 sts,
// www.example.com)", may be part of the pattern, so it keeps its words and
// loses only the address.
const TCPDF_FOOTER = /\s*\bTCPDF\s*\(www\.tcpdf\.org\)/gi;
const BRACKETED = /\s*\(([^()]*)\)/g;
// A dropped bracket leaves this mark while brackets around it are checked, so
// "(see (www.example.com))" sees an address in the outer bracket too. Some
// PDFs' text has this character where a glyph couldn't be read, so tidy turns
// those into spaces first.
const DROPPED = '\u0000';
const ADDRESS = /(?:https?:\/\/|www\.)/i;
const isAddress = (text: string) => ADDRESS.test(text) || text.includes(DROPPED);
// One word is an address only if it is one, or is a dropped bracket's mark on
// its own: in "(see (www.example.com)rows)" the mark sticks to "rows", which
// is a pattern word.
const isAddressWord = (word: string) => ADDRESS.test(word) || word === DROPPED;
// A bracket goes whole only if it starts with one of these and its other
// words are all POINTER_WORDS. "(or more, see www.example.com)" starts with a
// pattern word, so it stays.
const LEADING_POINTERS = new Set([
  'see', 'visit', 'watch', 'video', 'videos', 'tutorial', 'tutorials', 'check', 'find', 'link',
]);
const POINTER_WORDS = new Set([
  ...LEADING_POINTERS, 'at', 'on', 'for', 'here', 'help', 'info', 'information', 'details',
  'website', 'site', 'blog', 'the', 'my', 'our', 'a', 'out', 'go', 'to', 'also',
]);
const PAGE_CLUTTER = /\s*\b(?:https?:\/\/|www\.)[^\s()]*[^\s().,;:!?]/gi;
// Words left hanging when a kept bracket's last words were its address:
// "(k2, p2, see www.example.com)" reads "(k2, p2)". "then", "and", "also" and
// "please" go only just before one of the pointing words, since on their own
// they can end a real instruction: "(knit to end, then www.example.com)"
// keeps "then". Only the last pointing word goes, since one before it may be
// the pattern's: "(repeat from here, see www.example.com)" keeps "here". The
// first word of the bracket always stays.
const DANGLING = /[\s,;:]+(?:(?:then|and|also|please)[\s,;:]+)*(?:see|visit|at|here)\b[\s,;:]*$/i;

// A kept bracket that ends in an address loses the address and the words
// hanging before it. An address elsewhere in it is left to PAGE_CLUTTER.
function trimAddressEnd(inside: string) {
  const words = inside.trim().split(/\s+/);
  if (!isAddressWord(words[words.length - 1])) return inside;
  while (words.length > 0 && isAddressWord(words[words.length - 1])) words.pop();
  return words.join(' ').replace(DANGLING, '').replace(/[\s,;:]+$/, '');
}

function dropAddressBrackets(text: string) {
  // Innermost brackets first, then again for the brackets around them.
  let before;
  do {
    before = text;
    text = text.replace(BRACKETED, (bracket, inside: string) => {
      if (!isAddress(inside)) return bracket;
      const words = inside.split(/\s+/)
        .filter(word => !isAddressWord(word))
        .map(word => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))
        .filter(word => word);
      const onlyPoints = words.length === 0
        || (LEADING_POINTERS.has(words[0]) && words.every(word => POINTER_WORDS.has(word)));
      if (onlyPoints) return ` ${DROPPED}`;
      return `${bracket.slice(0, bracket.indexOf('('))}(${trimAddressEnd(inside)})`;
    });
  } while (text !== before);
  // A dropped bracket takes the space before it, so a space goes back between
  // the words on either side: "40 sts(see www.example.com)and join" reads
  // "40 sts and join". None goes before punctuation or at either end.
  return text.split(` ${DROPPED}`).reduce((joined, next) =>
    joined + (/^$|^[\s.,;:!?)\]]/.test(next) || /(?:^|\s)$/.test(joined) ? '' : ' ') + next);
}

// Stands in for the changed number while the words around it are tidied, so
// a bracket around the number is seen whole. It has a letter, so a bracket
// holding it never counts as only pointing to an address.
const NUMBER = '\u0001N\u0001';

function tidy(text: string) {
  const withoutFooter = mendLigatures(text.replaceAll(DROPPED, ' '))
    .replace(SHARE_ICONS, ' ').replace(TCPDF_FOOTER, '');
  // An address removed from the start or end of a kept bracket would leave
  // "( has a video)", so no space is kept just inside a bracket.
  return dropAddressBrackets(withoutFooter).replace(PAGE_CLUTTER, '').replace(/\s+/g, ' ')
    .replace(/\( /g, '(').replace(/ \)/g, ')');
}

const BEFORE_CHARS = 70;
const AFTER_CHARS = 45;

// The words around a change, with the number picked out: { before, number, after }.
// Long runs of text are cut at a word, so each row stays a line or two.
export function snippet({ words, at, was }: { words: string; at: number; was: string }) {
  if (words.slice(at, at + was.length) !== was) return { before: tidy(words).trim(), number: '', after: '' };
  const [rawBefore, rawAfter] = [words.slice(0, at), words.slice(at + was.length)]
    .map(side => side.replaceAll('\u0001', ' '));
  const tidied = tidy(rawBefore + NUMBER + rawAfter);
  const where = tidied.indexOf(NUMBER);
  // The number is never lost in tidying, but should it be, each side is
  // tidied on its own as before.
  let before = (where >= 0 ? tidied.slice(0, where) : tidy(rawBefore)).trimStart();
  let after = (where >= 0 ? tidied.slice(where + NUMBER.length) : tidy(rawAfter)).trimEnd();
  if (before.length > BEFORE_CHARS) {
    // At a word where there is one, otherwise mid-run. The space just before
    // the number doesn't count, since cutting there would leave nothing.
    const start = before.length - BEFORE_CHARS;
    const space = before.trimEnd().indexOf(' ', start);
    before = '…' + before.slice(space >= 0 ? space + 1 : start);
  }
  else if (/^\p{Ll}/u.test(before)) before = '…' + before;
  const cut = after.lastIndexOf(' ', AFTER_CHARS);
  if (after.length > AFTER_CHARS && cut > 0) after = after.slice(0, cut) + '…';
  return { before, number: was, after };
}
