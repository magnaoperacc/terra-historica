import { useEffect } from 'react';
import { getState, set, subscribe } from './store.js';
import { exportedMap } from './exportedMap.js';
import { applyFavicon } from './favicon.js';

// ---------------------------------------------------------------------------
// Theme application, for the whole bundle rather than the workspace alone.
//
// This used to live inside App.jsx, which only mounts on /app: the switch in
// the public site header wrote `themePreference` to the store, nothing was
// listening on those pages, and the theme only appeared after a reload — when
// the inline bootstrap in index.html read the saved value. Root mounts on every
// route, so the sync belongs here.
// ---------------------------------------------------------------------------

const DARK = '(prefers-color-scheme: dark)';

// Beside an AI assistant's chat, "system" means the assistant's theme, which can
// differ from the device's (worker/mapView.js in Terra Cognita).
const hostTheme = () => exportedMap?.host?.theme;

/** The theme actually in force, given the preference and the OS setting. */
function resolveTheme(preference) {
  if (preference === 'light' || preference === 'dark') return preference;
  if (hostTheme()) return hostTheme();
  return typeof matchMedia !== 'undefined' && matchMedia(DARK).matches ? 'dark' : 'light';
}

/**
 * Keep `data-theme`, the resolved theme in the store, and the favicon in step
 * with the preference — following the OS while no explicit choice is stored.
 *
 * The attribute is *removed* rather than set to the resolved value when the
 * preference is "system", because every `prefers-color-scheme` rule in the
 * token layer is guarded on `:root:not([data-theme])`.
 */
export function useThemeSync() {
  useEffect(() => {
    const root = document.documentElement;
    const media = matchMedia(DARK);
    let applied = null;

    const sync = () => {
      const preference = getState().themePreference;
      if (preference === 'system' && !hostTheme()) root.removeAttribute('data-theme');
      else root.dataset.theme = resolveTheme(preference);
      const resolved = resolveTheme(preference);
      if (getState().theme !== resolved) set({ theme: resolved });
      if (resolved !== applied) {
        applied = resolved;
        applyFavicon(resolved);
      }
    };

    sync();
    media.addEventListener('change', sync);
    window.addEventListener('tc-host-theme', sync);
    // The store is the source of truth for the preference, so listen to it
    // rather than threading a callback through every page that shows a switch.
    const unsubscribe = subscribe(sync);
    return () => {
      media.removeEventListener('change', sync);
      window.removeEventListener('tc-host-theme', sync);
      unsubscribe();
    };
  }, []);
}

/**
 * Tell the stylesheet which kind of page is mounted.
 *
 * The workspace pins itself to the viewport and must not scroll; the public
 * pages are documents and must. A single `body { overflow: hidden }` served the
 * first and silently clipped the second — the Support page is long enough that
 * most of it was unreachable.
 *
 * The bootstrap in index.html stamps the same attribute from the URL before the
 * first paint; this keeps it right across client-side navigation.
 */
export function usePageKind(kind) {
  useEffect(() => {
    document.documentElement.dataset.page = kind;
  }, [kind]);
}
