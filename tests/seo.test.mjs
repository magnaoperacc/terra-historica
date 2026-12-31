// What search engines and shared links read: scripts/seo.mjs and src/site/seo.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { appPage, publicPage, renderPages, robotsTxt, sitemapXml } from '../scripts/seo.mjs';
import { ORIGIN, PAGE_META } from '../src/site/seo.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const pages = await renderPages(root);
const seen = new Set();
const once = (html, pattern, what) => { const found = [...html.matchAll(pattern)]; assert.equal(found.length, 1, what); return found[0][1]; };

for (const [path, { title, description }] of Object.entries(PAGE_META)) {
  assert(title.length <= 60, `${path} title fits a search result: ${title.length}`);
  assert(description.length >= 70 && description.length <= 155, `${path} description fits a search result: ${description.length}`);
  assert(!seen.has(title) && !seen.has(description), `${path} has a title and description of its own`);
  seen.add(title).add(description);

  const html = publicPage(index, path, pages[path]);
  assert.equal(once(html, /<title>([^<]*)<\/title>/g, `${path} has one title`), title);
  assert.equal(once(html, /<link rel="canonical" href="([^"]*)"/g, `${path} has one canonical address`), ORIGIN + path);
  assert.equal(once(html, /<meta property="og:url" content="([^"]*)"/g, `${path} has one shared address`), ORIGIN + path);
  once(html, /<meta name="description" content="([^"]*)"/g, `${path} has one description`);
  once(html, /<h1[^>]*>([\s\S]*?)<\/h1>/g, `${path} has one main heading, in the HTML itself`);
  assert(!html.includes('noindex'), `${path} may be listed`);
  assert(!html.includes('Loading Terra'), `${path} shows its text, not a loading message`);
  assert(sitemapXml().includes(`<loc>${ORIGIN}${path}</loc>`), `${path} is in the sitemap`);
}

const data = JSON.parse(once(publicPage(index, '/', pages['/']), /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, 'the home page describes the app once'));
assert.deepEqual(data['@graph'].map((item) => item['@type']), ['WebSite', 'WebApplication']);

assert.match(appPage(index), /<meta name="robots" content="noindex" \/>/, 'the empty workspace is not listed');
assert(!sitemapXml().includes(`${ORIGIN}/app<`), 'the workspace is not in the sitemap');
assert.throws(() => publicPage(index.replace(/<title>.*<\/title>/, ''), '/', ''), /no match/, 'a page that lost its title stops the build');
assert.match(robotsTxt(), new RegExp(`Sitemap: ${ORIGIN}/sitemap.xml`));
console.log('PASS every public page can be found and read by search engines');
