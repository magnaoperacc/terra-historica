import { useCallback, useEffect, useState } from 'react';
import { formatAtlasYear } from '../atlas/model.js';
import { FILE_TYPES, REPORT_STATUSES, isImage } from '../contribute/report.js';
import { FEATURE_FLAGS } from '../featureFlagDefinitions.js';
import { applyFeatureFlags } from '../features.js';
import { navigate } from '../router.js';
import { ThemeSwitch } from '../ui/common/ThemeSwitch.jsx';
import '../ui/panels/adminPortal.css';
import './adminPage.css';

// The hosted site's admin page. Cloudflare Access asks for the sign-in before this
// loads, and worker/reports.js checks it again on every request made here.

const STATUS = { new: 'New', fixed: 'Fixed', dismissed: 'Dismissed' };

async function api(path, method = 'GET', body) {
  let response;
  try { response = await fetch(`/admin/api/${path}`, { method, cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) }); }
  // An expired sign-in answers with a redirect to another site, which a page may not follow.
  catch { throw new Error('No answer. Your sign-in may have expired: reload this page.'); }
  if (!response.headers.get('content-type')?.includes('json')) throw new Error('This page works on the hosted site only.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'That did not work.');
  return result;
}

function Report({ entry, busy, onStatus, onDelete }) {
  const { id, report, files } = entry, base = `/admin/api/reports/${id}`;
  return <article className="admin-report">
    <div className="admin-report-pictures">
      <a href={`${base}/picture`} download><img src={`${base}/picture`} alt={`Captured map of ${report.polity.name}`} loading="lazy" /></a>
      {files.reference && isImage(files.reference.type) && <a href={`${base}/reference`} download><img src={`${base}/reference`} alt="Reference map" loading="lazy" /></a>}
    </div>
    <div>
      <h3>{report.polity.name}, {formatAtlasYear(report.year)}</h3>
      <p className="dim small">{new Date(entry.created).toLocaleString()} · {entry.own ? 'From you' : report.contributor.name || 'No name given'}
        {report.contributor.email && <> · <a href={`mailto:${report.contributor.email}`}>{report.contributor.email}</a></>}</p>
      <p className="small">Wrong from {formatAtlasYear(report.from)} until {formatAtlasYear(report.to)}</p>
      <p className="admin-report-text">{report.problem}</p>
      {report.source && <p className="admin-report-text small"><strong>Source:</strong> {report.source}</p>}
      <ul className="admin-report-files">
        <li><a href={`${base}/document`} download>Report document (Word)</a></li>
        <li><a href={`${base}/picture`} download>Captured map</a></li>
        {files.reference && <li><a href={`${base}/reference`} download>Reference map</a> <span className="dim small">{FILE_TYPES[files.reference.type].label}, {files.reference.name}</span></li>}
      </ul>
      <div className="admin-report-actions">
        <div className="btn-group" role="group" aria-label="Status">{REPORT_STATUSES.map(status => <button key={status} className={`btn ${entry.status === status ? 'active' : ''}`} aria-pressed={entry.status === status} disabled={busy} onClick={() => onStatus(status)}>{STATUS[status]}</button>)}</div>
        <button className="btn" disabled={busy} onClick={() => { if (window.confirm(`Delete this report about ${report.polity.name} and its files? This cannot be undone.`)) onDelete(); }}>Delete</button>
      </div>
    </div>
  </article>;
}

export default function AdminPage() {
  const [section, setSection] = useState('reports');
  const [filter, setFilter] = useState('new');
  const [reports, setReports] = useState(null);
  const [flags, setFlags] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const run = useCallback(async action => {
    setBusy(true); setMessage('');
    try { await action(); } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }, []);
  const load = useCallback(() => run(async () => {
    const [list, switches] = await Promise.all([api('reports'), api('flags')]);
    setReports(list); setFlags(switches);
  }), [run]);
  useEffect(() => { load(); }, [load]);

  const shown = reports?.filter(entry => filter === 'all' || entry.status === filter) || [];
  return <div className="app"><section className="admin-portal">
    <header className="admin-portal-header">
      <div><h1>Terra Historica admin</h1><p>Border reports and feature flags.</p></div>
      <div className="admin-report-actions"><ThemeSwitch />
        <button className="btn" onClick={() => navigate('/app')}>Open the atlas</button>
        <button className="btn primary" onClick={() => navigate('/admin/contribute')}>Report a border</button></div>
    </header>
    <nav className="admin-portal-tabs" aria-label="Admin sections">
      {[['reports', 'Reports'], ['flags', 'Feature flags']].map(([id, label]) => <button className={`btn ${section === id ? 'primary' : ''}`} aria-pressed={section === id} key={id} onClick={() => setSection(id)}>{label}</button>)}
    </nav>
    <p role="status" aria-live="polite">{message}</p>
    {section === 'reports' && <>
      <div className="admin-report-actions">
        <div className="btn-group" role="group" aria-label="Show">{[...REPORT_STATUSES, 'all'].map(id => <button key={id} className={`btn ${filter === id ? 'active' : ''}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {STATUS[id] || 'All'} {reports && (id === 'all' ? reports.length : reports.filter(entry => entry.status === id).length)}</button>)}</div>
        <button className="btn" disabled={busy} onClick={load}>Refresh</button>
      </div>
      {reports && !shown.length && <p>{reports.length ? 'No reports with this status.' : 'No reports yet.'}</p>}
      {shown.map(entry => <Report key={entry.id} entry={entry} busy={busy}
        onStatus={status => run(async () => { const next = await api(`reports/${entry.id}`, 'POST', { status }); setReports(list => list.map(item => (item.id === next.id ? next : item))); })}
        onDelete={() => run(async () => { await api(`reports/${entry.id}`, 'DELETE'); setReports(list => list.filter(item => item.id !== entry.id)); })} />)}
    </>}
    {section === 'flags' && flags && <div className="admin-flag-list">
      <p>Changes reach open tabs within about a minute. Turning Contribute off refuses new reports at once.</p>
      {Object.entries(FEATURE_FLAGS).map(([name, flag]) => <label className="admin-flag" key={name}>
        <span><strong>{flag.label}</strong><small>{flag.description}</small></span>
        <input type="checkbox" checked={flags[name]} disabled={busy} onChange={event => { const enabled = event.target.checked; run(async () => { const next = await api('flags', 'POST', { [name]: enabled }); setFlags(next); applyFeatureFlags(next); }); }} />
      </label>)}
    </div>}
  </section></div>;
}
