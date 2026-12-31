import { useEffect, useRef, useState } from 'react';
import { formatAtlasYear } from '../atlas/model.js';
import { AtlasControls } from '../ui/atlas/AtlasPanels.jsx';
import { downloadBlob } from '../ui/common/download.jsx';
import { DOCX_MIME, reportDocument } from './docx.js';
import { clearDraft, getDraft, hasDraft, setDraft, takeCapture, useDraft } from './draft.js';
import { MarkUp, MarkedPicture } from './MarkUp.jsx';
import { markedPicture, markedPlaces, prepareReference } from './picture.js';
import { MAX_PROBLEM, ReportError, fileType, needsEvidence, normalizeReport, reportFileName } from './report.js';
import './contribute.css';

/** The draft as a checked report and its two files. */
async function assemble() {
  const draft = getDraft(), { capture } = draft;
  const report = normalizeReport({
    polity: { id: capture?.polity?.id, name: draft.name }, year: capture?.year, from: draft.from, to: draft.to,
    problem: draft.problem, source: draft.source, contributor: { name: draft.contributorName, email: draft.email },
    marks: capture ? markedPlaces(capture, draft.strokes) : []
  });
  needsEvidence(report, !!draft.reference);
  return { report, picture: await markedPicture(capture, draft.strokes), reference: draft.reference };
}

async function send({ report, picture, reference }, owner) {
  const form = new FormData();
  form.set('report', JSON.stringify(report));
  form.set('picture', picture, 'map.jpg');
  if (reference) form.set('reference', reference, reference.name);
  let response;
  try { response = await fetch(owner ? '/admin/api/reports' : '/api/reports', { method: 'POST', body: form }); }
  catch { throw new ReportError(owner ? 'The report was not sent. Your sign-in may have expired: download the document, then reload this page.' : 'The report was not sent. Check your connection and try again.'); }
  if (!response.headers.get('content-type')?.includes('json')) throw new ReportError('This copy of Terra Historica cannot receive reports. Download the document instead.');
  if (!response.ok) throw new ReportError((await response.json()).error || 'The report was not sent. Try again.');
}

async function saveDocument({ report, picture, reference }) {
  const file = async (blob, name) => { const bytes = new Uint8Array(await blob.arrayBuffer()); return { name, bytes, type: fileType(bytes) }; };
  const bytes = reportDocument(report, { picture: await file(picture, 'map.jpg'), reference: reference && await file(reference, reference.name) });
  downloadBlob(`${reportFileName(report)}.docx`, new Blob([bytes], { type: DOCX_MIME }));
}

/** The form. `subject` is the polity selected on the map, and `capture()` takes the picture. */
export function ContributePanel({ subject, year, capture, owner }) {
  const draft = useDraft();
  const [tab, setTab] = useState('report');
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { text, kind }
  const [sent, setSent] = useState(false);
  const status = useRef(null);
  const edit = key => event => setDraft({ [key]: event.target.value });
  const editYears = key => event => setDraft({ [key]: event.target.value, yearsEdited: true });

  useEffect(() => {
    const warn = event => { if (hasDraft()) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => { if (message) status.current?.scrollIntoView({ block: 'nearest' }); }, [message]);

  const run = async (name, action) => {
    setBusy(name); setMessage(null);
    try { await action(); }
    catch (error) { if (!(error instanceof ReportError)) console.error(error); setMessage({ kind: 'error', text: error.message }); }
    finally { setBusy(''); }
  };
  const take = () => run('capture', async () => { const { borders, ...shot } = await capture(); takeCapture(shot, borders); setMarking(true); });
  const choose = file => file && run('file', async () => setDraft({ reference: await prepareReference(file) }));

  if (sent) return <div className="panel-section" role="status">
    <h3>Report sent</h3><p>Thank you. It will be checked against the atlas’s sources.</p>
    <button className="btn primary" onClick={() => setSent(false)}>Report another border</button>
  </div>;

  return <>
    <nav className="create-steps" aria-label="Contribute">{[['report', 'Report'], ['colors', 'Map colors']].map(([id, label]) =>
      <button type="button" className={`btn ${tab === id ? 'active' : ''}`} key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</nav>
    {tab === 'colors' ? <AtlasControls /> : <form className="contribute-form" noValidate onSubmit={event => {
      event.preventDefault();
      run('send', async () => { await send(await assemble(), owner); clearDraft(); setSent(true); });
    }}>
      <div className="panel-section">
        <h3>1. Show the border</h3>
        <p className="small">{subject ? <>Selected: <strong>{subject.name}</strong>, {formatAtlasYear(year)}</> : 'Go to the year, then click the state or territory whose border is wrong.'}</p>
        {draft.capture && <button type="button" className="contribute-preview" onClick={() => setMarking(true)} aria-label="Edit the marks on the picture"><MarkedPicture /></button>}
        <div className="contribute-actions">
          <button type="button" className={`btn ${draft.capture ? '' : 'primary'}`} disabled={!!busy} onClick={take}>{busy === 'capture' ? 'Capturing…' : draft.capture ? 'Capture again' : 'Capture map'}</button>
          {draft.capture && <button type="button" className="btn" onClick={() => setMarking(true)}>{draft.strokes.length ? 'Edit marks' : 'Circle the border'}</button>}
        </div>
      </div>
      <div className="panel-section">
        <h3>2. Say what is wrong</h3>
        <label className="control-label">State or territory<input value={draft.name} maxLength={200} onChange={edit('name')} /></label>
        <div className="contribute-years">
          <label className="control-label">Wrong from<input inputMode="numeric" maxLength={4} value={draft.from} onChange={editYears('from')} /></label>
          <label className="control-label">Until<input inputMode="numeric" maxLength={4} value={draft.to} onChange={editYears('to')} /></label>
        </div>
        <label className="control-label">What is wrong, and what should it be?<textarea rows={5} maxLength={MAX_PROBLEM} value={draft.problem} onChange={edit('problem')} /></label>
      </div>
      <div className="panel-section">
        <h3>3. Add a better map</h3>
        <label className="control-label">Reference map<input type="file" accept="image/*,.pdf,.geojson,.json" disabled={!!busy} onChange={event => { choose(event.target.files[0]); event.target.value = ''; }} /></label>
        {draft.reference ? <p className="contribute-file small"><span>{draft.reference.name}</span><button type="button" className="btn subtle" onClick={() => setDraft({ reference: null })}>Remove</button></p>
          : <p className="dim small">A picture, PDF or GeoJSON file, up to 8 MB. GeoJSON gives the most exact border.</p>}
        <label className="control-label">Where it comes from<textarea rows={2} maxLength={1000} placeholder="Book and page, or a web address" value={draft.source} onChange={edit('source')} /></label>
      </div>
      <div className="panel-section">
        <h3>4. About you <span className="dim small">(optional)</span></h3>
        <label className="control-label">Name<input autoComplete="name" maxLength={100} value={draft.contributorName} onChange={edit('contributorName')} /></label>
        <label className="control-label">Email<input type="email" autoComplete="email" maxLength={200} value={draft.email} onChange={edit('email')} /></label>
        <p className="dim small">Only the atlas’s editor sees what you send. The document leaves out your email.</p>
      </div>
      <div className="panel-section contribute-finish">
        {message && <p ref={status} role="alert" className="atlas-notice">{message.text}</p>}
        <button className="btn primary wide" disabled={!!busy}>{busy === 'send' ? 'Sending…' : 'Send report'}</button>
        <button type="button" className="btn wide" disabled={!!busy} onClick={() => run('document', async () => saveDocument(await assemble()))}>{busy === 'document' ? 'Preparing…' : 'Download document'}</button>
      </div>
    </form>}
    {marking && draft.capture && <MarkUp onClose={() => setMarking(false)} onRetake={() => { setMarking(false); take(); }} />}
  </>;
}
