// The beta feedback form, a Google Form. `url` is the form's link up to
// "viewform", and each field is the number after "entry." for that question
// (the form's "Get pre-filled link" shows them). Set it to null to take the
// feedback link off the results screens.
export const FEEDBACK_FORM: FeedbackForm | null = {
  url: 'https://docs.google.com/forms/d/e/1FAIpQLSdAHk_tqW77ukuOMoBB-SI_hXhzGdRR9U9LqlAjYoZ4bHemdw/viewform',
  fields: { pattern: '539289163', size: '1790349041', gauge: '204459170' },
};

export interface FeedbackForm {
  url: string;
  fields: { pattern: string; size: string; gauge: string };
}

// What the knitter asked for, as the results screens show it.
export interface FeedbackDetails {
  pattern: string;
  size: string;
  sts: string;
  rows: string;
}

// The form's address with the pattern, size and gauge already filled in, so
// the knitter only has to say what happened. Null when there's no form yet.
export function feedbackLink(form: FeedbackForm | null, details: FeedbackDetails): string | null {
  if (!form) return null;
  const link = new URL(form.url);
  link.searchParams.set('usp', 'pp_url');
  link.searchParams.set(`entry.${form.fields.pattern}`, details.pattern);
  if (details.size) link.searchParams.set(`entry.${form.fields.size}`, details.size);
  link.searchParams.set(`entry.${form.fields.gauge}`, `${details.sts} sts × ${details.rows} rows per 4 in`);
  return link.href;
}
