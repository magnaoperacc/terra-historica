// Copy buttons: the clipboard helper, the reusable control, and every place a
// reader is meant to copy a link, command, or example.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyText } from '../src/copyText.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

{
  const written = [];
  const clipboard = { writeText: async (value) => { written.push(value); } };
  const exact = '  keep\nthis\ttext  ';
  assert.equal(await copyText(exact, { clipboard }), true);
  assert.deepEqual(written, [exact], 'clipboard gets the exact string, including spaces');
  console.log('PASS copyText writes the exact string through navigator.clipboard');
}

{
  const written = [];
  const clipboard = { writeText: async () => { throw new Error('denied'); } };
  const document = fakeDocument((value) => { written.push(value); return true; });
  assert.equal(await copyText('fallback-value', { clipboard, document }), true);
  assert.deepEqual(written, ['fallback-value'], 'a refused clipboard falls back to the document');
  console.log('PASS copyText falls back when the clipboard API rejects');
}

{
  const written = [];
  const document = fakeDocument((value) => { written.push(value); return true; });
  assert.equal(await copyText('no-api', { clipboard: null, document }), true);
  assert.deepEqual(written, ['no-api']);
  console.log('PASS copyText falls back when the clipboard API is missing');
}

{
  const document = fakeDocument(() => false);
  assert.equal(await copyText('nope', { clipboard: null, document }), false);
  console.log('PASS copyText reports failure when nothing can copy');
}

{
  const button = read('src/ui/common/CopyButton.jsx');
  assert.match(button, /export function CopyButton/);
  assert.match(button, /export function CopyableBlock/);
  assert.match(button, /aria-label="Copy"/);
  assert.match(button, /aria-live/);
  assert.match(button, /Copied/);
  assert.match(button, /1500/);
  assert.match(button, /copyText/);
  console.log('PASS CopyButton and CopyableBlock expose the required labels and timing');
}

{
  const css = read('src/styles.css') + read('src/site/site.css');
  assert.match(css, /\.copy-btn/);
  assert.match(css, /\.copyable-block/);
  assert.match(css, /min-width:\s*44px/);
  assert.match(css, /min-height:\s*44px/);
  console.log('PASS copy controls have block styling and a 44px touch target');
}

{
  const support = read('src/site/Support.jsx');
  assert.match(support, /CopyableBlock/);
  const blocks = [...support.matchAll(/<CopyableBlock\b[\s\S]*?(?:\/>|<\/CopyableBlock>)/g)].map((match) => match[0]);
  assert.ok(blocks.length >= 7, `Support should wrap every copyable example, found ${blocks.length}`);
  for (const sample of [
    'code,GDP',
    '"USA": { "fields"',
    'name,lat,lng,size,color',
    'GDP (current US$),2020,2021,2022',
    'https://terracognita.magnaopera.cc/mcp',
    'https://terrahistorica.magnaopera.cc/mcp',
    'npm run build:offline'
  ]) {
    assert.ok(blocks.some((block) => block.includes(sample)), `Support copy block missing: ${sample}`);
  }
  assert.equal((support.match(/<pre>/g) || []).length, 0, 'Support pre blocks go through CopyableBlock');
  console.log('PASS Support examples, MCP addresses, and the offline command are copyable');
}

{
  const admin = read('src/ui/panels/AdminPortal.jsx');
  assert.match(admin, /CopyableBlock/);
  assert.match(admin, /JSON\.stringify\(item\.value, null, 2\)/);
  console.log('PASS AdminPortal staged JSON is copyable');
}

{
  const app = read('src/App.jsx');
  assert.match(app, /copyText/);
  assert.match(app, /CopyableBlock|CopyButton/);
  assert.doesNotMatch(app, /navigator\.clipboard\.writeText/);
  const share = read('src/ui/panels/SharePanel.jsx');
  assert.match(share, /Copy shareable link/);
  assert.match(share, /Copy view-only link/);
  console.log('PASS share-link copying uses the shared helper and keeps its labels');
}

{
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.test, /tests\/copy\.test\.mjs/);
  console.log('PASS copy tests run with npm test');
}

function fakeDocument(onCopy) {
  const created = [];
  const document = {
    body: {
      appendChild(node) { created.push(node); node.parent = this; },
      removeChild(node) { created.splice(created.indexOf(node), 1); }
    },
    createElement(tag) {
      const node = {
        tag, value: '', style: {}, attrs: {},
        setAttribute(name, value) { this.attrs[name] = value; },
        select() {},
        setSelectionRange() {},
        remove() { document.body.removeChild(node); }
      };
      return node;
    },
    execCommand(command) {
      if (command !== 'copy') return false;
      const field = created.find((node) => node.tag === 'textarea');
      return onCopy(field?.value ?? '');
    }
  };
  return document;
}
