import App from './App.jsx';
import Home from './site/Home.jsx';
import About from './site/About.jsx';
import Support from './site/Support.jsx';
import { usePath } from './router.js';
import { usePageKind, useThemeSync } from './theme.js';

const PAGES = { '/': Home, '/about': About, '/support': Support };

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
  return Page ? <Page path={path} /> : <App />;
}
