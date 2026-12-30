import { parseNumeric } from './choropleth.js';

// ---------------------------------------------------------------------------
// The timeline is one wide CSV: region code down the first column, year across
// the top row. Rather than a second colouring path, the active year is folded
// into the ordinary region-data shape under `timeline.label`, so every existing
// choropleth control — ramp, scale, clamps, custom range, legend — applies to
// it unchanged. Only the year being folded in differs between frames.
// ---------------------------------------------------------------------------

export function hasTimeline(timeline) {
  return !!timeline && Array.isArray(timeline.years) && timeline.years.length > 0;
}

/** Clamp an index into the timeline's own range. */
export function clampIndex(timeline, index) {
  if (!hasTimeline(timeline)) return 0;
  const i = Number.isFinite(index) ? Math.floor(index) : 0;
  return Math.max(0, Math.min(timeline.years.length - 1, i));
}

export function yearAt(timeline, index) {
  return hasTimeline(timeline) ? timeline.years[clampIndex(timeline, index)] : null;
}

/**
 * Region data with the chosen year's values merged in as a normal field.
 * A region carrying its own manual field of the same name keeps the manual one
 * only when the timeline has nothing for it that year.
 */
export function timelineFrame(data, timeline, index, derived = []) {
  if (!hasTimeline(timeline)) return applyDerived(data, timeline, index, derived);
  const year = yearAt(timeline, index);
  const label = timeline.label || 'Value';
  const merged = { ...data };
  for (const [key, byYear] of Object.entries(timeline.values || {})) {
    const v = byYear?.[year];
    if (v == null || v === '') continue;
    const entry = merged[key] || {};
    const fields = (entry.fields || []).filter((f) => f.k !== label);
    merged[key] = { ...entry, fields: [...fields, { k: label, v }] };
  }
  // Calculations may refer to another time series. Resolve both operands at
  // this exact year; absent observations never fall back to another year.
  const operands = new Set(normalizeDerived(derived).flatMap(item => [item.a, item.b]));
  for (const label of operands) {
    const series = timeline.series?.[label];
    if (!series || label === timeline.label) continue;
    for (const [key, byYear] of Object.entries(series.values || {})) {
      const entry = merged[key] || {};
      const fields = (entry.fields || []).filter(field => field.k !== label);
      const value = byYear?.[year];
      if (value != null && value !== '') fields.push({ k: label, v: value });
      merged[key] = { ...entry, fields };
    }
  }
  return applyDerived(merged, timeline, index, derived);
}

/**
 * Minimum and maximum across *every* year. Without this the ramp would be
 * re-fitted each frame and the animation would show noise rather than change.
 */
export function timelineExtent(timeline) {
  if (!hasTimeline(timeline)) return null;
  let min = Infinity, max = -Infinity, count = 0;
  for (const byYear of Object.values(timeline.values || {})) {
    for (const year of timeline.years) {
      const n = parseNumeric(byYear?.[year]);
      if (n == null) continue;
      if (n < min) min = n;
      if (n > max) max = n;
      count++;
    }
  }
  return count ? { min, max, count } : null;
}

/** How many regions carry a value in the given year. */
export function coverageAt(timeline, index) {
  if (!hasTimeline(timeline)) return 0;
  const year = yearAt(timeline, index);
  let n = 0;
  for (const byYear of Object.values(timeline.values || {})) {
    const v = byYear?.[year];
    if (v != null && v !== '') n++;
  }
  return n;
}

/**
 * The fields the on-map switch may offer.
 *
 * Empty in two cases, and the switch hides itself in both. A timeline owns the
 * choice of measure — it is picked in the dock, beside the controls that play
 * it — so offering it here as well listed a timeline's placeholder name next to
 * a real column and read as a bug. And a single field is not a choice.
 */
export function switchableFields(fields, timeline) {
  if (hasTimeline(timeline)) return [];
  const usable = (fields || []).filter((f) => f && f.field && f.coverage > 0);
  return usable.length > 1 ? usable : [];
}

/** Safe, explicit arithmetic; missing values and division by zero stay absent. */
export function normalizeDerived(definitions) {
  if (!Array.isArray(definitions)) return [];
  return definitions.filter((item) => item && typeof item.name === 'string' && item.name.trim()
    && typeof item.a === 'string' && ['ratio', 'difference', 'percent', 'yoy'].includes(item.op))
    .map((item) => ({ name: item.name.trim(), a: item.a, b: String(item.b || ''), op: item.op }));
}
function applyDerived(data, timeline, index, definitions) {
  const derived = normalizeDerived(definitions);
  if (!derived.length) return data;
  const year = yearAt(timeline, index);
  const result = {};
  for (const [key, entry] of Object.entries(data)) {
    const fields = [...(entry.fields || [])];
    for (const definition of derived) {
      const value = (name) => parseNumeric(fields.find((field) => field.k === name)?.v);
      const a = value(definition.a), b = value(definition.b);
      let v = null;
      if (definition.op === 'yoy' && year !== null) {
        const source = definition.a === timeline?.label ? timeline : timeline?.series?.[definition.a];
        const current = parseNumeric(source?.values?.[key]?.[year]);
        const previous = parseNumeric(source?.values?.[key]?.[String(Number(year) - 1)]);
        if (current !== null && previous !== null) v = current - previous;
      } else if (a !== null && b !== null) {
        if (definition.op === 'difference') v = a - b;
        else if (b !== 0) v = definition.op === 'percent' ? a / b * 100 : a / b;
      }
      const old = fields.findIndex((field) => field.k === definition.name);
      if (old >= 0) fields.splice(old, 1);
      if (v !== null && Number.isFinite(v)) fields.push({ k: definition.name, v: String(v) });
    }
    result[key] = { ...entry, fields };
  }
  return result;
}
