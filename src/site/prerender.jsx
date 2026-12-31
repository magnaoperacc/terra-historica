// Turns a public page into HTML at build time, for scripts/seo.mjs. The browser
// draws the page again over it, so nothing here has to be interactive.
import { renderToStaticMarkup } from 'react-dom/server';
import { PAGES } from './pages.js';

export function render(path) {
  const Page = PAGES[path];
  return renderToStaticMarkup(<Page path={path} />);
}
