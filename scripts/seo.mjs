// What search engines read. The app draws its pages with JavaScript, so without
// this every address would be the same page with no words in it. The hosted build
// writes one HTML file per public page, with its own title, description, address
// and text, plus sitemap.xml and robots.txt. The titles are in src/site/seo.js.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { APP_NAME, ORIGIN, PAGE_META } from '../src/site/seo.js';

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ROOT = /<div id="root">[\s\S]*?<\/div>/;

/** Replaces the one match, and stops the build if index.html no longer has it. */
function swap(html, pattern, text) {
  if (!pattern.test(html)) throw new Error(`index.html has no match for ${pattern}`);
  return html.replace(pattern, () => text);
}

const publisher = { '@type': 'Organization', '@id': 'https://magnaopera.cc/#organization', name: 'Magna Opera', url: 'https://magnaopera.cc/' };

function structuredData() {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: APP_NAME, url: `${ORIGIN}/`, publisher },
      {
        '@type': 'WebApplication', name: APP_NAME, url: `${ORIGIN}/`, description: PAGE_META['/'].description,
        image: `${ORIGIN}/og.png`, applicationCategory: 'EducationalApplication', operatingSystem: 'Any',
        browserRequirements: 'Requires JavaScript', isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, publisher
      }
    ]
  }).replace(/</g, '\\u003c');
}

/** A public page: index.html with the page's own head and its text already in place. */
export function publicPage(html, path, body) {
  const { title, description } = PAGE_META[path];
  html = swap(html, /<title>[^<]*<\/title>/, `<title>${escape(title)}</title>`);
  html = swap(html, /<meta name="description"[^>]*>/, `<meta name="description" content="${escape(description)}" />`);
  html = swap(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escape(title)}" />`);
  html = swap(html, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escape(description)}" />`);
  html = swap(html, /<\/head>/, `  <meta property="og:url" content="${ORIGIN}${path}" />
    <link rel="canonical" href="${ORIGIN}${path}" />
${path === '/' ? `    <script type="application/ld+json">${structuredData()}</script>\n` : ''}  </head>`);
  return swap(html, ROOT, `<div id="root">${body}</div>`);
}

/** The workspace, which has nothing to read until someone opens a map in it. Links to it still show a preview. */
export const appPage = (html) => swap(html, /<\/head>/, '  <meta name="robots" content="noindex" />\n  </head>');

export const sitemapXml = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.keys(PAGE_META).map((path) => `  <url><loc>${ORIGIN}${path}</loc></url>`).join('\n')}
</urlset>
`;

export const robotsTxt = () => `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`;

/** Every public page's markup, as `{ '/about': '<div …' }`, from a build of the pages that runs in Node. */
export async function renderPages(root) {
  const outDir = await mkdtemp(join(tmpdir(), 'site-pages-'));
  try {
    await build({
      root, configFile: false, logLevel: 'error', plugins: [react()],
      define: { __OFFLINE_BUILD__: 'false' },
      ssr: { noExternal: true },
      build: { ssr: 'src/site/prerender.jsx', outDir, copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'pages.mjs' } } }
    });
    const { render } = await import(pathToFileURL(join(outDir, 'pages.mjs')).href);
    return Object.fromEntries(Object.keys(PAGE_META).map((path) => [path, render(path)]));
  } finally { await rm(outDir, { recursive: true, force: true }); }
}

export function seoPlugin() {
  let root, logger;
  return {
    name: 'seo',
    apply: 'build',
    enforce: 'post', // After Vite has written its scripts and styles into index.html.
    configResolved(config) { ({ root, logger } = config); },
    async generateBundle(_, bundle) {
      const html = bundle['index.html'].source;
      const pages = await renderPages(root).catch((error) => {
        logger.error(`A public page could not be drawn for search engines: ${error.stack}`); // Vite would show only what fails next.
        throw error;
      });
      const emit = (fileName, source) => this.emitFile({ type: 'asset', fileName, source });
      for (const [path, body] of Object.entries(pages)) {
        const missing = [...body.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].find(([, file]) => !bundle[file]);
        if (missing) throw new Error(`${path} uses ${missing[1]}, which is not in the build`);
        const page = publicPage(html, path, body);
        if (path === '/') bundle['index.html'].source = page;
        else emit(`${path.slice(1)}.html`, page);
      }
      emit('app.html', appPage(html));
      emit('contribute.html', appPage(html)); // Without a file of its own it would answer 404.
      // Served, with a 404 status, for any address that is not a file. The app opens there as it always has.
      emit('404.html', appPage(html));
      emit('sitemap.xml', sitemapXml());
      emit('robots.txt', robotsTxt());
    }
  };
}
