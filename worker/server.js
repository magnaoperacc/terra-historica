import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { RAMPS } from '../src/choropleth.js';
import { DATASETS } from '../src/datasets.js';
import { buildMatcher } from '../src/parsers.js';
import { foldName } from '../src/regionNames.js';
import { MapError, buildMap, describe } from './buildMap.js';
import { mapIdFrom, openMap } from './maps.js';

const PROJECTIONS = ['naturalEarth', 'robinson', 'winkel3', 'mercator', 'equirectangular', 'vanDerGrinten'];
const COLORS = Object.keys(RAMPS).filter((id) => !['categories', 'custom'].includes(id));
const MAX_CSV = 1_000_000;
// Old clients may send several calls in one HTTP request, which the rate limit counts once.
const MAX_CALLS = 5;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a color like #1f77b4');
const year = z.number().int();
const detail = z.enum(Object.keys(DATASETS)).describe('countries, or provinces for states, provinces and other first-level subdivisions.');

const mapFields = {
  title: z.string().min(1).max(200).describe('Shown above the map.'),
  description: z.string().max(1000).optional().describe('One or two sentences on what the map shows.'),
  csv: z.string().max(MAX_CSV).optional().describe(
    'Your data. First column: country or subdivision names or codes. Other columns: numbers or categories, for example "country,Coffee (kg)\\nFinland,12\\nBrazil,5.8". '
    + 'To animate over time, name the measure in the first header cell and use years for the rest: "Population,2020,2021\\nUSA,331,332". '
    + 'To plot points, use name,latitude,longitude columns (size and color optional). Leave unknown values blank; never invent them.'),
  measure: z.string().optional().describe('Instead of csv: the code of a World Bank measure from list_indicators.'),
  source: z.string().max(500).optional().describe('Where the csv numbers come from, shown with the map. Always give it. If the numbers are from memory or estimated, say so here.'),
  year: year.optional().describe('Year to show first. For a measure, the only year shown unless from_year or to_year is set. Default: the latest.'),
  from_year: year.optional().describe('For a measure: start of an animated timeline.'),
  to_year: year.optional().describe('For a measure: end of an animated timeline.'),
  detail: detail.optional().describe('Usually worked out from the names. Set it to force countries or provinces.'),
  color_by: z.string().max(200).optional().describe('Column to color by. Default: the first numeric one. For a yearly csv, the name of the measure.'),
  colors: z.enum(COLORS).optional().describe('Color ramp for numbers. blues, viridis and warm run low to high; redBlue, pinkGreen and spectral diverge around a midpoint. Default viridis.'),
  custom_colors: z.object({ low: hex, mid: hex.optional(), high: hex }).optional().describe('Your own ramp instead of colors.'),
  category_colors: z.record(z.string(), hex).optional().describe('Color for each category value.'),
  reverse_colors: z.boolean().optional(),
  scale: z.enum(['linear', 'log', 'quantile']).optional().describe('Default: log when a few values dwarf the rest, otherwise linear.'),
  min: z.number().optional().describe('Low end of the color scale.'),
  max: z.number().optional().describe('High end of the color scale.'),
  midpoint: z.number().optional().describe('Middle of a diverging ramp, such as 0.'),
  unit_prefix: z.string().max(5).optional().describe('Put before numbers, such as $.'),
  projection: z.enum(PROJECTIONS).optional().describe('Default naturalEarth.'),
  view: z.enum(['map', 'globe']).optional().describe('Flat map (default) or 3D globe.'),
  focus: z.string().max(200).optional().describe('One place to frame and highlight. The rest is dimmed. Maps of one country\'s subdivisions are framed on it already; "none" turns that off.'),
  focus_area: z.object({
    west: z.number().min(-180).max(180), south: z.number().min(-90).max(90), east: z.number().min(-180).max(180), north: z.number().min(-90).max(90),
    name: z.string().max(200).optional().describe('What to call the area, such as "Mediterranean". Default: its coordinates.')
  }).optional().describe('Instead of focus: a rectangle to frame and highlight, in degrees, for an area that is not one place, such as the Mediterranean: {"west": -6, "south": 30, "east": 37, "north": 46}. '
    + 'It is outlined, and regions whose center lies outside it are dimmed. To cross the date line, make west greater than east. Works on the flat map and the globe.')
};

const text = (value, isError) => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) });
const guardedBy = (admit) => (run) => async (args) => {
  try {
    admit();
    return text(await run(args));
  }
  catch (error) {
    if (error instanceof MapError) return text(error.message, true);
    console.error(error);
    return text('Terra Historica could not finish that. Try again in a moment.', true);
  }
};

const foldedNames = (regions) => regions.map((region) => ({ region, names: [region.name, ...(region.aliases || [])].map(foldName) }));

/** Regions whose name shares the most with an unrecognized one. */
function suggest(name, folded) {
  const wanted = foldName(name);
  if (!wanted) return [];
  const words = wanted.split(' ');
  return folded.map(({ region, names }) => {
    const score = names.includes(wanted) ? 3 : names.some((other) => other.startsWith(wanted) || (other.length > 3 && wanted.includes(other))) ? 2
      : words.some((word) => word.length > 3 && names.some((other) => other.split(' ').includes(word))) ? 1 : 0;
    return { region, score };
  }).filter((entry) => entry.score).sort((a, b) => b.score - a.score).slice(0, 5).map((entry) => entry.region);
}

const label = (region) => `${region.name}${region.countryName ? `, ${region.countryName}` : ''} (${region.uniqueCode})`;

/**
 * One server per request; nothing is kept between them.
 *
 * `store` holds saved maps, `loadRegions` and `loadMeasure` read the build's data
 * slices, `allowSave` says whether this caller may save another map now, and
 * `saveMap` answers the new map's id, or null when no more may be saved today.
 */
export function createServer({ store, origin, waitUntil, loadRegions, loadMeasure, loadMeasures, allowSave, saveMap }) {
  let calls = 0;
  const guarded = guardedBy(() => { if (++calls > MAX_CALLS) throw new MapError(`Send at most ${MAX_CALLS} calls in one request.`); });
  const server = new McpServer({ name: 'terra-historica', title: 'Terra Historica', version: '1.0.0', websiteUrl: origin }, {
    instructions: 'Terra Historica makes interactive world maps from present-day data. Its historical atlas is only in the app, not in these tools. Use create_map with the user\'s own data as csv, or with a World Bank measure. '
      + 'Give the user the link exactly as returned. Report any places that were not recognized. Never invent data: say where numbers come from in source.'
  });

  const save = async (spec) => {
    if (!store) throw new MapError('This copy of Terra Historica cannot save maps.');
    if (!await allowSave()) throw new MapError('Too many maps were made in the last minute. Wait a minute, then try again.');
    const { state, report } = await buildMap(spec, { loadRegions, loadMeasure });
    const id = await saveMap({ state, spec });
    if (!id) throw new MapError('No more maps can be saved today. Tell the user to try again tomorrow.');
    return `${origin}/app#m=${id}\n\n${describe(report)}\n\nThe map and its data are saved on Terra Historica's server. Anyone with the link can open the map and make an editable copy. It is deleted after at least a year without being opened.`;
  };

  server.registerTool('find_regions', {
    title: 'Check place names',
    description: 'Check which country or subdivision names Terra Historica recognizes, and get suggestions for the rest. With only a country, lists its states or provinces with their codes. create_map checks names too, so this is only needed for long or unusual lists.',
    inputSchema: z.object({
      names: z.array(z.string().max(200)).max(5000).optional().describe('Names or codes to check.'),
      detail: detail.default('countries'),
      country: z.string().max(200).optional().describe('List or search only this country\'s subdivisions.')
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, guarded(async ({ names, detail: level, country }) => {
    let regions = await loadRegions(country ? 'provinces' : level);
    if (country) {
      const key = buildMatcher(await loadRegions('countries'))(country);
      if (!key) throw new MapError(`"${country}" is not a country on the map.`);
      regions = regions.filter((region) => region.country === key);
    }
    if (!names?.length) {
      if (!country) throw new MapError('Give names to check, or a country to list its subdivisions.');
      return `${regions.length} subdivisions:\n${regions.map(label).join('\n')}`;
    }
    const match = buildMatcher(regions, names), byKey = new Map(regions.map((region) => [region.key, region]));
    const found = [], missing = [];
    for (const name of names) {
      const region = byKey.get(match(name));
      if (region) found.push(foldName(region.name) === foldName(name) ? label(region) : `${name} = ${label(region)}`);
      else missing.push(name);
    }
    const lines = [`Recognized ${found.length} of ${names.length}.`];
    if (missing.length) {
      const folded = foldedNames(regions);
      lines.push('', 'Not recognized:', ...missing.slice(0, 50).map((name) => {
        const options = suggest(name, folded);
        return `${name}${options.length ? `: did you mean ${options.map(label).join('; ')}?` : ''}`;
      }));
      if (missing.length > 50) lines.push(`and ${missing.length - 50} more`);
    }
    if (found.length) lines.push('', 'Recognized:', ...found);
    return lines.join('\n');
  }));

  server.registerTool('list_indicators', {
    title: 'List World Bank measures',
    description: 'List the World Bank measures built into Terra Historica, which create_map can use without you supplying any data.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, guarded(async () => (await loadMeasures()).map((m) =>
    `${m.code}: ${m.title}, ${m.unit}, ${m.firstYear} to ${m.latestYear}. ${m.definition} (${m.source}, retrieved ${m.retrievedAt.slice(0, 10)})`).join('\n\n')));

  server.registerTool('create_map', {
    title: 'Create a map',
    description: 'Make an interactive map of countries, subdivisions or points and get a link to it. Supply data as csv, or name a World Bank measure. Good for "map this", "show this by country" and "how did this change over time".',
    inputSchema: z.object(mapFields),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }, guarded(save));

  server.registerTool('update_map', {
    title: 'Change a map',
    description: 'Make a changed copy of a map from create_map and get a new link. Send only what changes; the rest is kept. The old link keeps showing the old map.',
    inputSchema: z.object({
      map: z.string().max(500).describe('The link of the map to change.'),
      ...mapFields, title: mapFields.title.optional(),
      remove: z.array(z.enum(Object.keys(mapFields).filter((key) => !['title', 'csv', 'measure'].includes(key)))).optional().describe('Settings to put back to their defaults.')
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }, guarded(async ({ map, remove = [], ...changes }) => {
    const id = mapIdFrom(map), saved = id && store && await openMap(store, id, waitUntil);
    if (!saved) throw new MapError('That map was not found. It may have expired, or the link is incomplete. Make a new one with create_map.');
    if (!saved.spec) throw new MapError('That map was shared from the app, not made by an assistant, so it cannot be changed here. Open the link to edit it, or make a new map with create_map.');
    const spec = { ...saved.spec };
    // New data makes settings tied to the old columns or years meaningless.
    if (changes.csv || changes.measure) {
      for (const key of ['csv', 'measure', 'source', 'year', 'from_year', 'to_year', 'detail', 'color_by', 'scale', 'min', 'max', 'midpoint', 'category_colors', 'unit_prefix']) {
        // Corrected rows of the same dataset keep its source.
        if (key !== 'source' || changes.measure || saved.spec.measure) delete spec[key];
      }
    }
    for (const key of remove) delete spec[key];
    if (changes.colors) delete spec.custom_colors;
    if (changes.focus) delete spec.focus_area;
    if (changes.focus_area) delete spec.focus;
    return save({ ...spec, ...changes });
  }));

  return server;
}
