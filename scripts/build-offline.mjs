// Post-build step for the self-contained offline HTML.
// vite-plugin-singlefile already inlined JS/CSS; this script embeds the registered
// geography assets (gzip+base64) and a decoder that exposes them as
// promises on window.__TH_DATA__, which src/geo.js checks before fetching.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_FILES } from '../src/datasets.js';
import { dataLoaderScript } from '../src/htmlExport.js';
import { finishShell } from './viewer-shell.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const DATASETS = Object.fromEntries(Object.entries(DATA_FILES).map(([key, path]) => [key, `public/${path}`]));

const payloads = {};
for (const [name, path] of Object.entries(DATASETS)) {
  const raw = readFileSync(resolve(root, path));
  payloads[name] = gzipSync(raw, { level: 9 }).toString('base64');
  console.log(`  ${name}: ${(raw.length / 1048576).toFixed(2)} MB -> ${(payloads[name].length / 1048576).toFixed(2)} MB b64`);
}

const htmlPath = resolve(root, 'dist-offline/index.html');
const shell = finishShell(readFileSync(htmlPath, 'utf8'));
// Carried so the offline copy can export interactive maps: a page opened from
// disk cannot read its own source back.
payloads['viewer-shell'] = gzipSync(JSON.stringify(shell), { level: 9 }).toString('base64');
console.log(`  viewer-shell: ${(shell.length / 1048576).toFixed(2)} MB -> ${(payloads['viewer-shell'].length / 1048576).toFixed(2)} MB b64`);

const html = shell.replace('<head>', () => '<head>' + dataLoaderScript(payloads));

const outPath = resolve(root, 'dist-offline/Terra Historica (offline).html');
writeFileSync(outPath, html);
console.log(`WROTE ${outPath} (${(html.length / 1048576).toFixed(2)} MB)`);
