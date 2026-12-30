import { useState } from 'react';
import { useStore, getProjects, getProjectId, saveProject, createProject, openProject, deleteProject } from '../../store.js';
import { SearchSelect } from '../common/SearchSelect.jsx';

export function ProjectsPanel() {
  useStore();
  const projects = getProjects();
  const current = projects.find((project) => project.id === getProjectId());
  const [name, setName] = useState(current?.name || 'Untitled project');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const run = (action) => {
    try { if (action() === false) throw new Error('Could not save the current project. Export it before switching.'); setError(''); }
    catch (failure) { setError(failure.message); }
  };
  return <section className="panel-section">
    <h3>Saved projects</h3>
    <SearchSelect label="Saved project" hideLabel value={current?.id || ''} onChange={(id) => run(() => {
      const ok = openProject(id);
      if (ok) setName(projects.find((project) => project.id === id)?.name || 'Untitled project');
      return ok;
    })} options={[...(current ? [] : [{ value: '', label: 'Untitled project' }]), ...projects.map((project) => ({ value: project.id, label: project.name }))]} />
    <input aria-label="Project name" value={name} onChange={(event) => setName(event.target.value)} />
    <div className="inline-actions">
      <button className="btn" onClick={() => run(() => saveProject(name))}>Save / rename</button>
      <button className="btn" onClick={() => run(() => { const ok = createProject(`${name} copy`, true); if (ok) setName(`${name} copy`); return ok; })}>Duplicate</button>
      <button className="btn" onClick={() => run(() => { const ok = createProject(); if (ok) setName('Untitled project'); return ok; })}>New project</button>
      <button className="btn" onClick={() => setDeleting(true)}>Delete</button>
    </div>
    {deleting && <div role="alert"><p>Delete this saved project?</p><button className="btn" onClick={() => run(() => { deleteProject(getProjectId()); setDeleting(false); setName(getProjects().find((project) => project.id === getProjectId())?.name || 'Untitled project'); })}>Delete project</button><button className="btn" onClick={() => setDeleting(false)}>Keep project</button></div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
