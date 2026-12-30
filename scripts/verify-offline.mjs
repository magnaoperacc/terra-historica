import { readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { DATA_FILES } from '../src/datasets.js';
import { SHELL_MARKER } from '../src/htmlExport.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = resolve(root, 'dist-offline/Terra Historica (offline).html');
const html = readFileSync(file, 'utf8');

const failures = [];
const assert = (condition, message) => { if (!condition) failures.push(message); };

assert(/^<!doctype html>/i.test(html.trimStart()), 'missing HTML doctype');
assert(!/<script\b[^>]*\bsrc\s*=/i.test(html), 'contains an external script tag');
assert(!/<link\b[^>]*\bhref\s*=\s*["'](?!data:)/i.test(html), 'contains a non-inline link asset');
assert(!/(?:src|href)=["']https?:\/\//i.test(html), 'contains an HTTP asset reference');
assert(!/(?:src|href)=["']\/assets\//i.test(html), 'contains a separate bundled asset reference');
assert(html.includes('window.__TH_DATA__'), 'missing embedded Natural Earth loader');
assert(html.includes('countries') && html.includes('provinces') && html.includes('rivers') && html.includes('lakes'), 'missing an embedded geography dataset');
assert(html.indexOf('window.__TH_DATA__') < html.indexOf('type="module"'), 'data loader must run before the application module');
assert(html.includes('data:font/woff2;base64,'), 'bundled fonts were not inlined');
assert(html.includes('preserveDrawingBuffer'), 'globe PNG buffer preservation is missing');

// Decode every embedded payload and compare with its registered source file.
// A mention of an asset name in application code is not embedding evidence.
const payloadMatch = html.match(/var P = (\{[^\n]+\});/);
assert(!!payloadMatch, 'missing embedded payload map');
if (payloadMatch) {
  const payloads = JSON.parse(payloadMatch[1]);
  for (const [key, path] of Object.entries(DATA_FILES)) {
    try {
      const decoded = gunzipSync(Buffer.from(payloads[key], 'base64'));
      assert(decoded.equals(readFileSync(resolve(root, 'public', path))), `embedded ${key} differs from source`);
    } catch { assert(false, `missing or invalid embedded ${key}`); }
  }
  try {
    const shell = JSON.parse(gunzipSync(Buffer.from(payloads['viewer-shell'], 'base64')));
    assert(shell.includes(SHELL_MARKER) && shell.includes('type="module"'), 'embedded map viewer is not a viewer shell');
    assert(!/var P = \{"/.test(shell), 'embedded map viewer carries geography of its own');
  } catch { assert(false, 'missing or invalid embedded map viewer'); }
}

if (failures.length) {
  console.error(failures.map((f) => `FAIL: ${f}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(`PASS: ${file}`);
  console.log(`SIZE: ${(statSync(file).size / 1048576).toFixed(2)} MB`);
  console.log('ASSETS: scripts, styles, fonts, and all registered geography assets are inline');
}
