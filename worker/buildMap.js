import { analyzeFields, buildColorModel, defaultChoropleth, suggestScale } from '../src/choropleth.js';
import { buildMatcher, csvToData, csvToTimeline, isTimelineCSV, parseCSV } from '../src/parsers.js';
import { focusForBox } from '../src/focus.js';
import { encodeState } from '../src/share.js';

// Far more than a map can show, and few enough to analyze quickly: the work grows with columns times places.
const MAX_COLUMNS = 300;

/** A problem the AI can fix by changing its request. */
export class MapError extends Error {}

const list = (names, limit = 40) => names.slice(0, limit).join(', ') + (names.length > limit ? ` and ${names.length - limit} more` : '');

/** The smallest longitude/latitude box around several, going the short way round the globe. */
export function surround(boxes) {
  const spans = boxes.map(([west, , east]) => ({ west: ((west % 360) + 360) % 360, width: Math.min(360, east - west) })).sort((a, b) => a.west - b.west);
  let reach = spans[0].west, gap = -1, west = 0, east = 0;
  spans.forEach((span, i) => {
    reach = Math.max(reach, span.west + span.width);
    const next = i + 1 < spans.length ? spans[i + 1].west : spans[0].west + 360;
    if (next - reach > gap) { gap = next - reach; east = reach; west = next; }
  });
  const wrap = (lng) => ((lng + 540) % 360) - 180;
  return { west: wrap(west), east: wrap(east), south: Math.min(...boxes.map((box) => box[1])), north: Math.max(...boxes.map((box) => box[3])) };
}

function boxAround(regions, name) {
  const boxes = regions.map((region) => region.bounds).filter(Boolean);
  if (!boxes.length) return null;
  const box = surround(boxes);
  // Room for the coast, which tenth-of-a-degree bounds would clip.
  let west = box.west - 0.5, east = box.east + 0.5;
  // Alaska's last islands lie past the date line. Following them would split the
  // frame between both edges of the flat map, so a small overhang is cut off.
  if (west > east) {
    const before = 180 - west, after = east + 180;
    if (before * 4 < after) west = -180;
    else if (after * 4 < before) east = 179.9;
  }
  return { kind: 'box', west, east, south: Math.max(-90, box.south - 0.5), north: Math.min(90, box.north + 0.5), name };
}

/** Countries unless the names fit subdivisions better. */
async function chooseDetail(ids, wanted, loadRegions) {
  const score = async (detail) => {
    const regions = await loadRegions(detail), match = buildMatcher(regions, ids);
    return { detail, regions, hits: ids.filter((id) => match(id)).length };
  };
  if (wanted) return score(wanted);
  const countries = await score('countries');
  if (countries.hits === ids.length) return countries;
  const provinces = await score('provinces');
  return provinces.hits > countries.hits ? provinces : countries;
}

async function fromCSV(spec, loadRegions) {
  const rows = parseCSV(spec.csv);
  if (rows.length < 2) throw new MapError('The CSV needs a header row and at least one data row.');
  if (rows[0].length > MAX_COLUMNS) throw new MapError(`The CSV has ${rows[0].length} columns. The most is ${MAX_COLUMNS}, so leave out the ones the map does not need.`);
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const points = header.some((h) => /^lat(itude)?$/.test(h)) && header.some((h) => /^(lng|lon|longitude)$/.test(h));
  const ids = rows.slice(1).map((row) => (row[0] || '').trim()).filter(Boolean);
  const seen = new Set(), repeated = [...new Set(ids.filter((id) => seen.has(id) || !seen.add(id)))];
  if (!points && repeated.length) {
    throw new MapError(`Each place needs one row, but these repeat: ${list(repeated, 10)}. For several years, put one column per year instead: Population,2020,2021 then USA,331,332.`);
  }
  if (points) {
    const { points: placed, matched, missed } = csvToData(spec.csv, []);
    if (!matched) throw new MapError('No row had a valid latitude and longitude.');
    return { detail: spec.detail || 'countries', regions: await loadRegions(spec.detail || 'countries'), points: placed, missed, count: matched, noun: 'points' };
  }
  const { detail, regions } = await chooseDetail(ids, spec.detail, loadRegions);
  const timed = isTimelineCSV(spec.csv);
  const parsed = timed ? csvToTimeline(spec.csv, regions) : csvToData(spec.csv, regions);
  if (!parsed.matched) throw new MapError(`No place name was recognized (${list(ids, 10)}). Check them with find_regions.`);
  const keys = Object.keys(timed ? parsed.values : parsed.patch);
  // Two spellings of one place would silently overwrite each other.
  if (keys.length < parsed.matched) throw new MapError('Two rows name the same place in different ways. Keep one row per place.');
  const found = { detail, regions, missed: parsed.missed, count: parsed.matched, noun: detail === 'provinces' ? 'subdivisions' : 'countries', keys };
  if (!timed) return { ...found, data: parsed.patch };
  const { label, years, values } = parsed;
  return { ...found, series: { label, years, values } };
}

async function fromMeasure(spec, loadRegions, loadMeasure) {
  if (spec.detail === 'provinces') throw new MapError('World Bank measures are for whole countries only.');
  const { source, ...series } = await loadMeasure(spec.measure);
  const all = series.years, last = all.at(-1);
  const check = (year) => {
    if (year != null && !all.includes(String(year))) throw new MapError(`${series.label} has data for ${all[0]} to ${last}, not ${year}.`);
    return year == null ? null : String(year);
  };
  const from = check(spec.from_year), to = check(spec.to_year), single = check(spec.year) || last;
  const years = from || to ? all.filter((year) => year >= (from || all[0]) && year <= (to || last)) : [single];
  if (!years.length) throw new MapError('from_year must not be after to_year.');
  const values = {}, notes = {};
  for (const [key, byYear] of Object.entries(series.values)) {
    const kept = years.filter((year) => byYear[year] != null);
    if (!kept.length) continue;
    values[key] = Object.fromEntries(kept.map((year) => [year, byYear[year]]));
    const noted = kept.filter((year) => source.notes?.[key]?.[year]);
    if (noted.length) notes[key] = Object.fromEntries(noted.map((year) => [year, source.notes[key][year]]));
  }
  return {
    detail: 'countries', regions: await loadRegions('countries'), missed: [], count: Object.keys(values).length, noun: 'countries', keys: Object.keys(values),
    series: { label: series.label, years, values }, seriesSource: { ...source, notes },
    source: `World Bank, World Development Indicators (${source.code}), retrieved ${source.retrievedAt.slice(0, 10)}. CC BY 4.0`,
    destination: 'explore', atlas: { a: source.code, b: '', mode: 'single', op: 'ratio' }
  };
}

/** A longitude/latitude rectangle, as if drawn on the map. */
function drawnArea({ west, east, south, north, name }) {
  if (south >= north) throw new MapError('In focus_area, south must be less than north.');
  if (west === east) throw new MapError('In focus_area, west and east must differ. For the whole way round, use -180 and 180.');
  // ±180 are one meridian, so a band around the world has to stop just short of it.
  const whole = east - west >= 360;
  return focusForBox({ west: whole ? -179.999 : west, east: whole ? 179.999 : east, south, north }, name?.trim());
}

function chooseFocus(spec, { detail, regions, keys = [] }, countries) {
  if (spec.focus && spec.focus_area) throw new MapError('Give either focus or focus_area, and not both.');
  if (spec.focus_area) return drawnArea(spec.focus_area);
  if (spec.focus === 'none') return null;
  if (spec.focus) {
    const key = buildMatcher(regions)(spec.focus);
    if (key) return { kind: 'region', key, detail, name: regions.find((region) => region.key === key).name };
    const country = detail === 'provinces' && buildMatcher(countries)(spec.focus);
    const box = country && boxAround(regions.filter((region) => region.country === country), countries.find((region) => region.key === country).name);
    if (box) return box;
    throw new MapError(`"${spec.focus}" is not a place on this map. Check it with find_regions, or use "none".`);
  }
  // A map of one country's states would otherwise open on the whole world.
  if (detail !== 'provinces' || !keys.length) return null;
  const wanted = new Set(keys), shown = regions.filter((region) => wanted.has(region.key));
  return new Set(shown.map((region) => region.country)).size === 1 ? boxAround(shown, shown[0].countryName) : null;
}

function chooseColors(spec, { data, series }) {
  const frame = data || Object.fromEntries(Object.entries(series.values).map(([key, byYear]) => [key, { fields: Object.values(byYear).map((v) => ({ k: series.label, v: String(v) })) }]));
  const fields = analyzeFields(frame);
  if (!fields.length) {
    if (Object.values(frame).some((entry) => entry.color)) return {};
    throw new MapError('No column can be colored. It needs numbers for at least two places, or categories that repeat.');
  }
  if (spec.color_by && !fields.some((field) => field.field === spec.color_by)) throw new MapError(`There is no usable column "${spec.color_by}". Columns: ${list(fields.map((field) => field.field))}.`);
  const field = spec.color_by || defaultChoropleth(frame).field, { kind, values } = fields.find((entry) => entry.field === field);
  if (spec.scale === 'log' && kind === 'numeric' && values.some((v) => v <= 0)) throw new MapError('A log scale needs every value to be above zero. Use linear or quantile.');
  return defaultChoropleth(frame, {
    field,
    ramp: kind === 'categorical' ? 'categories' : spec.custom_colors ? 'custom' : spec.colors || 'viridis',
    scale: spec.scale || (kind === 'numeric' ? suggestScale(values) : 'linear'),
    reverse: !!spec.reverse_colors,
    min: spec.min ?? null, max: spec.max ?? null, midpoint: spec.midpoint ?? null,
    categoryColors: spec.category_colors || {},
    prefixes: spec.unit_prefix ? { [field]: spec.unit_prefix } : {},
    ...(spec.custom_colors ? { customColors: { mid: '', ...spec.custom_colors } } : {})
  });
}

/** What a request describes, as the same document a share link carries. */
export async function buildMap(spec, { loadRegions, loadMeasure }) {
  if (!spec.csv === !spec.measure) throw new MapError('Give either csv or measure, and not both.');
  const found = spec.measure ? await fromMeasure(spec, loadRegions, loadMeasure) : await fromCSV(spec, loadRegions);
  const { series } = found;
  if (series && spec.csv && spec.color_by) series.label = spec.color_by;
  const choropleth = found.points ? {} : chooseColors(spec, found);
  let frameIndex = 0;
  if (series) {
    frameIndex = spec.year == null ? series.years.length - 1 : series.years.indexOf(String(spec.year));
    if (frameIndex < 0) throw new MapError(`The map covers ${series.years[0]} to ${series.years.at(-1)}, not ${spec.year}.`);
  }
  const source = found.source || spec.source?.trim() || '';
  const focus = chooseFocus(spec, found, await loadRegions('countries'));
  const origin = { kind: 'mcp', name: source || 'Data from an AI assistant', matching: { matched: found.count, missed: found.missed } };
  const state = {
    destination: found.destination || 'create', atlas: found.atlas,
    data: found.data || {}, points: found.points,
    timeline: series ? { ...series, series: { [series.label]: { years: series.years, values: series.values } }, secondsPerFrame: 1, lockScale: true, showValues: false, compactValues: true }
      : { label: 'Value', years: [], values: {}, series: {} },
    sources: { data: found.data ? origin : null, series: series ? { [series.label]: found.seriesSource || { ...origin, matching: { ...origin.matching, years: series.years.length } } } : {} },
    choropleth, frameIndex, focus, detail: found.detail,
    projection: spec.projection || 'naturalEarth', view: spec.view || 'map',
    layers: { rivers: false, lakes: true, graticule: false }, themePreference: 'system'
  };
  const meta = {
    title: spec.title, description: spec.description || '', author: 'Made with an AI assistant',
    // Shown beside the map, so a reader can tell sourced numbers from unsourced ones.
    source: source || 'not given'
  };
  return {
    state: await encodeState(state, { viewOnly: true, meta, interactiveTimeline: series?.years.length !== 1 }),
    report: { count: found.count, noun: found.noun, missed: found.missed, choropleth, legend: legendFor(state), years: series?.years, year: series?.years[frameIndex], focus, detail: found.detail, source }
  };
}

function legendFor({ data, choropleth }) {
  if (choropleth.kind !== 'categorical') return null;
  return buildColorModel(data, choropleth, { noData: '#ccc', land: '#ccc' }).legend.items.map((item) => `${item.label} ${item.color}`);
}

export function describe({ count, noun, missed, choropleth, legend, years, year, focus, source }) {
  const one = { points: 'point', countries: 'country', subdivisions: 'subdivision' };
  const lines = [`${count} ${count === 1 ? one[noun] : noun} on the map.`];
  if (missed.length) lines.push(`Not recognized, so missing from the map: ${list(missed)}. Fix these names (find_regions suggests matches) and call update_map, or tell the user they are missing.`);
  if (legend) lines.push(`Colored by "${choropleth.field}": ${list(legend, 20)}.`);
  else if (choropleth.field) lines.push(`Colored by "${choropleth.field}" on a ${choropleth.scale} scale, ${choropleth.ramp} colors.`);
  if (years?.length > 1) lines.push(`Timeline ${years[0]} to ${years.at(-1)}, opening on ${year}.`);
  else if (year) lines.push(`Shows ${year} only, with nothing to play. For an animated timeline, call update_map with from_year and to_year.`);
  if (focus) lines.push(`Framed on ${focus.name}.`);
  lines.push(source ? `Source shown: ${source}` : 'No source was given, so the map says "Source: not given". Tell the user, and add one with update_map if you have it.');
  return lines.join('\n');
}
