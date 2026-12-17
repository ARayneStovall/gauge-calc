// The feedback link: a Google Form address with the knitter's pattern, size
// and gauge filled in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEEDBACK_FORM, feedbackLink, type FeedbackForm } from '../src/feedback.ts';

const form: FeedbackForm = {
  url: 'https://docs.google.com/forms/d/e/FORM_ID/viewform',
  fields: { pattern: '111', size: '222', gauge: '333' },
};

const harvest = { pattern: 'HARVEST tincanknits', size: 'S', sts: '20', rows: '28' };

// The filled-in answers, read back the way Google Forms reads them.
function answers(link: string) {
  return Object.fromEntries(new URL(link).searchParams);
}

test('no form yet means no link', () => {
  assert.equal(feedbackLink(null, harvest), null);
});

test('the link opens the form with the pattern, size and gauge filled in', () => {
  const link = feedbackLink(form, harvest)!;
  assert.ok(link.startsWith('https://docs.google.com/forms/d/e/FORM_ID/viewform?'));
  assert.deepEqual(answers(link), {
    usp: 'pp_url',
    'entry.111': 'HARVEST tincanknits',
    'entry.222': 'S',
    'entry.333': '20 sts × 28 rows per 4 in',
  });
});

test('the real form setting gives a working Google Forms link', () => {
  // The link is built while the results screen draws, so a broken address
  // here would blank the knitter's results. Fail here first instead.
  // (When the form is switched off, there's nothing to check.)
  if (!FEEDBACK_FORM) return;
  const link = new URL(feedbackLink(FEEDBACK_FORM, harvest)!);
  assert.equal(link.origin, 'https://docs.google.com');
  assert.match(link.pathname, /^\/forms\/d\/e\/[\w-]+\/viewform$/);
  const { pattern, size, gauge } = FEEDBACK_FORM.fields;
  for (const id of [pattern, size, gauge]) assert.match(id, /^\d+$/);
  assert.equal(new Set([pattern, size, gauge]).size, 3);
  assert.equal(link.searchParams.get(`entry.${pattern}`), 'HARVEST tincanknits');
});

test('a pattern with no size list leaves the size question empty', () => {
  const link = feedbackLink(form, { ...harvest, size: '' })!;
  assert.equal('entry.222' in answers(link), false);
  assert.equal(answers(link)['entry.111'], 'HARVEST tincanknits');
});

test('names with & # ? + and spaces come through whole', () => {
  // Characters that would end or split an answer if they weren't encoded.
  const pattern = 'Salt & Pepper #2? Yes + more';
  const size = '6-12 mo';
  const link = feedbackLink(form, { ...harvest, pattern, size })!;
  assert.equal(answers(link)['entry.111'], pattern);
  assert.equal(answers(link)['entry.222'], size);
  assert.equal(new URL(link).searchParams.getAll('entry.111').length, 1);
});
