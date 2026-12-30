import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { WB_ADAPTER_VERSION, WDI_CATALOG, fetchWBPages, normalizeWBIndicator, validateWBSnapshot } from '../src/worldBank.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const crosswalkPath = resolve(root, 'data/identity/world-bank-natural-earth-v1.json');
const output = resolve(root, 'public/data/world-bank/wdi-snapshot.json');
const retrievedAt = new Date().toISOString();
const endYear = new Date().getUTCFullYear();
const countriesResponse = await fetchWBPages('country');
const countries = countriesResponse.rows;
const topologyBytes = await readFile(resolve(root, 'public/data/ne_10m_admin_0_countries_dissolved.topo.json'));
const geometry = JSON.parse(topologyBytes).objects.geography.geometries;
const geographyHash = createHash('sha256').update(topologyBytes).digest('hex');
if (process.argv.includes('--write-crosswalk')) {
  const entries = [], unmatched = [];
  for (const country of countries.filter(country => country.region.id !== 'NA')) {
    const candidates = geometry.filter(feature => feature.properties.ISO_A3 === country.id);
    if (candidates.length === 1) entries.push({ worldBankId: country.id, worldBankIso2: country.iso2Code, regionKey: candidates[0].properties.ISO_A3,
      worldBankName: country.name, naturalEarthName: candidates[0].properties.NAME,
      method: 'exact-identifier', evidence: `World Bank V2 country id ${country.id} equals the bundled Natural Earth ISO_A3 property; no name matching.`, scope: 'modern statistical geography only; not a historical identity mapping' });
    else unmatched.push({ worldBankId: country.id, name: country.name, reason: candidates.length ? 'Ambiguous Natural Earth identifier' : 'No exact Natural Earth ISO_A3 identifier; no inferred mapping' });
  }
  await writeFile(crosswalkPath, JSON.stringify({ version: 1, createdAt: retrievedAt, geographyHash, entries, unmatched }, null, 2) + '\n');
}
const crosswalk = JSON.parse(await readFile(crosswalkPath));
if (crosswalk.geographyHash !== geographyHash) throw new Error('Geography changed; review the crosswalk before ingesting.');
let previous;
try { previous = JSON.parse(await readFile(output)); } catch { /* First snapshot. */ }
const indicators = {};
for (const catalog of WDI_CATALOG) {
  console.log(`Fetching ${catalog.code}`);
  const metadata = await fetchWBPages(`indicator/${catalog.code}?source=2`);
  const response = await fetchWBPages(`country/all/indicator/${catalog.code}?source=2&date=1960:${endYear}&footnote=y`, { onPage: (page, total) => console.log(`  page ${page}/${total}`) });
  const rightsResponse = await fetch(`https://data.worldbank.org/indicator/${catalog.code}`, { signal: AbortSignal.timeout(45000) });
  const rights = await rightsResponse.text();
  if (!rightsResponse.ok || !/CC BY[- ]4\.0/.test(rights)) throw new Error(`Current indicator rights could not be verified: ${catalog.code}`);
  indicators[catalog.code] = normalizeWBIndicator(catalog, metadata.rows[0], response, countries, crosswalk, retrievedAt, previous?.indicators?.[catalog.code]);
  indicators[catalog.code].rightsVerifiedAt = retrievedAt.slice(0, 10);
  indicators[catalog.code].rightsPageSha256 = createHash('sha256').update(rights).digest('hex');
  console.log(JSON.stringify(indicators[catalog.code].report));
}
const snapshot = validateWBSnapshot({ schemaVersion: 1, adapterVersion: WB_ADAPTER_VERSION, retrievedAt, countries, countryPages: countriesResponse.pages, crosswalk, indicators });
await mkdir(resolve(root, 'public/data/world-bank'), { recursive: true });
await writeFile(output + '.tmp', JSON.stringify(snapshot) + '\n');
await rename(output + '.tmp', output);
const report = { schemaVersion: 1, adapterVersion: WB_ADAPTER_VERSION, retrievedAt, sha256: createHash('sha256').update(JSON.stringify(snapshot) + '\n').digest('hex'),
  crosswalk: { mapped: crosswalk.entries.length, unmatched: crosswalk.unmatched, geographyHash },
  indicators: Object.fromEntries(Object.entries(indicators).map(([code, indicator]) => [code, { ...indicator.report, latestYear: indicator.latestYear, apiRevision: indicator.lastUpdated, sourceOrganization: indicator.sourceOrganization, license: indicator.license, licenseEvidence: indicator.licenseEvidence, pages: indicator.pages }])) };
await writeFile(resolve(root, 'public/data/world-bank/ingestion-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`Wrote ${output}`);
