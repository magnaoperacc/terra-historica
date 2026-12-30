// The slices of map data the MCP server needs, written into the hosted build as
// dist/mcp-data/. The full files cost far too much CPU to read on every request.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeDataset, toRegions } from '../src/geo.js';
import { DATA_FILES } from '../src/datasets.js';
import { focusBounds } from '../src/focus.js';
import { buildMatcher } from '../src/parsers.js';
import { indicatorSeries, validateWBSnapshot } from '../src/worldBank.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = async (name) => JSON.parse(await readFile(resolve(root, 'public', DATA_FILES[name]), 'utf8'));
const tenth = (n) => Math.round(n * 10) / 10;

/** Names and codes for matching, plus each subdivision's extent for framing. */
async function regionIndex(detail) {
  const regions = toRegions(decodeDataset(await load(detail)), detail);
  const match = buildMatcher(regions);
  return regions.map(({ feature, admin, aliases, alias_codes, ...rest }) => {
    // The friendliest code that means exactly this region; some ISO codes are shared.
    const region = {
      ...rest,
      // Empty fields would be a quarter of the file.
      ...(admin && admin !== rest.key && admin !== rest.iso ? { admin } : {}),
      ...(aliases.length ? { aliases } : {}), ...(alias_codes.length ? { alias_codes } : {}),
      uniqueCode: [rest.iso, rest.key].find((code) => code && match(code) === rest.key) || rest.key
    };
    if (detail === 'countries') return region;
    const box = focusBounds(feature);
    return { ...region, countryName: feature.properties.admin || '', bounds: box && [box.west, box.south, box.east, box.north].map(tenth) };
  });
}

/** file name → contents */
export async function mcpData() {
  const files = {};
  for (const detail of ['countries', 'provinces']) files[`${detail}.json`] = await regionIndex(detail);
  const snapshot = validateWBSnapshot(await load('world-bank-wdi'));
  files['measures.json'] = Object.values(snapshot.indicators).map(({ code, title, unit, definition, years, latestYear, source, retrievedAt }) =>
    ({ code, title, unit, definition, firstYear: years[0], latestYear, source, retrievedAt }));
  for (const indicator of Object.values(snapshot.indicators)) files[`${indicator.code}.json`] = indicatorSeries(indicator);
  return files;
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
