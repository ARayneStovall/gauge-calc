import { useEffect, useRef, useState } from 'react'
import './App.css'

// Set VITE_API_URL in the deployed environment to point at the hosted
// backend; falls back to the local dev server when unset.
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

// Reading the sizes usually takes a few seconds. A longer wait can be a big PDF,
// a slow connection or the free server waking up, which can take a minute.
const STILL_READING_AFTER_MS = 4000;
const SIZES_TIMEOUT_MS = 90000;
const STILL_WORKING_AFTER_MS = 25000;
const RETRY_AFTER_MS = 2000;

// What's known about the chosen pattern's sizes. "unknown" is a pattern with no
// size list that can be read, or a server that didn't answer: the knitter can
// type a size instead.
type Sizes =
  | { status: 'none' | 'reading' | 'unreadable' | 'unknown' }
  | { status: 'listed'; names: string[] };

// What the dropdown says before a size is picked.
const SIZE_PROMPTS = {
  none: 'Choose a pattern first',
  reading: 'Finding the sizes…',
  listed: 'Choose your size',
  unreadable: 'Choose another pattern',
  unknown: '',
};

// True once `active` has lasted `ms`.
function useLongerThan(active: boolean, ms: number) {
  const [isLonger, setIsLonger] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setIsLonger(true), ms);
    return () => {
      clearTimeout(timer);
      setIsLonger(false);
    };
  }, [active, ms]);
  return isLonger;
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

async function requestRescale(formData: FormData): Promise<Blob> {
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
    const isForKnitter = [413, 422, 503].includes(response.status);
    throw new Error(isForKnitter ? text : `Server error: ${response.status} ${text}`);
  }
  return response.blob().catch(() => { throw new LostConnectionError(); });
}

function App() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  // Tracked as strings (not numbers) starting empty rather than "0" — a
  // controlled number input defaulting to 0 shows a lingering leading zero
  // while typing (e.g. "022") that only clears via the spinner arrows.
  const [knitterGaugeSts, setKnitterGaugeSts] = useState('');
  const [knitterGaugeRow, setKnitterGaugeRow] = useState('');
  const [preferredSize, setPreferredSize] = useState('');

  // Named when it's made, since the size and gauge can be changed afterwards.
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sizes, setSizes] = useState<Sizes>({ status: 'none' });
  const sizesRequest = useRef<AbortController | null>(null);

  const isStillReading = useLongerThan(sizes.status === 'reading', STILL_READING_AFTER_MS);
  const isSlow = useLongerThan(loading, STILL_WORKING_AFTER_MS);

  // Starts waking the server while the knitter finds their pattern.
  useEffect(() => {
    fetch(API_URL).catch(() => {});
  }, []);

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setPdfFile(file);
    setPreferredSize('');
    setError(null);
    setDownload(null);
    sizesRequest.current?.abort();
    if (file) readSizes(file);
    else setSizes({ status: 'none' });
  }

  async function readSizes(file: File) {
    const request = new AbortController();
    sizesRequest.current = request;
    const timer = setTimeout(() => request.abort(), SIZES_TIMEOUT_MS);
    setSizes({ status: 'reading' });
    let found: Sizes = { status: 'unknown' };
    let problem: string | null = null;
    try {
      const formData = new FormData();
      formData.append('pdf', file);
      const response = await fetch(`${API_URL}/api/sizes`, { method: 'POST', body: formData, signal: request.signal });
      if (response.ok) {
        const { sizes: names } = await response.json();
        if (names) found = { status: 'listed', names };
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
    if (sizesRequest.current !== request) return;
    setSizes(found);
    setError(problem);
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
      // So a failed try can't leave the last size's pattern there to download.
      setDownload(null);
      setLoading(true);
      console.log('Submitting PDF', { name: pdfFile.name, size: pdfFile.size, knitterGaugeSts, knitterGaugeRow });
      var formData = new FormData();
      formData.append("pdf", pdfFile);
      formData.append("knitterGaugeSts", String(knitterGaugeSts));
      formData.append("knitterGaugeRow", String(knitterGaugeRow));
      formData.append("preferredSize", String(preferredSize));

      // Render drops requests in progress when a new version goes live, and the
      // new version can answer straight away, so a lost connection gets one more try.
      const pdfBlob = await requestRescale(formData).catch(async err => {
        if (!(err instanceof LostConnectionError)) throw err;
        console.log('Lost the connection, trying once more');
        setIsRetrying(true);
        await new Promise(resolve => setTimeout(resolve, RETRY_AFTER_MS));
        return requestRescale(formData);
      });
      var url = URL.createObjectURL(pdfBlob);
      const name = downloadName(pdfFile, preferredSize, knitterGaugeSts, knitterGaugeRow);
      setDownload({ url, name });

      // auto-download
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      console.log('Downloaded rescaled PDF');
    } catch (err: any) {
      console.error('Recalculate failed', err);
      setError(err?.message ?? String(err));
    } finally {
      setLoading(false);
      setIsRetrying(false);
    }
  }


  const hasGauge = Number(knitterGaugeSts) > 0 && Number(knitterGaugeRow) > 0;
  const isSizeReady = sizes.status === 'unknown' || (sizes.status === 'listed' && preferredSize !== '');

  let sizeHint = '';
  if (sizes.status === 'reading' && isStillReading) sizeHint = 'Still reading your pattern. This can take up to a minute, so add your gauge while you wait.';
  if (sizes.status === 'unknown') sizeHint = "We couldn't find a list of sizes. If your pattern has more than one, type yours. If not, leave this blank.";

  let progress = '';
  if (loading) progress = isSlow ? 'Still working. Long patterns take a little longer.' : 'Reading your pattern and working out the new numbers.';
  if (isRetrying) progress = 'We lost the connection, so we\'re trying again. This can take another minute.';

  return (
    <div className="page">
      <div className="card">
        <h1>gaugeCalc</h1>
        <p className="subtitle">Upload a pattern PDF and your gauge to get the stitch and row counts recalculated for you.</p>

        <div className="field">
          <label htmlFor="pdf-input">Pattern PDF</label>
          <input id="pdf-input" type="file" accept="application/pdf" disabled={loading} onChange={handleFileChange} />
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="sts-input">Stitches <span className="unit">per 4 in / 10 cm</span></label>
            <input id="sts-input" type="number" placeholder="e.g. 22" value={knitterGaugeSts} disabled={loading} onChange={handleStsChange} />
          </div>
          <div className="field">
            <label htmlFor="row-input">Rows <span className="unit">per 4 in / 10 cm</span></label>
            <input id="row-input" type="number" placeholder="e.g. 30" value={knitterGaugeRow} disabled={loading} onChange={handleRowChange} />
          </div>
        </div>

        <div className="field">
          <label htmlFor="size-input">Size you're making</label>
          {sizes.status === 'unknown' ? (
            <input id="size-input" type="text" placeholder="e.g. M, 3 or 6-12 mo" value={preferredSize} disabled={loading} aria-describedby="size-hint" onChange={handlePreferredSizeChange} />
          ) : (
            <select id="size-input" value={preferredSize} disabled={loading || sizes.status !== 'listed'} aria-describedby="size-hint" onChange={handlePreferredSizeChange}>
              <option value="" disabled>
                {SIZE_PROMPTS[sizes.status]}
              </option>
              {sizes.status === 'listed' && sizes.names.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          )}
          <p id="size-hint" className="hint" role="status">{sizeHint}</p>
        </div>

        <button className="primary-button" onClick={handleSubmit} disabled={loading || pdfFile === null || !hasGauge || !isSizeReady}>
          {loading ? 'Recalculating…' : 'Recalculate'}
        </button>
        <p className="hint" role="status">{progress}</p>

        {error && <div className="error-banner">{error}</div>}

        {download && (
          <a className="download-link" href={download.url} download={download.name}>Download rescaled pattern</a>
        )}
      </div>
    </div>
  );

}

export default App
