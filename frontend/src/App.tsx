import { useEffect, useRef, useState } from 'react'
import './App.css'
import { NothingChangedScreen, ReadyScreen, type Leaving, type Recalculation } from './Results'
import { ThemeSwitch } from './ThemeSwitch'
import type { PatternResults } from './resultsText'

// Set VITE_API_URL in the deployed environment to point at the hosted
// backend; falls back to the local dev server when unset.
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

// Reading the sizes usually takes a few seconds. A longer wait can be a big PDF,
// a slow connection or the free server waking up, which can take a minute.
const STILL_READING_AFTER_MS = 4000;
const SIZES_TIMEOUT_MS = 90000;
const STILL_WORKING_AFTER_MS = 25000;
const RETRY_AFTER_MS = 2000;

// The steps shown while recalculating. The server doesn't report its progress,
// so each step starts at about the time it usually does (a 20-second run).
const STAGES = ['Reading your pattern', 'Working out the new numbers', 'Putting them on your PDF'];
const STAGE_TIMES_MS = [7000, 16000];

// What's known about the chosen pattern's sizes. "unknown" is a pattern with no
// size list that can be read, or (`unreached`) a server that couldn't be asked:
// either way the knitter can type a size instead.
type Sizes =
  | { status: 'none' | 'reading' | 'unreadable' }
  | { status: 'unknown'; unreached: boolean }
  | { status: 'listed'; names: string[] };

// What the dropdown says before a size is picked.
const SIZE_PROMPTS = {
  none: 'Choose a pattern first',
  reading: 'Finding the sizes…',
  listed: 'Choose your size',
  unreadable: 'Choose another pattern',
  unknown: '',
};

// True once `active` has lasted `ms`. Changing `restartKey` starts the count
// again even while `active` stays true (a retry keeps `loading` on).
function useLongerThan(active: boolean, ms: number, restartKey: unknown = null) {
  // The key is stored with the result, so a new key reads as false on the
  // same render instead of showing the old result for one frame.
  const [done, setDone] = useState<{ key: unknown; ms: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setDone({ key: restartKey, ms }), ms);
    return () => {
      clearTimeout(timer);
      setDone(null);
    };
  }, [active, ms, restartKey]);
  return done !== null && done.key === restartKey && done.ms === ms;
}

// Names the new PDF after the pattern, size and gauge, so a knitter who tries
// more than one can tell them apart: "Harvest-S-22x31.pdf".
function downloadName(file: File, size: string, sts: string, rows: string) {
  const pattern = file.name.replace(/\.pdf$/i, '');
  // Sizes like "6-12 mo" or "S/M" have characters that don't suit a file name.
  const sizePart = size.replace(/[^\p{L}\p{N}.]+/gu, '-').replace(/^-|-$/g, '');
  return [pattern, sizePart, `${sts}x${rows}`].filter(Boolean).join('-') + '.pdf';
}

class LostConnectionError extends Error {
  constructor() {
    super('We lost the connection. Please try again.');
  }
}

// Asks for a pattern's sizes. A dropped connection, or the host answering for
// a server that stopped partway through, is a LostConnectionError; being
// cancelled (another pattern chosen, or the time running out) is not.
async function requestSizes(file: File, signal: AbortSignal) {
  const formData = new FormData();
  formData.append('pdf', file);
  const response = await fetch(`${API_URL}/api/sizes`, { method: 'POST', body: formData, signal })
    .catch(err => { throw signal.aborted ? err : new LostConnectionError(); });
  if ([502, 504].includes(response.status)) throw new LostConnectionError();
  return response;
}

// What's on screen: the form, or what came of the last recalculation.
type View =
  | { kind: 'form' }
  | { kind: 'ready'; recalculation: Recalculation; results: PatternResults; download: { url: string; name: string } }
  | { kind: 'nothing'; recalculation: Recalculation; results: PatternResults };

// The history entry a results screen adds, so the browser's Back button
// returns to the form instead of leaving the site. Each has its own id, so an
// entry left over from before a reload can't bring back other results.
type ResultsEntry = { gaugeCalcResults: string };

function resultsId(state: unknown) {
  return (state as ResultsEntry | null)?.gaugeCalcResults ?? null;
}

// "HARVEST-tincanknits.pdf" is shown as "HARVEST tincanknits".
function patternName(file: File) {
  return file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
}

// The new PDF and a summary of what changed in it, sent as one multipart reply.
async function requestRescale(formData: FormData): Promise<{ pdf: Blob; results: PatternResults }> {
  const response = await fetch(`${API_URL}/api/rescale`, {
    method: 'POST',
    body: formData,
  }).catch(() => { throw new LostConnectionError(); });

  console.log('Response status', response.status, response.headers.get('content-type'));
  // Sent by the host, not our server, when the server stops partway through.
  if ([502, 504].includes(response.status)) throw new LostConnectionError();
  if (!response.ok) {
    const text = await response.text().catch(() => 'no body');
    // The backend writes these for the knitter; anything else is a fault.
    if (![413, 422, 503].includes(response.status)) throw new Error(`Server error: ${response.status} ${text}`);
    // JSON when the server can say more, plain text from the upload limit.
    if (!response.headers.get('content-type')?.includes('json')) throw new Error(text);
    let problem: { message?: unknown } = {};
    try { problem = JSON.parse(text) ?? {}; } catch { /* shown as a general message below */ }
    throw new Error(typeof problem.message === 'string' && problem.message ? problem.message : `Something went wrong (${response.status}). Please try again.`);
  }
  const reply = await response.formData().catch(() => { throw new LostConnectionError(); });
  return { pdf: reply.get('pdf') as Blob, results: JSON.parse(reply.get('results') as string) };
}

function App() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  // Tracked as strings (not numbers) starting empty rather than "0" — a
  // controlled number input defaulting to 0 shows a lingering leading zero
  // while typing (e.g. "022") that only clears via the spinner arrows.
  const [knitterGaugeSts, setKnitterGaugeSts] = useState('');
  const [knitterGaugeRow, setKnitterGaugeRow] = useState('');
  const [preferredSize, setPreferredSize] = useState('');

  const [view, setView] = useState<View>({ kind: 'form' });
  // The last results screen, so the browser's Forward button can bring it back.
  const lastResults = useRef<{ id: string; view: View } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const sizeInput = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const [loading, setLoading] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sizes, setSizes] = useState<Sizes>({ status: 'none' });
  const sizesRequest = useRef<AbortController | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const isStillReading = useLongerThan(sizes.status === 'reading', STILL_READING_AFTER_MS);
  const isSlow = useLongerThan(loading, STILL_WORKING_AFTER_MS, isRetrying);
  const isPastFirstStage = useLongerThan(loading, STAGE_TIMES_MS[0], isRetrying);
  const isPastSecondStage = useLongerThan(loading, STAGE_TIMES_MS[1], isRetrying);
  const stage = isPastSecondStage ? 2 : isPastFirstStage ? 1 : 0;

  // Back from a results screen shows the form as the knitter left it, and
  // Forward shows the results again. The listener is added once and reads the
  // current view through a ref, so a second popstate before the next render
  // still sees the view the first one set.
  const viewKind = useRef(view.kind);
  viewKind.current = view.kind;
  useEffect(() => {
    let scrollFrame = 0;
    const onHistory = () => {
      window.cancelAnimationFrame(scrollFrame);
      const last = lastResults.current;
      const isResults = last !== null && resultsId(window.history.state) === last.id;
      if (isResults) {
        viewKind.current = last.view.kind;
        setView(last.view);
      } else if (viewKind.current !== 'form') {
        viewKind.current = 'form';
        setView({ kind: 'form' });
        // The browser restores the history entry's scroll after popstate.
        scrollFrame = window.requestAnimationFrame(() => window.scrollTo(0, 0));
      }
    };
    window.addEventListener('popstate', onHistory);
    return () => {
      window.cancelAnimationFrame(scrollFrame);
      window.removeEventListener('popstate', onHistory);
    };
  }, []);

  // A file let go outside the drop area would otherwise be opened by the
  // browser in this tab, losing the form. Those drops are ignored. Dragged
  // text isn't a file, so it can still go into a box.
  useEffect(() => {
    const ignoreDrop = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    const clearDragHighlight = () => setIsDraggingOver(false);
    window.addEventListener('dragend', clearDragHighlight);
    window.addEventListener('drop', clearDragHighlight);
    window.addEventListener('dragover', ignoreDrop);
    window.addEventListener('drop', ignoreDrop);
    return () => {
      window.removeEventListener('dragend', clearDragHighlight);
      window.removeEventListener('drop', clearDragHighlight);
      window.removeEventListener('dragover', ignoreDrop);
      window.removeEventListener('drop', ignoreDrop);
    };
  }, []);

  // Starts waking the server while the knitter finds their pattern.
  useEffect(() => {
    fetch(API_URL).catch(() => {});
  }, []);

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    choosePattern(event.target.files?.[0] ?? null);
  }

  // A file dropped on the drop area. The input's `accept` doesn't apply to a
  // drop, so anything that isn't a PDF is turned away here.
  function handleDrop(event: React.DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDraggingOver(false);
    if (loading) return;
    const dropped = [...event.dataTransfer.files];
    if (dropped.length === 0) return;
    // Of several files, the first PDF.
    const file = dropped.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!file) {
      const name = dropped.length === 1 ? `"${dropped[0].name}" isn't a PDF` : "None of those files is a PDF";
      setError(`${name}. Choose your pattern's PDF.`);
      return;
    }
    // Put in the input too, so it holds the same one file a chosen one would.
    if (fileInput.current) {
      const one = new DataTransfer();
      one.items.add(file);
      fileInput.current.files = one.files;
    }
    choosePattern(file);
  }

  // Moving over the icon or text inside the drop area isn't leaving it.
  function handleDragLeave(event: React.DragEvent<HTMLLabelElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDraggingOver(false);
  }

  function handleDragOver(event: React.DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    if (loading) {
      event.dataTransfer.dropEffect = 'none';
      return;
    }
    setIsDraggingOver(true);
  }

  function choosePattern(file: File | null) {
    setPdfFile(file);
    setPreferredSize('');
    setError(null);
    // Forward mustn't show the last pattern's results with this one chosen.
    forgetResults();
    sizesRequest.current?.abort();
    if (file) readSizes(file);
    else setSizes({ status: 'none' });
  }

  async function readSizes(file: File) {
    const request = new AbortController();
    sizesRequest.current = request;
    const timer = setTimeout(() => request.abort(), SIZES_TIMEOUT_MS);
    setSizes({ status: 'reading' });
    // Stays "unreached" unless the server answers: a lost connection, a
    // server error or the time running out.
    let found: Sizes = { status: 'unknown', unreached: true };
    let problem: string | null = null;
    try {
      // Render drops requests in progress when a new version goes live, so a
      // lost connection gets one more try, within the same time limit.
      const response = await requestSizes(file, request.signal).catch(async err => {
        if (!(err instanceof LostConnectionError)) throw err;
        console.log('Lost the connection reading sizes, trying once more');
        await new Promise(resolve => setTimeout(resolve, RETRY_AFTER_MS));
        return requestSizes(file, request.signal);
      });
      if (response.ok) {
        const { sizes: names } = await response.json();
        found = names ? { status: 'listed', names } : { status: 'unknown', unreached: false };
      } else if ([413, 422].includes(response.status)) {
        problem = await response.text();
        found = { status: 'unreadable' };
      }
    } catch (err) {
      // Choosing another pattern cancels this one, which isn't a failure.
      if (sizesRequest.current === request) console.error('Reading sizes failed', err);
    } finally {
      clearTimeout(timer);
    }
    // Another pattern has been chosen since.
    if (sizesRequest.current !== request) return null;
    setSizes(found);
    // A size typed while the list couldn't be read stays only if it's listed,
    // in the list's spelling: "m" or " M" becomes "M".
    if (found.status === 'listed') {
      const names = found.names;
      const plain = (size: string) => size.toLowerCase().replace(/\s+/g, '');
      setPreferredSize(typed => names.find(name => plain(name) === plain(typed)) ?? '');
    }
    setError(problem);
    return found;
  }

  // The button goes while the sizes are read, so the size box takes the
  // focus once they're in, unless another pattern has been chosen meanwhile.
  // An unreadable PDF leaves the size box disabled, and choosing another
  // pattern is what's next.
  async function readSizesAgain(file: File) {
    const found = await readSizes(file);
    if (!found) return;
    const next = found.status === 'unreadable' ? fileInput : sizeInput;
    setTimeout(() => next.current?.focus());
  }

  function handleStsChange(event: React.ChangeEvent<HTMLInputElement>) {
    setKnitterGaugeSts(event.target.value);
  }

  function handleRowChange(event: React.ChangeEvent<HTMLInputElement>) {
    setKnitterGaugeRow(event.target.value);
  }

  function handlePreferredSizeChange(event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    setPreferredSize(event.target.value);
  }



  async function handleSubmit() {
    if (pdfFile === null) {
        return;
    }
    try {
      setError(null);
      setLoading(true);
      console.log('Submitting PDF', { name: pdfFile.name, size: pdfFile.size, knitterGaugeSts, knitterGaugeRow });
      var formData = new FormData();
      formData.append("pdf", pdfFile);
      formData.append("knitterGaugeSts", String(knitterGaugeSts));
      formData.append("knitterGaugeRow", String(knitterGaugeRow));
      formData.append("preferredSize", String(preferredSize));
      formData.append("withResults", "1");

      // Render drops requests in progress when a new version goes live, and the
      // new version can answer straight away, so a lost connection gets one more try.
      const { pdf, results } = await requestRescale(formData).catch(async err => {
        if (!(err instanceof LostConnectionError)) throw err;
        console.log('Lost the connection, trying once more');
        setIsRetrying(true);
        await new Promise(resolve => setTimeout(resolve, RETRY_AFTER_MS));
        return requestRescale(formData);
      });
      // Named when it's made, since the size and gauge can be changed afterwards.
      const download = {
        url: URL.createObjectURL(pdf),
        name: downloadName(pdfFile, preferredSize, knitterGaugeSts, knitterGaugeRow),
      };
      // No automatic download: the knitter sees what changed first. A PDF
      // with nothing changed isn't offered at all.
      const recalculation = currentRecalculation(pdfFile);
      if (results.changes.length === 0 && results.notes.length === 0) {
        URL.revokeObjectURL(download.url);
        showResults({ kind: 'nothing', recalculation, results });
      } else showResults({ kind: 'ready', recalculation, results, download });
    } catch (err: any) {
      console.error('Recalculate failed', err);
      setError(err?.message ?? String(err));
    } finally {
      setLoading(false);
      setIsRetrying(false);
    }
  }


  function currentRecalculation(file: File): Recalculation {
    return { pattern: patternName(file), size: preferredSize, sts: knitterGaugeSts, rows: knitterGaugeRow };
  }

  function showResults(next: View) {
    forgetResults();
    const id = crypto.randomUUID();
    lastResults.current = { id, view: next };
    // Already on a results entry (one left from before a reload, or reached
    // with Forward while this was loading): reuse it, so Back still reaches the form.
    const entry: ResultsEntry = { gaugeCalcResults: id };
    if (resultsId(window.history.state)) window.history.replaceState(entry, '');
    else window.history.pushState(entry, '');
    setView(next);
  }

  // Lets go of the last PDF, once it can't be shown again.
  function forgetResults() {
    const last = lastResults.current?.view;
    if (last?.kind === 'ready') URL.revokeObjectURL(last.download.url);
    lastResults.current = null;
  }

  // Back to the form, through the browser's history so a later Back doesn't
  // land on the results entry and do nothing.
  function showForm() {
    if (resultsId(window.history.state)) window.history.back();
    setView({ kind: 'form' });
    window.scrollTo(0, 0);
  }

  // Everything kept, for another size or gauge.
  function changeSizeOrGauge() {
    showForm();
    setTimeout(() => sizeInput.current?.focus());
  }

  function tryAnotherSize() {
    showForm();
    setPreferredSize('');
    setTimeout(() => sizeInput.current?.focus());
  }

  function chooseAnotherPattern() {
    showForm();
    forgetResults();
    if (fileInput.current) fileInput.current.value = '';
    sizesRequest.current?.abort();
    sizesRequest.current = null;
    setPdfFile(null);
    setPreferredSize('');
    setSizes({ status: 'none' });
    setError(null);
    setTimeout(() => fileInput.current?.focus());
  }

  // Scrolls to a part of the How it works section below the form (#how or
  // #privacy) without changing the address. A followed link would add a
  // history entry even though the view hasn't changed. Focus moves to the part's
  // heading, so a screen reader names where it went and the keyboard carries
  // on from there, as following the link would.
  function jumpTo(event: React.MouseEvent<HTMLAnchorElement>, targetId: string, headingId: string) {
    // Cmd-, Ctrl- or Shift-click still opens it in a new tab or window.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const target = document.getElementById(targetId);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView();
    document.getElementById(headingId)?.focus({ preventScroll: true });
  }
  const showHowItWorks = (event: React.MouseEvent<HTMLAnchorElement>) => jumpTo(event, 'how', 'how-heading');
  const showPrivacy = (event: React.MouseEvent<HTMLAnchorElement>) => jumpTo(event, 'privacy', 'privacy');

  const leaving: Leaving = { onChange: changeSizeOrGauge, onStartAgain: chooseAnotherPattern };

  // Any size can be tried when the knitter types it; a list needs a second size.
  const canChangeSize = sizes.status === 'unknown' || (sizes.status === 'listed' && sizes.names.length > 1);

  const isSizeReady = sizes.status === 'unknown' || (sizes.status === 'listed' && preferredSize !== '');

  let sizeHint = '';
  if (sizes.status === 'reading' && isStillReading) sizeHint = 'Still reading your pattern. This can take up to a minute, so add your gauge while you wait.';
  if (sizes.status === 'unknown') sizeHint = sizes.unreached
    ? "We couldn't get your pattern's sizes just now. Try again, or type your size. If your pattern has only one, leave this blank."
    : "We couldn't find a list of sizes. If your pattern has more than one, type yours. If not, leave this blank.";

  const hasSts = Number(knitterGaugeSts) > 0;
  const hasRows = Number(knitterGaugeRow) > 0;

  // Why the button can't be pressed yet, in the form's order.
  let missing = '';
  if (pdfFile === null) missing = 'Choose your pattern to continue.';
  else if (sizes.status === 'unreadable') missing = 'Choose another pattern to continue.';
  else if (!hasSts && !hasRows) missing = 'Add your gauge to continue.';
  else if (!hasSts) missing = 'Add your stitches to continue.';
  else if (!hasRows) missing = 'Add your rows to continue.';
  else if (sizes.status === 'reading') missing = 'Finding your pattern’s sizes…';
  else if (!isSizeReady) missing = 'Choose your size to continue.';

  let slowNote = '';
  if (loading && isSlow) slowNote = 'Still working. Long patterns take a little longer.';
  if (isRetrying) slowNote = 'We lost the connection, so we\'re trying again. This can take another minute.';

  let fileStatus = 'PDF with text you can select, up to 20MB';
  if (sizes.status === 'reading') fileStatus = 'Finding the sizes…';
  if (sizes.status === 'listed') fileStatus = sizes.names.length === 1 ? '1 size found' : `${sizes.names.length} sizes found`;
  if (sizes.status === 'unknown') fileStatus = 'Ready';
  if (sizes.status === 'unreadable') fileStatus = 'We can’t read this one';

  return (
    <>
    <header className={view.kind === 'form' ? 'site-header' : 'site-header wide'}>
      <span className="brand">gauge<span>Calc</span></span>
      <nav className="site-nav" aria-label="gaugeCalc">
        {view.kind === 'form' ? (
          <a href="#how" onClick={showHowItWorks}>How it works</a>
        ) : (
          <>
            <button type="button" className="text-button" onClick={leaving.onChange}>Change size or gauge</button>
            <button type="button" className="text-button" onClick={leaving.onStartAgain}>Start another pattern</button>
          </>
        )}
      </nav>
      <ThemeSwitch />
    </header>
    {view.kind === 'ready' && (
      <ReadyScreen recalculation={view.recalculation} results={view.results} download={view.download} />
    )}
    {view.kind === 'nothing' && (
      <NothingChangedScreen recalculation={view.recalculation} results={view.results} canChangeSize={canChangeSize} onTryAnotherSize={tryAnotherSize} leaving={leaving} />
    )}
    {/* Hidden rather than removed, so the chosen PDF stays chosen. */}
    <div className="page" hidden={view.kind !== 'form'}>
      <div className="intro">
        {/* The name is in the heading for screen readers and search engines;
            the header shows it on screen. */}
        <h1><span className="visually-hidden">gaugeCalc: </span>Your knitting pattern, recalculated for your gauge.</h1>
        {/* What comes back, before anything is uploaded. */}
        <figure className="example">
          <div className="example-page" aria-hidden="true">
            <p className="example-line">Cast on <s>88</s> <span className="example-new">80</span> stitches.</p>
            <p className="example-gauge">Gauge 22 sts <span>→</span> 20 sts per 4 in</p>
          </div>
          <figcaption>
            You get the same PDF back, with the new numbers in red over the old ones: here, 88 stitches become 80 at a looser gauge.
          </figcaption>
        </figure>
      </div>

      <div className="card">
        <div className="step">
          <h2 className="step-title"><span className="step-number" aria-hidden="true">1</span>Your pattern</h2>
          <label
            htmlFor="pdf-input"
            className={`dropzone${isDraggingOver ? ' dragging' : ''}${pdfFile ? ' chosen' : ''}${loading ? ' disabled' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <input id="pdf-input" className="visually-hidden" ref={fileInput} type="file" accept="application/pdf" disabled={loading} onChange={handleFileChange} />
            <svg className="dropzone-icon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {pdfFile
                ? <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14l2 2 4-4" /></>
                : <><path d="M12 16V4" /><path d="M7 9l5-5 5 5" /><path d="M5 20h14" /></>}
            </svg>
            {pdfFile ? (
              <span className="dropzone-text">
                <strong className="file-chosen">{pdfFile.name}</strong>
                <span className="dropzone-sub">{fileStatus} · <span className="dropzone-link">Choose another</span></span>
              </span>
            ) : (
              <span className="dropzone-text">
                <strong><span className="dropzone-link">Choose a PDF</span> or drop it here</strong>
                <span className="dropzone-sub">{fileStatus}</span>
              </span>
            )}
          </label>
          <p className="hint">
            Your PDF isn’t saved. Its text is sent to Google’s Gemini to read. <a href="#privacy" onClick={showPrivacy}>More about privacy</a>
          </p>
        </div>

        <div className="step">
          <h2 className="step-title"><span className="step-number" aria-hidden="true">2</span>Your gauge <span className="unit">over 4 in / 10 cm</span></h2>
          <div className="field-row">
            <div className="field">
              <label htmlFor="sts-input">Stitches</label>
              <input id="sts-input" type="number" min="0" step="any" placeholder="e.g. 22" value={knitterGaugeSts} disabled={loading} onChange={handleStsChange} />
            </div>
            <div className="field">
              <label htmlFor="row-input">Rows</label>
              <input id="row-input" type="number" min="0" step="any" placeholder="e.g. 30" value={knitterGaugeRow} disabled={loading} onChange={handleRowChange} />
            </div>
          </div>
          <details className="gauge-help">
            <summary>How do I measure my gauge?</summary>
            <p>Knit a swatch at least 6 in (15 cm) square in the yarn and needles you’ll use, then wash and dry it the way you will the finished piece. Lay it flat and count the stitches across 4 in (10 cm), then the rows up 4 in. Count half stitches too: 21.5 is fine.</p>
          </details>
        </div>

        <div className="step">
          <h2 className="step-title"><span className="step-number" aria-hidden="true">3</span><label htmlFor="size-input">Size you’re making</label></h2>
          {sizes.status === 'unknown' ? (
            <input id="size-input" ref={sizeInput} type="text" placeholder="e.g. M, 3 or 6-12 mo" value={preferredSize} disabled={loading} aria-describedby="size-hint" onChange={handlePreferredSizeChange} />
          ) : (
            <select id="size-input" ref={sizeInput} value={preferredSize} disabled={loading || sizes.status !== 'listed'} aria-describedby="size-hint" onChange={handlePreferredSizeChange}>
              <option value="" disabled>
                {SIZE_PROMPTS[sizes.status]}
              </option>
              {sizes.status === 'listed' && sizes.names.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          )}
          <p id="size-hint" className="hint" role="status">{sizeHint}</p>
          {sizes.status === 'unknown' && sizes.unreached && pdfFile && (
            <button type="button" className="text-button" disabled={loading} onClick={() => readSizesAgain(pdfFile)}>
              Try again
            </button>
          )}
        </div>

        <button className="primary-button" onClick={handleSubmit} disabled={loading || missing !== ''} aria-describedby="submit-status">
          {loading ? <><span className="spinner" aria-hidden="true" />Recalculating…</> : 'Recalculate'}
        </button>
        {/* Not a live region: the knitter hears what's missing with the
            button, and only the current stage below, not the whole list. */}
        <div id="submit-status">
          {loading ? (
            <ol className="stages" aria-hidden="true">
              {STAGES.map((name, i) => (
                <li key={name} className={i < stage ? 'done' : i === stage ? 'current' : ''} aria-current={i === stage ? 'step' : undefined}>
                  {name}
                </li>
              ))}
            </ol>
          ) : (
            <p className="hint submit-hint">{missing}</p>
          )}
        </div>
        <p className="visually-hidden" role="status">{loading ? `${STAGES[stage]}…` : ''}</p>
        <p className="hint" role="status">{slowNote}</p>

        {error && <div className="error-banner">{error}</div>}
      </div>
    </div>
    </>
  );

}

export default App
