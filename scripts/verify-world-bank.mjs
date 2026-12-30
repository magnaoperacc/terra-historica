import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fetchWBPages, validateWBSnapshot, WDI_CATALOG } from '../src/worldBank.js';
const snapshot = validateWBSnapshot(JSON.parse(await readFile(new URL('../public/data/world-bank/wdi-snapshot.json', import.meta.url))));
const samples = [];
for (const indicator of WDI_CATALOG) {
  const response = await fetchWBPages(`country/USA;BRA;JPN/indicator/${indicator.code}?source=2&date=2023:2024&footnote=y`);
  for (const row of response.rows) {
    const bundled = snapshot.indicators[indicator.code].observations.find(item => item.country === row.countryiso3code && item.year === row.date);
    assert(bundled); assert.equal(bundled.value, row.value, `${indicator.code}/${row.countryiso3code}/${row.date} differs (possible new API revision)`);
    assert.equal(bundled.status, row.obs_status || ''); assert.equal(bundled.footnote, row.footnote || '');
    samples.push({ code: indicator.code, country: row.countryiso3code, year: row.date, value: row.value, apiRevision: response.lastUpdated });
  }
}
const report = { checkedAt: new Date().toISOString(), snapshot: snapshot.retrievedAt, samples };
await writeFile(new URL('../public/data/world-bank/verification-samples.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(`PASS ${samples.length} official API samples: four indicators, USA/BRA/JPN, 2023/2024; values, status and footnotes match`);
