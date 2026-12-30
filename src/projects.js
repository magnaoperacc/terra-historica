import { storage } from './exportedMap.js';

const INDEX = 'terra-historica-projects';
const ACTIVE = 'terra-historica-active';
export const projectKey = (id) => `terra-historica-project:${id}`;
export const newProjectId = () => globalThis.crypto?.randomUUID?.() || `project-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function readProjects() {
  try {
    const rows = JSON.parse(storage().getItem(INDEX) || '[]');
    return Array.isArray(rows) ? rows.filter((row) => row && typeof row.id === 'string' && typeof row.name === 'string') : [];
  } catch { return []; }
}
export function activeProjectId() {
  try { return storage().getItem(ACTIVE) || null; } catch { return null; }
}
export function readProject(id) { return JSON.parse(storage().getItem(projectKey(id)) || 'null'); }
export function writeProject(id, name, document) {
  storage().setItem(projectKey(id), JSON.stringify(document));
  const rows = readProjects().filter((row) => row.id !== id);
  rows.push({ id, name: name.trim() || 'Untitled project', updatedAt: new Date().toISOString() });
  storage().setItem(INDEX, JSON.stringify(rows));
  storage().setItem(ACTIVE, id);
}
export function removeProject(id) {
  storage().setItem(INDEX, JSON.stringify(readProjects().filter((row) => row.id !== id)));
  storage().removeItem(projectKey(id));
}
export function selectProject(id) { storage().setItem(ACTIVE, id); }
