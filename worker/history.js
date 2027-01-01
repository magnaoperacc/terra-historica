import { atlasCSV } from '../src/atlas/csv.js';
import { createAtlas, searchAtlas, yearFor } from '../src/atlas/frames.js';
import { ATLAS_END, ATLAS_LENSES, ATLAS_START, ERA, TERRITORY_MODES, atlasLegendRows, atlasStyle, formatAtlasYear, mergesTerritories, normalizeAtlasView, territoryMode } from '../src/atlas/model.js';
import { ATLAS_CHANGES, ATLAS_LIMITS, ATLAS_SOURCES, atlasCoverage } from '../src/atlas/sources.js';
import { focusForBox } from '../src/focus.js';
import { PROJECTIONS } from '../src/mapProjections.js';
import { foldName } from '../src/regionNames.js';
import { decodeState, encodeState, sanitizePayload } from '../src/share.js';

// Maps of the historical atlas for an AI assistant. The Terra Suite MCP server,
// in Terra Cognita's Worker, takes the requests and calls this through
// HistoryMaps in worker/index.js. A map is only settings: the borders are the
// atlas's own, so there is no data to send.

/** A problem the assistant can fix by changing its request. */
export class MapError extends Error {}

const FIRST = formatAtlasYear(ATLAS_START), some = (names, limit = 30) => names.slice(0, limit).join(', ') + (names.length > limit ? ` and ${names.length - limit} more` : '');
const km2 = (area) => `${Math.round(area).toLocaleString('en-US')} km²`;
const span = (from, to) => `${formatAtlasYear(from)} to ${formatAtlasYear(to)}`;

/** The atlas from what scripts/mcp-data.mjs wrote. */
export function expandAtlas({ owners, entities, slices, years }) {
  const meta = { owners, entities, slices: slices.map(([eid, syr, eyr, area], id) => ({ id, eid, syr, eyr, area })), years: {} };
  for (let year = ATLAS_START; year <= ATLAS_END; year++) meta.years[year] = { events: [], ...years[year], slices: [] };
  // Largest first, the order the atlas draws them in.
  for (const { id, syr, eyr } of [...meta.slices].sort((a, b) => b.area - a.area)) for (let year = Math.max(ATLAS_START, syr); year <= Math.min(ATLAS_END, eyr); year++) meta.years[year].slices.push(id);
  return createAtlas(null, meta);
}

/**
 * A state by name. If several share it, the one on the map in `year` is meant. If
 * it is only part of the names of several, the assistant has to choose. Answers
 * null when nothing fits.
 */
function findState(atlas, name, year) {
  const wanted = foldName(name), exact = atlas.index.filter((item) => item.aliases.some((alias) => foldName(alias) === wanted));
  const { byKey } = year == null ? { byKey: new Map() } : atlas.frame(year), alive = (items) => items.filter(({ id }) => byKey.has(id));
  if (exact.length) return (alive(exact).length ? alive(exact) : exact).sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
  const options = searchAtlas(atlas.index, name, year ?? ATLAS_END);
  if (options.length > 1) throw new MapError(`"${name}" could be several states: ${options.map((item) => `${item.match} (${span(item.from, item.to)})`).join(', ')}. Name one of them.`);
  return options[0] || null;
}

/** The year a state held the most land. */
function peakYear(atlas, id) {
  return atlas.meta.slices.filter((slice) => slice.eid === id).reduce((best, slice) => (slice.area > best.area ? slice : best)).syr;
}

const present = (entries) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value != null && value !== ''));

function checkYear(year) {
  if (!Number.isInteger(year) || year < ATLAS_START || year > ATLAS_END) throw new MapError(`The atlas covers ${FIRST} to ${ATLAS_END}, not ${year}.`);
  return year;
}

const summaryOf = (frame, view) => atlasLegendRows(frame.regions, frame.regions.map((region) => atlasStyle(region, view, 'light')), view, 'light');

/** The settings of a saved history map, in the assistant's terms. */
function specOf(map) {
  const { meta = {}, layers = {}, mapColors } = map, view = normalizeAtlasView(map.atlasView), colors = present(mapColors || {});
  return present({
    title: meta?.title || 'Shared map', description: meta?.description, author: meta?.author || 'Shared from Terra Historica', date: meta?.date,
    year: map.atlasYear, color_by: view.lens, territories: territoryMode(view).id, show_only: view.filter, highlight_changes: view.shifts, show_names: view.labels, color_seed: view.seed, seconds_per_year: view.speed,
    projection: map.projection, view: map.view || 'globe', theme: map.themePreference || map.theme, map_colors: Object.keys(colors).length ? colors : null,
    rotation: map.rotationsPerMinute, layers: { rivers: layers.rivers !== false, lakes: layers.lakes !== false, grid: !!layers.graticule },
    hide_timeline: map.staticTimeline || null, editable: !map.viewOnly || null
  });
}

/** What a request describes, as the document a share link carries. `kept` is the focus of the map being changed. */
export async function buildHistory(spec, atlas, kept = null) {
  if (spec.focus && spec.focus_area) throw new MapError('Give either focus or focus_area, and not both.');
  if (spec.hide_timeline && spec.editable) throw new MapError('hide_timeline works on view-only maps. Leave out editable.');
  if (spec.projection && !Object.hasOwn(PROJECTIONS, spec.projection)) throw new MapError(`There is no projection "${spec.projection}". Use one of: ${Object.keys(PROJECTIONS).join(', ')}.`);
  if (spec.color_by && !ATLAS_LENSES.some(({ id }) => id === spec.color_by)) throw new MapError(`color_by is one of: ${ATLAS_LENSES.map(({ id }) => id).join(', ')}.`);
  const wanted = spec.focus && spec.focus !== 'none' ? spec.focus : null;
  if (spec.year != null) checkYear(spec.year);
  const state = wanted && findState(atlas, wanted, spec.year);
  if (wanted && !state) throw new MapError(`No state called "${wanted}" is in the atlas. Look it up with find_historical_states, or use focus_area.`);
  if (spec.year == null && !state) throw new MapError(`Give the year to open on, from ${FIRST} to ${ATLAS_END}.`);
  const year = spec.year ?? peakYear(atlas, state.id);

  const mode = TERRITORY_MODES.find(({ id }) => id === (spec.territories || 'lighter'));
  if (!mode) throw new MapError(`territories is one of: ${TERRITORY_MODES.map(({ id }) => id).join(', ')}.`);
  const view = normalizeAtlasView({
    lens: spec.color_by, seed: spec.color_seed, colonies: mode.colonies, merge: mode.merge,
    shifts: !!spec.highlight_changes, labels: spec.show_names !== false, speed: spec.seconds_per_year
  });
  const frame = atlas.frame(year, mergesTerritories(view)), summary = summaryOf(frame, view), groups = summary.rows.filter((row) => !row.swatchless);
  if (spec.show_only) {
    const row = groups.find(({ key, label }) => [key, label].some((name) => name && foldName(name) === foldName(spec.show_only)));
    if (!row) throw new MapError(groups.length ? `show_only is one group of the legend in ${formatAtlasYear(year)}: ${some(groups.map(({ label }) => label))}.` : 'show_only needs a color_by that has groups, such as form or empire.');
    view.filter = row.key;
  }

  let focus = spec.focus === 'none' ? null : kept;
  if (state) {
    if (!frame.byKey.has(state.id)) {
      const owner = frame.byKey.get(frame.moved.get(state.id));
      throw new MapError(owner ? `With territories merged, ${state.name} is part of ${owner.name} in ${formatAtlasYear(year)}. Focus on that, or use other territories.`
        : `${state.name} is not on the map in ${formatAtlasYear(year)}. The nearest year it is: ${formatAtlasYear(yearFor(atlas, state.id, year))}. It is in the atlas from ${span(state.from, state.to)}.`);
    }
    focus = { kind: 'region', key: state.id, detail: 'history', name: frame.byKey.get(state.id).name };
  }
  if (spec.focus_area) {
    const { west, east, south, north, name } = spec.focus_area;
    if (south >= north) throw new MapError('In focus_area, south must be less than north.');
    if (west === east) throw new MapError('In focus_area, west and east must differ. For the whole way round, use -180 and 180.');
    // ±180 are one meridian, so a band around the world has to stop just short of it.
    const whole = east - west >= 360;
    focus = focusForBox({ west: whole ? -179.999 : west, east: whole ? 179.999 : east, south, north }, name?.trim());
  }

  const document = {
    destination: 'history', atlasYear: year, atlasView: view, detail: 'countries', data: {}, choropleth: {}, sources: { data: null, series: {} },
    timeline: { label: 'Value', years: [], values: {}, series: {} },
    projection: spec.projection || 'naturalEarth', view: spec.view || 'map',
    themePreference: spec.theme || 'system', theme: ['light', 'dark'].includes(spec.theme) ? spec.theme : undefined,
    mapColors: { water: null, land: null, border: null, ...spec.map_colors }, rotationsPerMinute: spec.rotation || 0,
    layers: { rivers: !!spec.layers?.rivers, lakes: spec.layers?.lakes !== false, graticule: !!spec.layers?.grid }, focus
  };
  const meta = {
    title: spec.title, description: spec.description || '', author: spec.author || 'Made with an AI assistant', ...(spec.date ? { date: spec.date } : {}),
    source: ATLAS_SOURCES.map(({ attribution }) => attribution).join('. ')
  };
  return { state: await encodeState(document, { viewOnly: !spec.editable, meta, interactiveTimeline: !spec.hide_timeline }), summary: describe({ year, frame, summary, groups, view, focus, still: spec.hide_timeline }) };
}

/** A saved history map in words: its settings under the names the tools take, and what it shows. `data` adds the states of its year. */
export async function readHistory(encoded, { data = false } = {}, atlas) {
  const map = await decodeState(encoded);
  if (map.destination !== 'history') throw new MapError('That map does not show the historical atlas.');
  const view = normalizeAtlasView(map.atlasView), year = map.atlasYear, { focus = null } = map, { title, show_only: key, ...settings } = specOf(map);
  const frame = atlas.frame(checkYear(year), mergesTerritories(view)), summary = summaryOf(frame, view), groups = summary.rows.filter((row) => !row.swatchless);
  if (key) settings.show_only = groups.find((row) => row.key === key)?.label || key;
  if (focus?.kind === 'box') settings.focus_area = { west: focus.west, south: focus.south, east: focus.east, north: focus.north, ...(focus.name ? { name: focus.name } : {}) };
  else if (focus) settings.focus = focus.name || focus.key;
  return [title, '', `Settings: ${JSON.stringify(settings)}`, '', describe({ year, frame, summary, groups, view, focus, still: map.staticTimeline }),
    ...(data ? ['', `The states of ${formatAtlasYear(year)}:`, atlasCSV(frame)] : [])].join('\n');
}

/** A history map from a project file the app wrote, with any settings changed. */
export async function openProject(text, changes, atlas) {
  let project;
  try { project = JSON.parse(text); } catch { throw new MapError('project is not valid JSON. Send the whole project file.'); }
  if (!project || typeof project !== 'object' || project.v !== 1) throw new MapError('project is not a Terra Historica project file.');
  if (project.destination !== 'history') throw new MapError('That project shows data, not the historical atlas. Open it with create_map.');
  let encoded;
  // Opens as a view-only map, like any other made here, unless editable is asked for.
  try { encoded = await encodeState(sanitizePayload(project), { viewOnly: !changes.editable, meta: { author: 'Made with an AI assistant', ...project.meta } }); }
  catch (error) { throw new MapError(`The project could not be read: ${error.message}`); }
  return changeHistory(encoded, changes, [], atlas);
}

function describe({ year, frame, summary, groups, view, focus, still }) {
  const lines = [`Opens on ${formatAtlasYear(year)}${frame.era ? ` (${frame.era})` : ''}, with ${summary.polities} states on the map.`];
  lines.push(still ? 'It shows only that year, without the timeline.' : `The viewer can play or step through every year from ${FIRST} to ${ATLAS_END}.`);
  lines.push(`Colored by ${summary.title}${groups.length ? `: ${some(groups.map(({ label, share }) => `${label} ${(share * 100).toFixed(share < 0.01 ? 1 : 0)}%`), 12)} of the mapped area` : ''}.`);
  if (view.filter) lines.push(`Only "${groups.find(({ key }) => key === view.filter)?.label || view.filter}" is in full color.`);
  const region = focus && frame.byKey.get(focus.key);
  if (region) lines.push(`Framed on ${aboutState(region)}.`);
  else if (focus) lines.push(`Framed on ${focus.name}.`);
  if (frame.events?.length) lines.push(`This year in the atlas: ${frame.events.map(({ title, tag, desc }) => `${title} (${tag}). ${desc}`).join(' ')}`);
  lines.push(`${atlasCoverage(year).summary} Early borders are scholarly estimates, and land without a color was not mapped by the source, not necessarily empty. The map credits its sources.`);
  return lines.join('\n');
}

const aboutState = ({ name, atlas: { era, area, from, to, holds } }) =>
  `${name}: ${era[ERA.form]}${era[ERA.ruler] ? `, ruled by ${era[ERA.ruler]}` : ''}${era[ERA.bloc] ? `, part of ${era[ERA.bloc]}` : ''}, ${km2(area)}, these borders ${span(from, to)}${holds?.length ? `, holds ${some(holds.map((held) => held.name), 8)}` : ''}`;

/** A changed copy of a saved history map. */
export async function changeHistory(encoded, changes, remove, atlas) {
  const map = await decodeState(encoded);
  if (map.destination !== 'history') throw new MapError('That map does not show the historical atlas. Change it with update_map.');
  const spec = specOf(map);
  // A group of one legend means nothing in another.
  if (changes.color_by || changes.territories) delete spec.show_only;
  for (const key of remove) if (key !== 'year') delete spec[key];
  if (changes.editable) delete spec.hide_timeline;
  if (changes.hide_timeline) delete spec.editable;
  // Another state opens on a year it is on the map, unless a year was asked for too.
  if (changes.focus && changes.focus !== 'none' && changes.year == null) {
    const state = findState(atlas, changes.focus, spec.year);
    if (state && !atlas.frame(spec.year).byKey.has(state.id)) spec.year = yearFor(atlas, state.id, spec.year);
  }
  // The group left in color may not be on the map in the new year.
  if (spec.show_only && !changes.show_only) {
    const view = normalizeAtlasView(map.atlasView);
    if (!summaryOf(atlas.frame(checkYear(changes.year ?? spec.year), mergesTerritories(view)), view).rows.some(({ key }) => key === spec.show_only)) delete spec.show_only;
  }
  return buildHistory({ ...spec, ...changes }, atlas, remove.includes('focus') || remove.includes('focus_area') ? null : map.focus);
}

/** The facts the app's inspector shows about a state in one year. */
function inspect({ atlas: { area, holds, ownerName } }) {
  const lines = [];
  if (ownerName) lines.push(`  Owner on the map: ${ownerName}.`);
  if (holds.length) {
    lines.push(`  Home territory ${km2(area)}, with all it owned ${km2(holds.reduce((sum, held) => sum + held.area, area))}.`,
      `  Territories it owned: ${holds.map((held) => `${held.name} (${km2(held.area)})`).join(', ')}.`);
  }
  return lines;
}

/** What the atlas knows: every state of one year, states by name, or with `about` where it comes from. */
export function lookUp({ query, year, about }, atlas) {
  if (year != null) checkYear(year);
  const credits = about ? ['Sources:', ...ATLAS_SOURCES.map(({ attribution, license, source_url }) => `- ${attribution}. ${license}. ${source_url}`),
    '', 'Changes made to the source:', ...ATLAS_CHANGES.map((text) => `- ${text}`), '', 'Limits:', ...ATLAS_LIMITS.map((text) => `- ${text}`)].join('\n') : '';
  if (!query) {
    if (year == null && about) return credits;
    if (year == null) throw new MapError('Give a name to look up, a year to list its states, or both.');
    const frame = atlas.frame(year), regions = [...frame.regions].sort((a, b) => b.atlas.area - a.atlas.area);
    return [`${formatAtlasYear(year)}${frame.era ? `, ${frame.era}` : ''}: ${regions.length} states, largest first.`,
      ...(frame.events?.length ? [`Events: ${frame.events.map(({ title, desc }) => `${title}. ${desc}`).join(' ')}`] : []), '', ...regions.map(aboutState), ...(about ? ['', credits] : [])].join('\n');
  }
  const wanted = foldName(query), hits = searchAtlas(atlas.index, query, year ?? ATLAS_END);
  for (const item of atlas.index) if (!hits.some(({ id }) => id === item.id) && item.aliases.some((name) => foldName(name) === wanted)) hits.unshift(item);
  if (!hits.length) throw new MapError(`No state in the atlas is called "${query}". Try a shorter or more common English name, or list a year.`);
  // One state is given in full. Several are kept short enough to choose from.
  const limit = hits.length === 1 ? Infinity : 12;
  return hits.map(({ id, name, from, to }) => {
    const { eras, wiki } = atlas.meta.entities[id], region = year != null && atlas.frame(year).byKey.get(id);
    return [`${name}, on the map between ${formatAtlasYear(from)} and ${formatAtlasYear(to)}, largest from ${formatAtlasYear(peakYear(atlas, id))}`,
      ...(year == null ? [] : region ? [`  In ${formatAtlasYear(year)}: ${aboutState(region)}`, ...inspect(region)] : [`  Not on the map in ${formatAtlasYear(year)}.`]),
      ...eras.slice(0, limit).map((era) => `  ${span(era[ERA.from], era[ERA.to])}: ${era[ERA.name]}, ${era[ERA.form]}${era[ERA.ruler] ? `, ruled by ${era[ERA.ruler]}` : ''}${era[ERA.bloc] ? `, part of ${era[ERA.bloc]}` : ''}`),
      ...(eras.length > limit ? [`  and ${eras.length - limit} more periods. Use its full name to list them all`] : []),
      ...(wiki ? [`  https://en.wikipedia.org/wiki/${encodeURIComponent(wiki.replaceAll(' ', '_'))}`] : [])].join('\n');
  }).concat(credits || []).join('\n\n');
}

const MAX_EVENTS = 120;

/** What happened over a span of years: its periods, its noted events, and when borders changed the most. */
export function events({ search, from_year: first, to_year: last }, atlas) {
  const from = checkYear(first ?? (last == null || search ? ATLAS_START : last)), to = checkYear(last ?? (first == null || search ? ATLAS_END : first));
  if (from > to) throw new MapError('from_year must not be after to_year.');
  if (!search?.trim() && first == null && last == null) throw new MapError('Give search, or from_year and to_year.');
  const words = foldName(search || '').split(' ').filter(Boolean), periods = [], found = [], changes = new Map();
  for (const { syr } of atlas.meta.slices) if (syr > ATLAS_START && syr >= from && syr <= to) changes.set(syr, (changes.get(syr) || 0) + 1);
  for (let year = from; year <= to; year++) {
    const { era, events: noted = [] } = atlas.meta.years[year];
    if (era && periods.at(-1)?.era === era) periods.at(-1).to = year; else if (era) periods.push({ era, from: year, to: year });
    for (const event of noted) {
      const text = foldName(`${event.title} ${event.desc} ${event.tag}`);
      if (words.every((word) => text.includes(word))) found.push(`${formatAtlasYear(year)}: ${event.title} (${event.tag}). ${event.desc}`);
    }
  }
  const lines = [`${found.length} ${found.length === 1 ? 'event' : 'events'} noted from ${span(from, to)}${words.length ? ` for "${search.trim()}"` : ''}${found.length > MAX_EVENTS ? `, the first ${MAX_EVENTS} shown. Ask for fewer years, or add words` : ''}.`, ...found.slice(0, MAX_EVENTS)];
  if (words.length) return lines.join('\n');
  lines.push('', `Periods: ${periods.map((period) => `${period.era} (${span(period.from, period.to)})`).join('; ')}.`);
  if (from === to) {
    const { changed, byKey } = atlas.frame(from), names = [...changed].map((key) => byKey.get(key)?.name).filter(Boolean);
    lines.push('', names.length ? `New or changed borders in ${formatAtlasYear(from)}: ${names.join(', ')}.` : `No borders changed in ${formatAtlasYear(from)}.`);
  } else {
    const busiest = [...changes].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 15);
    lines.push('', busiest.length ? `Years with the most border changes: ${busiest.map(([year, count]) => `${year} (${count})`).join(', ')}.` : 'No borders changed in these years.');
  }
  return lines.join('\n');
}
