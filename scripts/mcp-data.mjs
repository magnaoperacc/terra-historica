// The atlas as the Worker needs it (worker/history.js), written into the hosted
// build as dist/mcp-data/atlas.json: who was on the map each year, without the
// outlines. The full files cost far too much CPU to read on every request.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_FILES } from '../src/datasets.js';
import { readOutlines } from '../src/atlas/outlines.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = async (name) => JSON.parse(await readFile(resolve(root, 'public', DATA_FILES[name]), 'utf8'));

/** file name → contents. `expandAtlas` in worker/history.js turns it back into the atlas's own metadata. */
export async function mcpData() {
  const meta = await load('atlas-metadata'), shapeOf = readOutlines((await load('atlas-topology')).outlines);
  return { 'atlas.json': {
    owners: meta.owners,
    entities: Object.fromEntries(Object.entries(meta.entities).map(([id, { base_name, wiki, eras }]) => [id, { base_name, wiki, eras }])),
    // [polity, first year, last year, area in km²], for every outline the app draws.
    slices: meta.slices.filter(({ shape }) => shapeOf(shape)?.type).map(({ eid, syr, eyr, area }) => [eid, syr, eyr, area]),
    years: Object.fromEntries(Object.entries(meta.years).map(([year, { era, events }]) => [year, { era, ...(events?.length ? { events } : {}) }]))
  } };
}

export function mcpDataPlugin() {
  let outDir;
  return {
    name: 'mcp-data',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir, 'mcp-data'); },
    async closeBundle() {
      await mkdir(outDir, { recursive: true });
      for (const [name, value] of Object.entries(await mcpData())) await writeFile(join(outDir, name), JSON.stringify(value));
    }
  };
}
