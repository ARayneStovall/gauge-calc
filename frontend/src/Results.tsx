import { useEffect, useRef } from 'react';
import { byPart, capitalize, partName, snippet, twoColumns, type MissedChange, type PatternChange, type PatternResults, type UnbalancedTotal } from './resultsText';
import { FEEDBACK_FORM, feedbackLink } from './feedback';

// What the knitter asked for, shown at the top of either screen.
export interface Recalculation {
  pattern: string;
  size: string;
  sts: string;
  rows: string;
}

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

function countWord(count: number) {
  return NUMBER_WORDS[count] ?? String(count);
}

// "Toe", "Toe and Gusset", "Toe, Gusset and Heel"
function listOf(names: string[]) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

// The heading takes focus when a screen opens, so a screen reader starts there.
function useFocusOnOpen() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus();
  }, []);
  return heading;
}

function Facts({ recalculation }: { recalculation: Recalculation }) {
  const facts: Array<[string, string]> = [['Pattern', recalculation.pattern]];
  if (recalculation.size) facts.push(['Size', recalculation.size]);
  facts.push(['Your gauge', `${recalculation.sts} sts × ${recalculation.rows} rows`]);
  return (
    <dl className="facts">
      {facts.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// How the knitter leaves a results screen: back to the form with the same
// pattern, size and gauge, or with the pattern cleared.
export interface Leaving {
  onChange: () => void;
  onStartAgain: () => void;
}

function Layout({ heading, title, lede, actions, recalculation, children }: {
  heading: React.RefObject<HTMLHeadingElement | null>;
  title: string;
  lede: string;
  actions: React.ReactNode;
  recalculation: Recalculation;
  children: React.ReactNode;
}) {
  return (
    <div className="results">
      <div className="results-intro">
        <div className="results-title">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <p className="lede">{lede}</p>
        </div>
        <div className="results-actions">{actions}</div>
      </div>
      <Facts recalculation={recalculation} />
      {children}
      <FeedbackLine recalculation={recalculation} />
    </div>
  );
}

// Asks for a report on both screens, with the details already in the form.
function FeedbackLine({ recalculation }: { recalculation: Recalculation }) {
  const href = feedbackLink(FEEDBACK_FORM, recalculation);
  if (!href) return null;
  return (
    <p className="feedback">
      Something look wrong, or did it work well?{' '}
      <a href={href} target="_blank" rel="noopener noreferrer">
        Tell us<span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    </p>
  );
}

type Row = { words: string; at: number; was: string; page: number };

function NumberRow({ row, yours }: { row: Row; yours: React.ReactNode }) {
  const { before, number, after } = snippet(row);
  return (
    <tr>
      <th scope="row" className="where">
        {before}{number && <mark>{number}</mark>}{after}
      </th>
      <td className="number">{row.was}</td>
      <td className="number">{yours}</td>
      <td className="number">{row.page}</td>
    </tr>
  );
}

function changedTo(change: PatternChange) {
  return change.was === change.now ? <span className="same">stays {change.now}</span> : <strong className="new">{change.now}</strong>;
}

// What "usually the same" means, said only where a number has it.
function sameNote(numbers: MissedChange[] | undefined) {
  return numbers?.some(number => number.same)
    ? ' “Usually the same” marks a count that doesn’t normally change with gauge, such as a short-row step, an edge, a chart repeat or a pick-up ratio.'
    : '';
}

// A rough count where the server could give one, otherwise left to the knitter.
function missedTo(missed: MissedChange) {
  if (missed.same) return <span className="same stays">usually the&nbsp;same</span>;
  if (missed.suggestion === null) return <span className="same">work out</span>;
  return (
    <span className="about">
      about {missed.suggestion}
      {missed.fitRepeat && <>{' '}<span className="fit">fit to the repeat</span></>}
    </span>
  );
}

function PartTable<T extends Row>({ name, changes, yours, label }: { name: string; changes: T[]; yours: (row: T) => React.ReactNode; label: string }) {
  return (
    <section className="part">
      <h3>{name}</h3>
      <table aria-label={`${name}, ${label}`}>
        <thead>
          <tr>
            <th scope="col" className="where">Where</th>
            <th scope="col" className="number">Pattern</th>
            <th scope="col" className="number">Yours</th>
            <th scope="col" className="number">Page</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change, index) => <NumberRow key={index} row={change} yours={yours(change)} />)}
        </tbody>
      </table>
    </section>
  );
}

// The numbers left at the pattern's gauge, by part. Falls back to the part
// names alone from a server that doesn't send the numbers.
function MissedPanel({ missed, parts, hasPdf }: { missed: MissedChange[] | undefined; parts: string[]; hasPdf: boolean }) {
  const names = [...new Set(parts.map(partName))];
  if (!missed?.length && !names.length) return null;
  const count = missed?.length ?? 0;
  const where = hasPdf
    ? `Your PDF still shows the pattern’s ${count === 1 ? 'number' : 'numbers'} here.`
    : `${count === 1 ? 'This is the pattern’s number' : 'These are the pattern’s numbers'}.`;
  const about = missed?.some(number => number.suggestion !== null)
    ? ' “About” is a rough count from your gauge alone. It may not fit a stitch repeat or add up with other counts, so check it against the pattern before you knit.'
    : '';
  return (
    <section className="panel panel-alert">
      <h2>{count === 1 ? 'Work out this number yourself' : count ? `Work out these ${countWord(count).toLowerCase()} numbers yourself` : `Check ${names.length === 1 ? 'this part' : 'these parts'} yourself`}</h2>
      {missed?.length ? (
        <>
          <p>{where}{about}{sameNote(missed)}</p>
          <div className="columns">
            {twoColumns(byPart(missed)).filter(column => column.length).map((column, index) => (
              <div className="column" key={index}>
                {column.map(part => <PartTable key={part.name} name={part.name} changes={part.changes} yours={missedTo} label="numbers to work out" />)}
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <p>We couldn’t work out every number here, so some are still at the pattern’s gauge. Work them out for your gauge before you knit {names.length === 1 ? 'it' : 'them'}.</p>
          <ul className="part-list">
            {names.map(name => <li key={name}>{name}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}

// Numbers outside the size lists that look like counts. Not confirmed misses:
// the scan can flag a number that doesn't change with gauge.
function ManualReviewPanel({ numbers }: { numbers: MissedChange[] }) {
  if (!numbers.length) return null;
  return (
    <section className="panel">
      <h2>{numbers.length === 1 ? 'One more number to check' : `${countWord(numbers.length)} more numbers to check`}</h2>
      <p>These look like counts, but we aren’t sure they change with your gauge. Check each against the pattern before you knit.{sameNote(numbers)}</p>
      <div className="columns">
        {twoColumns(byPart(numbers)).filter(column => column.length).map((column, index) => (
          <div className="column" key={index}>
            {column.map(part => <PartTable key={part.name} name={part.name} changes={part.changes} yours={missedTo} label="numbers to check" />)}
          </div>
        ))}
      </div>
    </section>
  );
}

// Totals that came out different from the numbers they're made of. Only the
// ones we know how to check, so this can't promise that the rest add up.
function UnbalancedPanel({ totals }: { totals: UnbalancedTotal[] }) {
  if (!totals.length) return null;
  return (
    <section className="panel panel-alert">
      <h2>{totals.length === 1 ? 'One total doesn’t add up' : `${countWord(totals.length)} totals don’t add up`}</h2>
      <p>The numbers around {totals.length === 1 ? 'this total' : 'these totals'} no longer agree at your gauge. Check them before you knit.</p>
      <div className="part">
        <table aria-label="Totals that don’t add up">
          <thead>
            <tr>
              <th scope="col" className="where">Where</th>
              <th scope="col" className="number">Pattern</th>
              <th scope="col" className="number">Yours</th>
              <th scope="col" className="number">Parts make</th>
              <th scope="col" className="number">Page</th>
            </tr>
          </thead>
          <tbody>
            {totals.map((total, index) => {
              const { before, number, after } = snippet(total);
              return (
                <tr key={index}>
                  <th scope="row" className="where">{before}{number && <mark>{number}</mark>}{after}</th>
                  <td className="number">{total.was}</td>
                  <td className="number"><strong className="new">{total.now}</strong></td>
                  <td className="number">{total.parts}</td>
                  <td className="number">{total.page}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ReadyScreen({ recalculation, results, download }: {
  recalculation: Recalculation;
  results: PatternResults;
  download: { url: string; name: string };
}) {
  const heading = useFocusOnOpen();
  const manualReview = results.manualReview ?? [];
  const missed = [...new Set(results.missedParts.map(partName))];
  const notes = results.notes;
  const sameCount = results.changes.filter(change => change.was === change.now).length;
  const [left, right] = twoColumns(byPart(results.changes));

  const notesWord = notes.length === 1 ? 'One instruction changed' : `${countWord(notes.length)} instructions changed`;
  const missedCount = results.missed?.length ?? 0;
  let lede = 'Nothing is left in the size lists at the pattern’s gauge.';
  if (missedCount) {
    const numbers = missedCount === 1 ? 'One number' : `${countWord(missedCount)} numbers`;
    lede = `${numbers} in ${listOf(missed)} ${missedCount === 1 ? 'is' : 'are'} still the pattern’s own, so work ${missedCount === 1 ? 'it' : 'them'} out before you knit.`;
  } else if (missed.length) {
    // From a server that names the parts but not the numbers.
    lede = `Some numbers in ${listOf(missed)} are still the pattern’s own, so check ${missed.length === 1 ? 'that part' : 'those parts'} before you knit.`;
  }
  if (notes.length) lede += ` ${notesWord}, so read the ${notes.length === 1 ? 'note' : 'notes'} before you start.`;

  const unbalanced = results.unbalanced ?? [];
  if (unbalanced.length) lede += ` ${unbalanced.length === 1 ? 'One total doesn’t' : `${countWord(unbalanced.length)} totals don’t`} add up, so check ${unbalanced.length === 1 ? 'it' : 'them'} too.`;

  const sameSummary = sameCount ? ` ${countWord(sameCount)} ${sameCount === 1 ? 'comes' : 'come'} out the same at your gauge.` : '';

  return (
    <Layout
      heading={heading}
      title="Your pattern is ready"
      lede={lede}
      recalculation={recalculation}
      actions={
        <>
          <a className="action-button" href={download.url} download={download.name}>Download pattern</a>
          <span className="file-name">{download.name}</span>
        </>
      }
    >
      <UnbalancedPanel totals={unbalanced} />
      <MissedPanel missed={results.missed} parts={results.missedParts} hasPdf />
      <ManualReviewPanel numbers={manualReview} />

      {notes.length > 0 && (
        <section className="panel panel-alert">
          <h2>{notesWord}</h2>
          <p>The pattern’s own {notes.length === 1 ? 'instruction' : 'instructions'} would come out the wrong size at your gauge. {notes.length === 1 ? 'The note is' : 'The notes are'} in your PDF too.</p>
          <ul className="note-list">
            {notes.map((note, index) => (
              <li key={index}>
                <strong>{capitalize(note.text)}</strong>
                <span className="muted">Page {note.page}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {results.changes.length > 0 && (
        <section className="updated">
          <div className="updated-intro">
            <h2>Updated in your PDF</h2>
            <p><span className="screen-only">New numbers are printed in red over the old ones.</span><span className="print-only">New numbers are bold and underlined.</span>{sameSummary}</p>
            <p>We can only check some of a pattern’s totals, so count your stitches against them as you knit.</p>
          </div>
          <div className="columns">
            {[left, right].filter(column => column.length).map((column, index) => (
              <div className="column" key={index}>
                {column.map(part => <PartTable key={part.name} name={part.name} changes={part.changes} yours={changedTo} label="updated numbers" />)}
              </div>
            ))}
          </div>
        </section>
      )}
    </Layout>
  );
}

// No numbers changed, so no PDF is offered: it would be the knitter's own.
export function NothingChangedScreen({ recalculation, results, canChangeSize, onTryAnotherSize, leaving }: {
  recalculation: Recalculation;
  results: PatternResults;
  canChangeSize: boolean;
  onTryAnotherSize: () => void;
  leaving: Leaving;
}) {
  const heading = useFocusOnOpen();
  const forSize = recalculation.size ? ` for size ${recalculation.size}` : '';

  return (
    <Layout
      heading={heading}
      title="We didn’t change any numbers"
      lede={`We couldn’t change any numbers in your PDF${forSize}, so there’s no new PDF. Your pattern is just as it was.`}
      recalculation={recalculation}
      actions={
        <>
          {canChangeSize && <button type="button" className="action-button" onClick={onTryAnotherSize}>Try a different size</button>}
          <button type="button" className={canChangeSize ? 'action-button secondary' : 'action-button'} onClick={leaving.onStartAgain}>Choose another pattern</button>
        </>
      }
    >
      <MissedPanel missed={results.missed} parts={results.missedParts} hasPdf={false} />
      <section className="panel">
        <h2>What you can do</h2>
        <ul className="advice">
          {canChangeSize && <li><strong>Try a different size.</strong> Some patterns work in one size and not another.</li>}
          <li><strong>Try another pattern.</strong> Patterns written out row by row work best.</li>
        </ul>
      </section>
    </Layout>
  );
}
