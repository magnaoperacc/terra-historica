import { useCallback, useEffect, useState } from 'react';
import { FEATURE_FLAGS } from '../../featureFlagDefinitions.js';
import { applyFeatureFlags } from '../../features.js';
import { SearchSelect } from '../common/SearchSelect.jsx';
import { CopyableBlock, CopyButton } from '../common/CopyButton.jsx';
import './adminPortal.css';

export default function AdminPortal() {
  const [session, setSession] = useState('checking');
  const [password, setPassword] = useState('');
  const [flags, setFlags] = useState({});
  const [staged, setStaged] = useState({ items: [], pushes: [] });
  const [section, setSection] = useState('flags');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState('config');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('{}');
  const [file, setFile] = useState(null);
  const api = useCallback(async (path, data) => {
    const response = await fetch(`/api/admin/${path}`, data === undefined ? { cache: 'no-store' } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (response.status === 401) setSession('login');
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Admin requires the Terra Historica server. Start the app with npm run dev or npm start.');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Request failed.');
    return result;
  }, []);
  const refresh = useCallback(async () => {
    const current = await api('flags'); setFlags(current); applyFeatureFlags(current);
    setStaged(await api('stage')); setSession('ready');
  }, [api]);
  useEffect(() => {
    let active = true;
    const check = () => refresh().catch(error => { if (active) { setMessage(error.message); setSession('login'); } });
    check();
    const timer = setInterval(check, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [refresh]);
  async function run(action) {
    setBusy(true); setMessage('');
    try { await action(); } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  if (session === 'checking') return <section className="admin-portal" role="status">Checking admin session…</section>;
  if (session !== 'ready') return <section className="admin-portal">
    <h1>Admin</h1><p>Sign in to manage feature flags and production releases.</p>
    <form className="admin-login" onSubmit={event => { event.preventDefault(); run(async () => { await api('login', { password }); setPassword(''); await refresh(); }); }}>
      <label>Admin password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
      <button className="btn primary" disabled={busy}>Sign in</button>
    </form><p role="status">{message}</p>
  </section>;
  return <section className="admin-portal">
    <header className="admin-portal-header"><div><h1>Admin</h1><p>Feature flags and releases.</p></div>
      <button className="btn" disabled={busy} onClick={() => run(async () => { await api('logout', {}); setSession('login'); })}>Sign out</button></header>
    <nav className="admin-portal-tabs" aria-label="Admin sections">
      {[['flags', 'Feature flags'], ['releases', 'Application configuration releases']].map(([id, label]) => <button className={`btn ${section === id ? 'primary' : ''}`} aria-pressed={section === id} key={id} onClick={() => setSection(id)}>{label}</button>)}
    </nav><p role="status" aria-live="polite">{message}</p>
    {section === 'flags' && <div className="admin-flag-list"><h2>Feature flags</h2><p>Changes apply immediately here and within a minute in other open tabs.</p>
      {Object.entries(FEATURE_FLAGS).map(([name, definition]) => <label className="admin-flag" key={name}>
        <span><strong>{definition.label}</strong><small>{definition.description}</small></span>
        <input type="checkbox" aria-label={definition.label} checked={flags[name] === true} disabled={busy} onChange={event => {
          const enabled = event.target.checked;
          run(async () => { const next = await api('flags', { [name]: enabled }); setFlags(next); applyFeatureFlags(next); setMessage(`${definition.label} ${enabled ? 'enabled' : 'disabled'}.`); });
        }} />
      </label>)}
    </div>}
    {section === 'releases' && <div className="admin-releases"><h2>Stage a change</h2><p>Drafts remain isolated until pushed to production.</p>
      <form onSubmit={event => { event.preventDefault(); run(async () => {
        const data = { kind, key };
        if (kind === 'config') data.value = JSON.parse(value);
        else {
          if (!file || file.size > 10 * 1024 * 1024) throw new Error('Choose a file up to 10 MiB.');
          data.content = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error('Unable to read file.')); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(file); });
        }
        await api('stage', data); await refresh(); setMessage('Draft saved to staging.');
      }); }}>
        <SearchSelect label="Change type" value={kind} onChange={setKind} options={[{ value: 'config', label: 'Configuration' }, { value: 'file', label: 'File upload' }]} />
        <label>Production key / file name<input value={key} onChange={event => setKey(event.target.value)} pattern="[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}" maxLength={100} required /></label>
        {kind === 'config' ? <label>Configuration (JSON)<span className="copyable-block"><textarea rows={5} value={value} onChange={event => setValue(event.target.value)} /><CopyButton text={value} /></span></label> : <label>File (up to 10 MiB)<input type="file" onChange={event => setFile(event.target.files[0])} required /></label>}
        <button className="btn primary" disabled={busy}>Save to staging</button>
      </form><h2>Pending changes</h2><button className="btn" disabled={busy} onClick={() => run(refresh)}>Refresh</button>
      {!staged.items.length && <p>No pending changes.</p>}
      {staged.items.map(item => <article key={item.id}><h3>{item.key}</h3><p>{item.kind} · {new Date(item.stagedAt).toLocaleString()}</p>
        {item.kind === 'config' && <CopyableBlock text={JSON.stringify(item.value, null, 2)} />}
        <button className="btn primary" disabled={busy} onClick={() => run(async () => { await api('push', { ids: [item.id] }); await refresh(); setMessage(`${item.key} pushed to production.`); })}>Push to Production</button>
      </article>)}<h2>Production releases</h2>
      {!staged.pushes.length && <p>No releases yet.</p>}
      {[...staged.pushes].reverse().map(push => <p key={push.id}>{new Date(push.pushedAt).toLocaleString()} — {push.items.map(item => item.key).join(', ')}</p>)}
    </div>}
  </section>;
}
