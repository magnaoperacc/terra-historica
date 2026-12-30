import { timelineFrame } from './timeline.js';
import { csvCell } from './parsers.js';
import { suggestScale } from './choropleth.js';

export const WB_ADAPTER_VERSION = 'wb-v2-wdi/1';
export const WB_API = 'https://api.worldbank.org/v2/';
export const WB_TERMS = 'https://data.worldbank.org/summary-terms-of-use';
export const WDI_CATALOG = [
  { code: 'NY.GDP.MKTP.CD', title: 'GDP', unit: 'current US$', topic: 'Economy', dimension: 'USD' },
  { code: 'SP.POP.TOTL', title: 'Population', unit: 'people', topic: 'People', dimension: 'people' },
  { code: 'NY.GDP.PCAP.CD', title: 'GDP per capita', unit: 'current US$ / person', topic: 'Economy', dimension: 'USD/person' },
  { code: 'SP.DYN.LE00.IN', title: 'Life expectancy', unit: 'years', topic: 'Health', dimension: 'years' }
];
export const wbLabel = indicator => `${indicator.title} (${indicator.unit})`;

/** Explicit pagination, bounded retries and revision consistency. Never gap-fill. */
export async function fetchWBPages(path, { fetcher = fetch, signal, perPage = 5000, onPage, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const url = new URL(path, WB_API);
  if (url.origin !== new URL(WB_API).origin || !url.pathname.startsWith('/v2/')) throw new Error('Expected an official World Bank V2 URL.');
  url.searchParams.set('format', 'json'); url.searchParams.set('per_page', String(perPage));
  const rows = [], pages = [];
  let expected;
  for (let page = 1; page <= (expected?.pages || 1); page++) {
    url.searchParams.set('page', String(page));
    let payload;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        signal?.throwIfAborted();
        const response = await fetcher(url.href, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000) });
        if (!response.ok) throw new Error(`World Bank HTTP ${response.status}`);
        payload = await response.json();
        if (!Array.isArray(payload) || !Array.isArray(payload[1]) || !payload[0]?.pages) throw new Error('Invalid World Bank page or API error.');
        break;
      } catch (error) {
        if (signal?.aborted || attempt === 2) throw error;
        await sleep(300 * 2 ** attempt);
      }
    }
    const meta = payload[0];
    if (Number(meta.page) !== page || !Number.isInteger(Number(meta.pages)) || Number(meta.pages) > 1000) throw new Error('Invalid World Bank pagination.');
    const stamp = { pages: Number(meta.pages), total: Number(meta.total), lastUpdated: meta.lastupdated || null };
    if (expected && JSON.stringify(expected) !== JSON.stringify(stamp)) throw new Error('World Bank revision changed during pagination; retry the complete refresh.');
    expected = stamp;
    rows.push(...payload[1]); pages.push({ url: url.href, ...meta }); onPage?.(page, stamp.pages);
  }
  if (rows.length !== expected.total) throw new Error(`Incomplete World Bank response: ${rows.length} / ${expected.total} records.`);
  return { rows, pages, lastUpdated: expected.lastUpdated };
}

export function normalizeWBIndicator(catalog, metadata, response, countries, crosswalk, retrievedAt, previous) {
  if (metadata.id !== catalog.code || String(metadata.source?.id) !== '2' || !metadata.sourceNote || !metadata.sourceOrganization) throw new Error(`Invalid WDI metadata for ${catalog.code}.`);
  const countryById = new Map(countries.map(country => [country.id, country]));
  const byIso2 = new Map(countries.map(country => [country.iso2Code, country]));
  const mapping = new Map(crosswalk.entries.map(entry => [entry.worldBankId, entry.regionKey]));
  const seen = new Set(), observations = [], years = new Set();
  const report = { total: 0, mapped: 0, aggregateRows: 0, nulls: 0, unmatched: {}, revisions: [], revisionBaseline: previous?.retrievedAt || null };
  const old = new Map((previous?.observations || []).map(row => [`${row.country}:${row.year}`, row]));
  for (const row of response.rows) {
    if (row.indicator?.id !== catalog.code || !/^\d{4}$/.test(row.date) || !(row.value === null || typeof row.value === 'number' && Number.isFinite(row.value))) throw new Error(`Invalid observation in ${catalog.code}.`);
    const country = countryById.get(row.countryiso3code) || byIso2.get(row.country?.id);
    if (!country || country.iso2Code !== row.country?.id) throw new Error(`Unknown or inconsistent World Bank identity ${row.countryiso3code}/${row.country?.id}.`);
    const id = `${country.id}:${row.date}`;
    if (seen.has(id)) throw new Error(`Duplicate observation ${id}.`);
    seen.add(id);
    const aggregate = country.region?.id === 'NA';
    const key = aggregate ? null : mapping.get(country.id) || null;
    const observation = { country: country.id, year: row.date, value: row.value, status: row.obs_status || '', footnote: row.footnote || '', decimal: row.decimal ?? null, aggregate, regionKey: key };
    observations.push(observation); report.total++;
    if (row.value === null) report.nulls++;
    if (aggregate) report.aggregateRows++;
    else if (!key) report.unmatched[country.id] = (report.unmatched[country.id] || 0) + 1;
    else { report.mapped++; if (row.value !== null) years.add(row.date); }
    const prior = old.get(id);
    if (prior && (prior.value !== observation.value || prior.status !== observation.status || prior.footnote !== observation.footnote)) report.revisions.push({ country: country.id, year: row.date, before: prior.value, after: observation.value, statusBefore: prior.status, statusAfter: observation.status, footnoteBefore: prior.footnote, footnoteAfter: observation.footnote });
  }
  observations.sort((a, b) => a.country.localeCompare(b.country) || a.year.localeCompare(b.year));
  if (previous) {
    for (const [id, prior] of old) if (!seen.has(id)) report.revisions.push({ country: prior.country, year: prior.year, before: prior.value, after: null, change: 'removed from response' });
  }
  const availableYears = [...years].sort();
  return { ...catalog, name: metadata.name, apiUnit: metadata.unit, definition: metadata.sourceNote, sourceOrganization: metadata.sourceOrganization,
    source: 'World Bank: World Development Indicators', url: `https://data.worldbank.org/indicator/${catalog.code}`,
    apiUrl: response.pages[0]?.url, retrievedAt, lastUpdated: response.lastUpdated,
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', termsUrl: WB_TERMS,
    licenseEvidence: `https://data.worldbank.org/indicator/${catalog.code}`, rightsVerifiedAt: '2026-09-25',
    licenseCaveat: 'Indicator page lists CC BY 4.0. Attribute the World Bank and the listed data providers; World Bank additional terms apply. No endorsement or warranty. Recheck indicator-specific terms before redistributing a newer vintage.',
    years: availableYears, latestYear: availableYears.at(-1) || null, observations, report, pages: response.pages };
}

export function validateWBSnapshot(snapshot) {
  if (snapshot?.schemaVersion !== 1 || snapshot.adapterVersion !== WB_ADAPTER_VERSION || !Number.isFinite(Date.parse(snapshot.retrievedAt))) throw new Error('Unsupported or invalid World Bank snapshot.');
  if (!Array.isArray(snapshot.countries) || !Array.isArray(snapshot.crosswalk?.entries) || !snapshot.indicators) throw new Error('Missing country metadata or crosswalk.');
  const countries = new Map(snapshot.countries.map(country => [country.id, country]));
  if (countries.size !== snapshot.countries.length) throw new Error('Duplicate World Bank country identity.');
  const mapped = new Map(), keys = new Set();
  for (const entry of snapshot.crosswalk.entries) {
    if (!countries.has(entry.worldBankId) || countries.get(entry.worldBankId).region?.id === 'NA' || mapped.has(entry.worldBankId) || keys.has(entry.regionKey) || !entry.evidence) throw new Error('Ambiguous or invalid crosswalk.');
    mapped.set(entry.worldBankId, entry.regionKey); keys.add(entry.regionKey);
  }
  for (const catalog of WDI_CATALOG) {
    const indicator = snapshot.indicators[catalog.code];
    if (!indicator || indicator.code !== catalog.code || indicator.unit !== catalog.unit || !indicator.definition || !indicator.sourceOrganization || indicator.license !== 'CC BY 4.0' || !indicator.licenseEvidence || !indicator.observations?.length || !indicator.years?.length) throw new Error(`Missing or invalid metadata for ${catalog.code}.`);
    const seen = new Set(), years = new Set();
    let nulls = 0, aggregates = 0, mappedRows = 0;
    for (const row of indicator.observations) {
      const id = `${row.country}:${row.year}`;
      if (!countries.has(row.country) || seen.has(id) || !/^\d{4}$/.test(row.year) || !(row.value === null || typeof row.value === 'number' && Number.isFinite(row.value))) throw new Error(`Invalid or duplicate observation ${id}.`);
      if (row.aggregate !== (countries.get(row.country).region?.id === 'NA') || row.regionKey !== (row.aggregate ? null : mapped.get(row.country) || null)) throw new Error(`Crosswalk mismatch for ${id}.`);
      if (row.value === null) nulls++;
      if (row.aggregate) aggregates++;
      if (row.regionKey) { mappedRows++; if (row.value !== null) years.add(row.year); }
      seen.add(id);
    }
    const availableYears = [...years].sort();
    if (indicator.report?.total !== seen.size || indicator.report.nulls !== nulls || indicator.report.aggregateRows !== aggregates || indicator.report.mapped !== mappedRows || JSON.stringify(indicator.years) !== JSON.stringify(availableYears) || indicator.latestYear !== availableYears.at(-1) || indicator.retrievedAt !== snapshot.retrievedAt) throw new Error(`Incomplete or inconsistent snapshot for ${catalog.code}.`);
  }
  return snapshot;
}

export function indicatorSeries(indicator) {
  const values = {}, countryIds = {}, notes = {};
  for (const row of indicator.observations) {
    if (!row.regionKey || row.aggregate) continue;
    (values[row.regionKey] ||= {})[row.year] = row.value;
    countryIds[row.regionKey] = row.country;
    if (row.status || row.footnote) (notes[row.regionKey] ||= {})[row.year] = { status: row.status, footnote: row.footnote };
  }
  const { observations: _observations, pages: _pages, ...metadata } = indicator;
  return { label: wbLabel(indicator), years: indicator.years, values, source: { ...metadata, kind: 'world-bank', name: indicator.name, countryIds, notes } };
}

export function comparisonInfo(a, b, operation = 'ratio') {
  if (!a || !b) return { error: 'Choose two indicators to compare.' };
  if (operation === 'difference' && a.dimension !== b.dimension) return { error: `Subtraction needs matching units: ${a.unit} and ${b.unit} are different.` };
  if (operation === 'percent' && a.dimension !== b.dimension) return { error: 'A percentage needs matching units. Use a ratio for differently dimensioned measures.' };
  const years = a.years.filter(year => b.years.includes(year));
  if (!years.length) return { error: 'These indicators have no overlapping observation years.' };
  const unit = operation === 'difference' ? a.unit : operation === 'percent' ? '%' : a.dimension === b.dimension ? 'dimensionless' : `(${a.unit}) / (${b.unit})`;
  return { years, unit };
}

/** Populate the existing timeline/derived-field contracts, including scale lock. */
export function atlasDocument(snapshot, atlas, previousTimeline = {}) {
  const a = snapshot.indicators[atlas.a], b = snapshot.indicators[atlas.b];
  if (!a) throw new Error('Select a catalog indicator.');
  const first = indicatorSeries(a), second = b ? indicatorSeries(b) : null;
  let timeline = { ...previousTimeline, ...first, series: { [first.label]: { years: first.years, values: first.values } }, lockScale: previousTimeline.lockScale !== false };
  delete timeline.source;
  const sources = { data: null, series: { [first.label]: first.source } };
  if (second) { timeline.series[second.label] = { years: second.years, values: second.values }; sources.series[second.label] = second.source; }
  let derived = [];
  if (atlas.mode !== 'single' && second) {
    const info = comparisonInfo(a, b, atlas.mode === 'calculate' ? atlas.op : 'ratio');
    if (info.error) throw new Error(info.error);
    timeline = { ...timeline, years: info.years, series: { ...timeline.series, [first.label]: { ...timeline.series[first.label], years: info.years } } };
    const overlap = info.years.some(year => Object.keys(first.values).some(key => first.values[key]?.[year] != null && second.values[key]?.[year] != null && (atlas.mode !== 'calculate' || atlas.op === 'difference' || second.values[key][year] !== 0)));
    if (!overlap) throw new Error('No valid overlapping country/year observations for this comparison.');
    if (atlas.mode === 'calculate') {
      const symbol = { difference: '−', ratio: '/', percent: 'as % of' }[atlas.op];
      const label = `${a.title} ${symbol} ${b.title} [${info.unit}]`;
      derived = [{ name: label, a: first.label, b: second.label, op: atlas.op }];
      const values = {};
      timeline.years.forEach((year, index) => {
        for (const [key, entry] of Object.entries(timelineFrame({}, timeline, index, derived))) {
          const field = entry.fields.find(field => field.k === label);
          if (field) (values[key] ||= {})[year] = Number(field.v);
        }
      });
      timeline = { ...timeline, label, values, series: { ...timeline.series, [label]: { years: timeline.years, values } } };
      sources.series[label] = { kind: 'calculation', name: label, unit: info.unit, inputs: [first.label, second.label], operation: atlas.op };
    }
  }
  return { atlas, data: {}, points: [], derived, timeline, sources, detail: 'countries',
    choropleth: { field: timeline.label, kind: 'numeric', ramp: 'viridis', scale: suggestScale(Object.values(timeline.values).flatMap(byYear => Object.values(byYear))), min: null, max: null, midpoint: null, reverse: false, categoryColors: {}, prefixes: {} } };
}

export function sourceCredits(sources, year) {
  return Object.values(sources?.series || {}).filter(source => source?.kind === 'world-bank').map(source => ({
    attribution: `${source.source || 'World Bank: World Development Indicators'}: ${source.name} (${source.code}); ${source.unit}${year ? `; observation year ${year}` : ''}; retrieved ${source.retrievedAt?.slice(0, 10)}. Providers: ${source.sourceOrganization}`,
    license: source.license, license_url: source.termsUrl || WB_TERMS, source_url: source.url
  }));
}

export function observationCSV(state) {
  const rows = [['region_key', 'world_bank_id', 'indicator', 'unit', 'year', 'value', 'status', 'footnote', 'retrieved_at', 'source_url', 'license', 'terms_url']];
  for (const [label, series] of Object.entries(state.timeline.series || {})) {
    const source = state.sources?.series?.[label] || {};
    for (const [key, years] of Object.entries(series.values || {})) for (const year of series.years) {
      rows.push([key, source.countryIds?.[key] || '', source.code || label, source.unit || '', year, years[year] ?? '', source.notes?.[key]?.[year]?.status || '', source.notes?.[key]?.[year]?.footnote || '', source.retrievedAt || '', source.url || '', source.license || '', source.termsUrl || '']);
    }
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\n');
}
