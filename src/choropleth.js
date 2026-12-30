import { scaleDiverging, scaleQuantile, scaleSequential, scaleSequentialLog } from 'd3-scale';
import { interpolateRgb } from 'd3-interpolate';
import {
  interpolateBlues,
  interpolateViridis,
  interpolateYlOrRd,
  interpolateRdBu,
  interpolatePiYG,
  interpolateSpectral,
  schemeTableau10
} from 'd3-scale-chromatic';

export const RAMPS = {
  categories: { label: 'Category colors', kind: 'categorical' },
  blues: { label: 'Blues', kind: 'sequential', fn: interpolateBlues },
  viridis: { label: 'Viridis', kind: 'sequential', fn: interpolateViridis },
  warm: { label: 'Warm', kind: 'sequential', fn: interpolateYlOrRd },
  redBlue: { label: 'Red ↔ Blue', kind: 'diverging', fn: interpolateRdBu },
  pinkGreen: { label: 'Pink ↔ Green', kind: 'diverging', fn: interpolatePiYG },
  spectral: { label: 'Spectral', kind: 'diverging', fn: interpolateSpectral },
  // Two or three colors chosen in the panel, stretched across the field's own
  // minimum and maximum. `fn` is built per render from choropleth.customColors.
  custom: { label: 'Custom range…', kind: 'custom', custom: true }
};

export const DEFAULT_CUSTOM_COLORS = { low: '#eef3fb', mid: '', high: '#12508f' };

/**
 * Interpolator for a user-picked range. With a midpoint color the ramp behaves
 * as diverging (the midpoint control applies); with two colors it is a plain
 * sequential blend from the minimum to the maximum.
 */
export function customRamp(colors = DEFAULT_CUSTOM_COLORS) {
  const low = colors.low || DEFAULT_CUSTOM_COLORS.low;
  const high = colors.high || DEFAULT_CUSTOM_COLORS.high;
  const mid = colors.mid || '';
  if (!mid) return { kind: 'sequential', fn: interpolateRgb(low, high) };
  const lower = interpolateRgb(low, mid);
  const upper = interpolateRgb(mid, high);
  return { kind: 'diverging', fn: (t) => (t <= 0.5 ? lower(t * 2) : upper((t - 0.5) * 2)) };
}

const MULTIPLIERS = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };

/** Parse numbers such as "$1.2T", "18.4%", "(3,200)", and "42 million". */
export function parseNumeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  let s = String(value).trim();
  if (!s || /^(?:n\/?a|null|none|—|-)$/i.test(s)) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[,$€£¥₹%]/g, '').trim();
  const word = s.match(/\s*(thousand|million|billion|trillion)\s*$/i);
  const suffix = s.match(/\s*([kmbt])\s*$/i);
  let multiplier = 1;
  if (word) {
    multiplier = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 }[word[1].toLowerCase()];
    s = s.slice(0, word.index).trim();
  } else if (suffix) {
    multiplier = MULTIPLIERS[suffix[1].toLowerCase()];
    s = s.slice(0, suffix.index).trim();
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s) * multiplier * (negative ? -1 : 1);
  return Number.isFinite(n) ? n : null;
}

function fieldValues(data) {
  const fields = new Map();
  for (const entry of Object.values(data || {})) {
    for (const f of entry?.fields || []) {
      const name = String(f.k ?? '').trim();
      const value = String(f.v ?? '').trim();
      if (!name || !value) continue;
      if (!fields.has(name)) fields.set(name, []);
      fields.get(name).push(value);
    }
  }
  return fields;
}

// Best-covered first, numbers before categories; otherwise the file's own order.
const byUsefulness = (a, b) => b.coverage - a.coverage || (b.kind === 'numeric') - (a.kind === 'numeric');

const analysisCache = new WeakMap();
export function analyzeFields(data) {
  if (analysisCache.has(data)) return analysisCache.get(data);
  const out = [];
  for (const [field, values] of fieldValues(data)) {
    const parsed = values.map(parseNumeric);
    const numericValues = parsed.filter((v) => v != null);
    const numericRatio = numericValues.length / values.length;
    if (numericValues.length >= 2 && numericRatio >= 0.6) {
      out.push({
        field, kind: 'numeric', coverage: values.length, parseRate: numericRatio,
        values: numericValues, min: Math.min(...numericValues), max: Math.max(...numericValues)
      });
      continue;
    }
    const categories = [...new Set(values)];
    const repeated = categories.length < values.length;
    const concise = categories.length <= Math.max(12, Math.ceil(values.length * 0.75));
    if (values.length >= 2 && repeated && concise) {
      out.push({ field, kind: 'categorical', coverage: values.length, categories });
    }
  }
  out.sort(byUsefulness);
  analysisCache.set(data, out);
  return out;
}

/** Reuse unchanged field analysis while recomputing the timeline's field. */
export function analyzeFrameFields(data, label, baseFields) {
  const dynamic = Object.fromEntries(Object.entries(data).map(([key, entry]) =>
    [key, { fields: (entry.fields || []).filter((field) => field.k === label) }]));
  return [...baseFields.filter((field) => field.field !== label), ...analyzeFields(dynamic)]
    .sort(byUsefulness);
}

/**
 * The scale a new measure starts on. When one value is many times the typical
 * one, a linear ramp paints everything else the same color; a log scale does
 * not, but it needs every value to be positive.
 */
export function suggestScale(values) {
  const sorted = values.map(parseNumeric).filter((n) => n != null).sort((a, b) => a - b);
  if (sorted.length < 8 || sorted[0] <= 0) return 'linear';
  return sorted.at(-1) / sorted[Math.floor(sorted.length / 2)] >= 10 ? 'log' : 'linear';
}

export function defaultChoropleth(data, current = {}) {
  const fields = analyzeFields(data);
  const existing = fields.find((f) => f.field === current.field);
  const chosen = existing || fields.find((f) => f.kind === 'numeric') || fields[0];
  if (!chosen) return { ...current, field: '', kind: null };
  return {
    min: null,
    max: null,
    midpoint: null,
    reverse: false,
    categoryColors: {},
    customColors: DEFAULT_CUSTOM_COLORS,
    ...current,
    field: chosen.field,
    kind: chosen.kind,
    scale: existing && current.scale ? current.scale : chosen.kind === 'numeric' ? suggestScale(chosen.values) : 'linear',
    ramp: current.field === chosen.field ? (current.ramp || (chosen.kind === 'numeric' ? 'blues' : 'categories')) : (chosen.kind === 'numeric' ? 'blues' : 'categories')
  };
}

export function valueFor(entry, field) {
  return (entry?.fields || []).find((f) => f.k === field)?.v ?? null;
}

/** Every digit, grouped: 18,295,019,000,000. */
export function formatFull(n) {
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
}

/** Abbreviated for tight space: 18.3T. Groups the mantissa below 1,000. */
export function formatCompact(n) {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const short = (divisor, suffix) => `${(n / divisor).toFixed(1).replace(/\.0$/, '')}${suffix}`;
  if (a >= 1e12) return short(1e12, 'T');
  if (a >= 1e9) return short(1e9, 'B');
  if (a >= 1e6) return short(1e6, 'M');
  if (a >= 1e3) return short(1e3, 'K');
  return formatFull(n);
}

/** Compact by default; pass compact:false for the fully grouped number. */
export function formatNumber(n, { compact = true } = {}) {
  return compact ? formatCompact(n) : formatFull(n);
}

/**
 * Group a bare number for display. Anything carrying a unit — "18.4%", "$1.2T",
 * "42 million" — is already human-sized and is left exactly as the user typed
 * it, because reformatting it would silently drop the unit.
 */
/**
 * Put the user's unit in front of a displayed number.
 *
 * Applied at the display layer only — never to the stored value — so the same
 * cell still parses, sorts, and colours as the number it is. Anything that is
 * not a bare number is left alone: a cell the user typed as "18.4%" or "€1.2T"
 * already carries its own unit, and stacking a second one in front of it would
 * be wrong rather than merely redundant.
 */
const BARE_NUMBER = /^[+-]?[\d,]+(\.\d+)?\s?[KMBT]?$/;

/**
 * The unit configured for one field.
 *
 * Kept per field rather than per visualization: a dollar sign belongs to GDP,
 * not to the map, and switching the displayed measure to Population must not
 * carry it across and start labelling people as currency.
 */
export function prefixFor(choropleth, field) {
  return (choropleth?.prefixes && choropleth.prefixes[field]) || '';
}

export function withPrefix(text, prefix) {
  const unit = (prefix || '').trim();
  if (!unit) return text;
  const body = String(text ?? '').trim();
  // A bare number, or one `formatNumber` has already shortened to "1.2T".
  // Anything else — "18.4%", "€1.2T", "High" — is left exactly as it is.
  return BARE_NUMBER.test(body) ? `${unit}${body}` : String(text ?? '');
}

export function formatCell(raw, compact = false) {
  const text = String(raw ?? '').trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) return text;
  const n = Number(text);
  return Number.isFinite(n) ? formatNumber(n, { compact }) : text;
}

function reverseInterpolator(fn, reverse) {
  return reverse ? (t) => fn(1 - t) : fn;
}

/** The named ramp, or one built from the panel's custom colors. */
export function resolveRamp(choropleth = {}) {
  const named = RAMPS[choropleth.ramp] || RAMPS.blues;
  return named.custom ? customRamp(choropleth.customColors) : named;
}

export function buildColorModel(data, choropleth, palette, fields = analyzeFields(data)) {
  const meta = fields.find((f) => f.field === choropleth?.field);
  const noData = palette.noData;
  if (!meta) {
    return { active: false, fields, color: (key) => data[key]?.color || palette.land, legend: null };
  }

  if (meta.kind === 'categorical') {
    const categoryColors = choropleth.categoryColors || {};
    const assigned = new Map(meta.categories.map((c, i) => [c, categoryColors[c] || schemeTableau10[i % schemeTableau10.length]]));
    return {
      active: true,
      fields,
      meta,
      color(key) {
        const entry = data[key];
        if (entry?.color) return entry.color;
        const v = valueFor(entry, meta.field);
        return v == null || v === '' ? noData : (assigned.get(String(v)) || noData);
      },
      legend: { kind: 'categorical', title: meta.field, items: meta.categories.map((c) => ({ label: c, color: assigned.get(c) })), noData }
    };
  }

  const values = meta.values;
  let min = choropleth.min == null || choropleth.min === '' ? meta.min : Number(choropleth.min);
  let max = choropleth.max == null || choropleth.max === '' ? meta.max : Number(choropleth.max);
  if (!Number.isFinite(min)) min = meta.min;
  if (!Number.isFinite(max)) max = meta.max;
  if (min > max) [min, max] = [max, min];
  if (min === max) max = min + 1;
  const resolved = resolveRamp(choropleth);
  const ramp = resolved.kind === 'categorical' ? RAMPS.blues : resolved;
  const interpolator = reverseInterpolator(ramp.fn, !!choropleth.reverse);
  const clamped = values.map((v) => Math.max(min, Math.min(max, v)));
  let scale;
  const logScale = ramp.kind !== 'diverging' && choropleth.scale === 'log' && min > 0 && max > 0;
  let midpoint = choropleth.midpoint == null || choropleth.midpoint === '' ? (min + max) / 2 : Number(choropleth.midpoint);
  midpoint = Math.max(min, Math.min(max, Number.isFinite(midpoint) ? midpoint : (min + max) / 2));
  if (ramp.kind === 'diverging') {
    scale = scaleDiverging(interpolator).domain([min, midpoint, max]).clamp(true);
  } else if (choropleth.scale === 'quantile') {
    const colors = Array.from({ length: 7 }, (_, i) => interpolator(i / 6));
    scale = scaleQuantile().domain(clamped).range(colors);
  } else if (logScale) {
    scale = scaleSequentialLog(interpolator).domain([min, max]).clamp(true);
  } else {
    scale = scaleSequential(interpolator).domain([min, max]).clamp(true);
  }
  return {
    active: true,
    fields,
    meta,
    color(key) {
      const entry = data[key];
      if (entry?.color) return entry.color;
      const n = parseNumeric(valueFor(entry, meta.field));
      if (n == null || (choropleth.scale === 'log' && n <= 0)) return noData;
      return scale(Math.max(min, Math.min(max, n)));
    },
    legend: {
      kind: 'numeric', title: meta.field, ramp: interpolator, min, max,
      midpoint: ramp.kind === 'diverging' ? midpoint : null,
      labels: [
        withPrefix(formatNumber(min), prefixFor(choropleth, meta.field)),
        withPrefix(formatNumber(ramp.kind === 'diverging' ? midpoint : logScale ? Math.sqrt(min * max) : (min + max) / 2), prefixFor(choropleth, meta.field)),
        withPrefix(formatNumber(max), prefixFor(choropleth, meta.field))
      ],
      noData
    }
  };
}
