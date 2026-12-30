import { indicatorSeries } from './worldBank.js';

// Index once per snapshot, never scan all observations when the pointer moves.
const indexes = new WeakMap();
export function countryInsightIndex(snapshot) {
  if (indexes.has(snapshot)) return indexes.get(snapshot);
  const result = Object.values(snapshot.indicators).map(indicator => {
    const series = indicatorSeries(indicator);
    const ranks = {};
    for (const year of series.years) {
      const rows = Object.entries(series.values).filter(([, values]) => values[year] != null)
        .map(([key, values]) => ({ key, value: Number(values[year]) })).sort((a, b) => b.value - a.value);
      let rank = 0;
      ranks[year] = Object.fromEntries(rows.map((row, i) => {
        if (!i || row.value !== rows[i - 1].value) rank = i + 1;
        return [row.key, { rank, total: rows.length }];
      }));
    }
    return { ...indicator, values: series.values, ranks };
  });
  indexes.set(snapshot, result);
  return result;
}
export function countryObservation(indicator, key) {
  const values = indicator.values[key] || {};
  const year = indicator.years.findLast(year => values[year] != null);
  return { values, year, value: year ? values[year] : null, ...indicator.ranks[year]?.[key] };
}
