import { useSyncExternalStore } from 'react';
import { isStandalone } from './exportedMap.js';

// ---------------------------------------------------------------------------
// A small path router, small enough not to warrant a dependency.
//
// Paths rather than hashes: the hash already carries share links (#m=...),
// and a router competing for it would break every existing link. The offline
// single-file build has no server to route against, so it always renders the
// workspace.
// ---------------------------------------------------------------------------

export const ROUTES = {
  '/': 'home',
  '/app': 'workspace',
  '/about': 'about',
  '/support': 'support',
  '/contribute': 'contribute',
  '/admin': 'admin',
  '/admin/contribute': 'contribute'
};

/**
 * Deployments that cannot rewrite unknown paths to index.html land on the
 * workspace rather than a blank page; `?p=/about` is the escape hatch for them.
 */
function readPath() {
  if (typeof location === 'undefined') return '/app';
  if (isStandalone) return '/app';
  const override = new URLSearchParams(location.search).get('p');
  const path = (override || location.pathname).replace(/\/+$/, '') || '/';
  return ROUTES[path] ? path : '/app';
}

const listeners = new Set();
let current = readPath();

function emit() {
  const next = readPath();
  if (next === current) return;
  current = next;
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

export function navigate(path) {
  if (typeof history === 'undefined' || isStandalone) return;
  if (path === current) return;
  // Share payloads live in the hash; carry them only within the workspace.
  const hash = path === '/app' ? location.hash : '';
  history.pushState(null, '', `${path}${location.search.replace(/[?&]p=[^&]*/, '')}${hash}`);
  current = readPath();
  listeners.forEach((fn) => fn());
}

export function usePath() {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => current,
    () => '/app'
  );
}

/** True when the app is running as a single file: the offline build or an exported map. */
export const isOffline = isStandalone;
