import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import App from './App.jsx';
import { getFeatureFlags } from './features.js';
import { leaveView, switchDestination } from './store.js';
import Home from './site/Home.jsx';
import About from './site/About.jsx';
import Support from './site/Support.jsx';
import { usePath } from './router.js';
import { usePageKind, useThemeSync } from './theme.js';

const AdminPage = lazy(() => import('./admin/AdminPage.jsx'));

const PAGES = { '/': Home, '/about': About, '/support': Support };

/**
 * The atlas with the report form. Whether it is open is settled on arrival, so that
 * switching it off does not take the form away from someone who is writing.
 */
function Contribute({ owner }) {
  const [open] = useState(() => owner || getFeatureFlags().contribute);
  const [ready, setReady] = useState(!open);
  useLayoutEffect(() => { if (open) { leaveView(); switchDestination('history'); setReady(true); } }, [open]);
  return ready ? <App contribute={open ? (owner ? 'owner' : 'public') : null} /> : null;
}

/**
 * Public pages and the workspace share one bundle. Anything that is not a known
 * public path — including every path in the offline single-file build — renders
 * the workspace, so a deployment without SPA rewrites degrades to the app
 * rather than to a blank page.
 */
export default function Root() {
  const path = usePath();
  const Page = PAGES[path];
  // Theme and page kind are applied here, not inside App: the public pages
  // carry the same switch and need the same treatment.
  useThemeSync();
  usePageKind(Page ? 'site' : 'app');
  if (Page) return <Page path={path} />;
  if (path === '/admin') return <Suspense fallback={null}><AdminPage /></Suspense>;
  if (path === '/contribute' || path === '/admin/contribute') return <Contribute key={path} owner={path !== '/contribute'} />;
  return <App />;
}
