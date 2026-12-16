// How the results page tidies the pattern's words around a number: web
// addresses, the brackets they sit in, and the TCPDF footer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snippet } from '../src/resultsText.ts';

// The tidied words before the number, as the results row shows them.
function before(words: string, number = '40') {
  return snippet({ words, at: words.lastIndexOf(number), was: number }).before.trim();
}

// The tidied words after the number.
function after(words: string, number: string) {
  return snippet({ words, at: words.indexOf(number), was: number }).after.trim();
}

test('a bracket that only points to an address goes whole', () => {
  assert.equal(before('Cast on (see www.example.com) 40'), 'Cast on');
  assert.equal(before('Cast on (video at www.example.com) 40'), 'Cast on');
  assert.equal(before('Cast on (see www.example.com for help) 40'), 'Cast on');
  assert.equal(before('Cast on (See: www.example.com) 40'), 'Cast on');
  assert.equal(before('Cast on (watch the video on our website, https://example.com/a) 40'), 'Cast on');
  assert.equal(before('Cast on (https://youtu.be/abc) 40'), 'Cast on');
});

test('the TCPDF footer goes with its name', () => {
  assert.equal(before('Sleeve | Powered by TCPDF (www.tcpdf.org) Cast on 40'), 'Sleeve | Powered by Cast on');
});

test('a bracket with pattern words keeps them and loses the address', () => {
  assert.equal(after('Cast on 9 (or 44 sts, www.example.com/video). Join', '9'), '(or 44 sts). Join');
  assert.equal(before('Work (k2, p2, see www.example.com) to end 12', '12'), 'Work (k2, p2) to end');
  assert.equal(before('Cast on (Ravelry at www.example.com) 40'), 'Cast on (Ravelry)');
  assert.equal(after('Knit 40 rows (or more, see www.example.com for help). Then', '40'), 'rows (or more, see for help). Then');
  assert.equal(before('Cast on (for help see www.example.com) 40'), 'Cast on (for help)');
});

test('a bracket without an address is left alone', () => {
  assert.equal(before('Cast on (k2, p2) 40'), 'Cast on (k2, p2)');
  assert.equal(before('Cast on (knit to the end) 40'), 'Cast on (knit to the end)');
});

test('a bracket around the number is tidied whole and always kept', () => {
  const words = 'Cast on (40 sts, see www.example.com) and join';
  assert.deepEqual(snippet({ words, at: 9, was: '40' }), { before: 'Cast on (', number: '40', after: ' sts) and join' });
  const alone = 'Cast on (40, www.example.com) and join';
  assert.deepEqual(snippet({ words: alone, at: 9, was: '40' }), { before: 'Cast on (', number: '40', after: ') and join' });
  const pointer = 'Cast on (see www.example.com for 40) and join';
  assert.deepEqual(snippet({ words: pointer, at: pointer.indexOf('40'), was: '40' }),
    { before: 'Cast on (see for ', number: '40', after: ') and join' });
});

test('brackets before and after the number are tidied as before', () => {
  const words = 'Cast on (see www.example.com) 40 sts (video at www.example.com) and join';
  assert.deepEqual(snippet({ words, at: words.indexOf('40'), was: '40' }), { before: 'Cast on ', number: '40', after: ' sts and join' });
  const kept = 'Cast on (k2, p2, see www.example.com) 40 sts (or 44, www.example.com) and join';
  assert.deepEqual(snippet({ words: kept, at: kept.indexOf('40'), was: '40' }),
    { before: 'Cast on (k2, p2) ', number: '40', after: ' sts (or 44) and join' });
});

test('a NUL in the PDF text is a space, not a dropped address', () => {
  assert.equal(before('Cast on (k2\u0000p2) 40'), 'Cast on (k2 p2)');
  assert.equal(before('Cast on (k2, p2\u0000see www.example.com) 40'), 'Cast on (k2, p2)');
});

test('words left hanging before an address at the end of a bracket go', () => {
  assert.equal(before('Cast on (k2, p2, then see www.example.com) 40'), 'Cast on (k2, p2)');
  assert.equal(before('Cast on (k2, p2, see: www.example.com) 40'), 'Cast on (k2, p2)');
  assert.equal(before('Cast on (watch the long tail video at https://example.com/a) 40'), 'Cast on (watch the long tail video)');
  assert.equal(before('Cast on (k2, p2, more at www.example.com ) 40'), 'Cast on (k2, p2, more)');
  assert.equal(before('Cast on (k2, p2, and please see www.example.com) 40'), 'Cast on (k2, p2)');
});

test('words that can end an instruction stay unless they lead to a pointing word', () => {
  assert.equal(before('Cast on (knit to end, then www.example.com) 40'), 'Cast on (knit to end, then)');
  assert.equal(before('Cast on (k2, p2, work to www.example.com) 40'), 'Cast on (k2, p2, work to)');
  assert.equal(before('Cast on (k2, p2 and www.example.com) 40'), 'Cast on (k2, p2 and)');
  assert.equal(before('Repeat (repeat from here, see www.example.com) 40'), 'Repeat (repeat from here)');
});

test('an address in the middle of a kept bracket loses only the address', () => {
  assert.equal(before('Cast on (see www.example.com for size 2) sts 40'), 'Cast on (see for size 2) sts');
});

test('nested brackets are checked again once an inner one goes', () => {
  assert.equal(before('Cast on (see (www.example.com)) 40'), 'Cast on');
  assert.equal(before('Cast on (k2, p2 (see www.example.com)) 40'), 'Cast on (k2, p2)');
  assert.equal(before('Cast on (see (www.example.com) for 3 sts) 40'), 'Cast on (see for 3 sts)');
  assert.equal(before('Cast on (k2 (p2) k2) (see www.example.com) 40'), 'Cast on (k2 (p2) k2)');
  assert.equal(before('Cast on (see (www.example.com)rows) 40'), 'Cast on (see rows)');
  assert.equal(before('Cast on (k2 (see www.example.com)and p2) 40'), 'Cast on (k2 and p2)');
});

test('a dropped bracket leaves one space between words, none before punctuation', () => {
  assert.equal(after('Cast on 40 sts(see www.example.com)and join', '40'), 'sts and join');
  assert.equal(after('Cast on 40 sts and join (see www.example.com). Then', '40'), 'sts and join. Then');
  assert.equal(after('Cast on 40 sts (see www.example.com) and join', '40'), 'sts and join');
  assert.equal(before('Cast on(see www.example.com)40'), 'Cast on');
});

test('no space is kept just inside a bracket', () => {
  assert.equal(before('Cast on (www.example.com has a video of this step) 40'), 'Cast on (has a video of this step)');
  assert.equal(before('Cast on ( k2, p2 ) 40'), 'Cast on (k2, p2)');
});

test('an address outside brackets goes, and the sentence keeps its full stop', () => {
  assert.equal(before('visit www.example.com. Cast on 40'), '…visit. Cast on');
});
