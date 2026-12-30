import { useRef, useState } from 'react';
import { getProjectId, getProjects, useStore } from '../../store.js';
import { useDismiss, DISMISS_LEVEL } from '../dismiss.js';
import { ProjectsPanel } from '../panels/ProjectsPanel.jsx';

/** The one place projects are named, switched and deleted, on either destination. */
export function ProjectsMenu() {
  useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(ref, () => setOpen(false), { enabled: open, level: DISMISS_LEVEL.popover });
  const name = getProjects().find((project) => project.id === getProjectId())?.name || 'Untitled project';

  return (
    <div className="projects-menu" ref={ref}>
      <button className="btn" aria-expanded={open} aria-controls="projects-menu" aria-label={`Projects: ${name}`}
        title={name} onClick={() => setOpen((v) => !v)}>
        <span className="projects-menu-name">{name}</span> <span aria-hidden="true">▾</span>
      </button>
      {open && <div id="projects-menu" className="projects-menu-list"><ProjectsPanel /></div>}
    </div>
  );
}
