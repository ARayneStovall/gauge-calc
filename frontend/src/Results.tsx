import { useEffect, useRef } from 'react';
import { byPart, capitalize, partName, snippet, twoColumns, type PatternChange, type PatternResults } from './resultsText';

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

function Layout({ heading, title, lede, actions, recalculation, leaving, children }: {
  heading: React.RefObject<HTMLHeadingElement | null>;
  title: string;
  lede: string;
  actions: React.ReactNode;
  recalculation: Recalculation;
  leaving: Leaving;
  children: React.ReactNode;
}) {
  return (
    <div className="results">
      <header className="results-header">
        <strong className="brand">gaugeCalc</strong>
        <nav className="results-nav">
          <button type="button" className="text-button" onClick={leaving.onChange}>Change size or gauge</button>
          <button type="button" className="text-button" onClick={leaving.onStartAgain}>Start another pattern</button>
        </nav>
      </header>
      <div className="results-intro">
        <div className="results-title">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <p className="lede">{lede}</p>
        </div>
        <div className="results-actions">{actions}</div>
      </div>
      <Facts recalculation={recalculation} />
      {children}
    </div>
  );
}

function ChangeRow({ change }: { change: PatternChange }) {
  const { before, number, after } = snippet(change);
  const isSame = change.was === change.now;
  return (
    <tr>
      <th scope="row" className="where">
        {before}{number && <mark>{number}</mark>}{after}
      </th>
      <td className="number">{change.was}</td>
      <td className="number">{isSame ? <span className="same">stays {change.now}</span> : <strong className="new">{change.now}</strong>}</td>
      <td className="number">{change.page}</td>
    </tr>
  );
}

function PartTable({ name, changes }: { name: string; changes: PatternChange[] }) {
  return (
    <section className="part">
      <h3>{name}</h3>
      <table aria-label={`${name}, updated numbers`}>
        <thead>
          <tr>
            <th scope="col" className="where">Where</th>
            <th scope="col" className="number">Pattern</th>
            <th scope="col" className="number">Yours</th>
            <th scope="col" className="number">Page</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change, index) => <ChangeRow key={index} change={change} />)}
        </tbody>
      </table>
    </section>
  );
}

export function ReadyScreen({ recalculation, results, download, leaving }: {
  recalculation: Recalculation;
  results: PatternResults;
  download: { url: string; name: string };
  leaving: Leaving;
}) {
  const heading = useFocusOnOpen();
  const missed = [...new Set(results.missedParts.map(partName))];
  const notes = results.notes;
  const sameCount = results.changes.filter(change => change.was === change.now).length;
  const [left, right] = twoColumns(byPart(results.changes));

  const notesWord = notes.length === 1 ? 'One instruction changed' : `${countWord(notes.length)} instructions changed`;
  let lede = missed.length
    ? `Some numbers in ${listOf(missed)} are still the pattern’s own, so check ${missed.length === 1 ? 'that part' : 'those parts'} before you knit.`
    : 'Nothing is left in the size lists at the pattern’s gauge.';
  if (notes.length) lede += ` ${notesWord}, so read the ${notes.length === 1 ? 'note' : 'notes'} before you start.`;

  let summary = 'New numbers are printed in red over the old ones.';
  if (sameCount) summary += ` ${countWord(sameCount)} ${sameCount === 1 ? 'comes' : 'come'} out the same at your gauge.`;

  return (
    <Layout
      heading={heading}
      title="Your pattern is ready"
      lede={lede}
      recalculation={recalculation}
      leaving={leaving}
      actions={
        <>
          <a className="action-button" href={download.url} download={download.name}>Download pattern</a>
          <span className="file-name">{download.name}</span>
        </>
      }
    >
      {missed.length > 0 && (
        <section className="panel panel-alert">
          <h2>Check {missed.length === 1 ? 'this part' : 'these parts'} yourself</h2>
          <p>We couldn’t work out every number here, so some are still at the pattern’s gauge. Work them out for your gauge before you knit {missed.length === 1 ? 'it' : 'them'}.</p>
          <ul className="part-list">
            {missed.map(name => <li key={name}>{name}</li>)}
          </ul>
        </section>
      )}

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
            <p>{summary}</p>
          </div>
          <div className="columns">
            {[left, right].filter(column => column.length).map((column, index) => (
              <div className="column" key={index}>
                {column.map(part => <PartTable key={part.name} {...part} />)}
              </div>
            ))}
          </div>
        </section>
      )}
    </Layout>
  );
}

// No PDF to download: either the server wouldn't rescale the pattern, naming
// the parts it couldn't work out, or it found no numbers to change at all.
export function StuckScreen({ recalculation, parts, nothingChanged, canChangeSize, onTryAnotherSize, leaving }: {
  recalculation: Recalculation;
  parts: string[];
  nothingChanged: boolean;
  canChangeSize: boolean;
  onTryAnotherSize: () => void;
  leaving: Leaving;
}) {
  const heading = useFocusOnOpen();
  const names = [...new Set(parts.map(partName))];
  const forSize = recalculation.size ? ` for size ${recalculation.size}` : '';
  const onChooseAnotherPattern = leaving.onStartAgain;

  return (
    <Layout
      heading={heading}
      title={nothingChanged ? 'We didn’t change any numbers' : 'We can’t rescale this pattern reliably yet'}
      lede={nothingChanged
        ? `We couldn’t find any numbers to work out${forSize}, so there’s no new PDF. Your pattern is just as it was.`
        : `Some of its numbers couldn’t be worked out${forSize}. Changing only some of them could leave you with pieces that don’t fit together, so we haven’t made a PDF.`}
      recalculation={recalculation}
      leaving={leaving}
      actions={
        <>
          {canChangeSize && <button type="button" className="action-button" onClick={onTryAnotherSize}>Try a different size</button>}
          <button type="button" className={canChangeSize ? 'action-button secondary' : 'action-button'} onClick={onChooseAnotherPattern}>Choose another pattern</button>
        </>
      }
    >
      <div className="panels">
        {names.length > 0 && (
          <section className="panel panel-alert">
            <h2>Where it got stuck</h2>
            <p>We couldn’t work out every number in {names.length === 1 ? 'this part' : 'these parts'}.</p>
            <ul className="part-list">
              {names.map(name => <li key={name}>{name}</li>)}
            </ul>
          </section>
        )}
        <section className="panel">
          <h2>What you can do</h2>
          <ul className="advice">
            {canChangeSize && <li><strong>Try a different size.</strong> Some patterns work in one size and not another.</li>}
            <li><strong>Try another pattern.</strong> Patterns written out row by row work best.</li>
          </ul>
        </section>
      </div>
    </Layout>
  );
}
