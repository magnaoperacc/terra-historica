// ---------------------------------------------------------------------------
// The historical atlas's rules: what a polity is in a given year, and how each
// lens colors it. Pure functions, shared by both views, the legend, the
// inspector and the exporters.
//
// Colors here are data: each one means a form of state, an empire or a size.
// ---------------------------------------------------------------------------

import { PALETTES } from '../palette.js';

export const ATLAS_START = 0;
export const ATLAS_END = 2026;
/** The border source ends here; later years hold its last map. */
export const SOURCE_END = 2024;
export const DEFAULT_ATLAS_YEAR = 1400;

export const formatAtlasYear = year => (Number(year) === 0 ? '0 AD' : String(year));
export const clampAtlasYear = value => {
  const year = Math.round(Number(value));
  return Number.isFinite(year) ? Math.max(ATLAS_START, Math.min(ATLAS_END, year)) : DEFAULT_ATLAS_YEAR;
};

/** Timeline year box: invalid text stays put; a number is clamped to the atlas. */
export function commitAtlasYear(text, lastYear) {
  const trimmed = String(text ?? '').trim().replace(/\s*AD$/i, '');
  if (!/^-?\d+$/.test(trimmed)) return lastYear;
  return clampAtlasYear(Number(trimmed));
}

// Playback is stored as seconds per year, matching share links and projects.
// The control shows years per second. Old dropdown presets keep their labels.
export const ATLAS_SPEED_MIN_YPS = 0.5;
export const ATLAS_SPEED_MAX_YPS = 50;
export const ATLAS_SPEED_STEP = 0.5;
const LEGACY_ATLAS_SPEED_LABELS = new Map([[1, '1'], [0.5, '2'], [0.22, '4.5'], [0.09, '11']]);
const MIN_SECONDS_PER_YEAR = 1 / ATLAS_SPEED_MAX_YPS; // 0.02; older links could go down to 0.05
const MAX_SECONDS_PER_YEAR = 60; // older links could be slower than the new 0.5 years/s floor

export const yearsPerSecondFromSpeed = speed => 1 / speed;
export const secondsPerYearFromYears = yearsPerSecond => 1 / yearsPerSecond;

export function formatAtlasSpeed(speed) {
  if (LEGACY_ATLAS_SPEED_LABELS.has(speed)) return LEGACY_ATLAS_SPEED_LABELS.get(speed);
  const yps = yearsPerSecondFromSpeed(speed);
  if (!Number.isFinite(yps) || yps <= 0) return formatAtlasSpeed(0.22);
  return String(Math.round(yps * 100) / 100);
}

export function normalizeAtlasSpeed(speed) {
  const n = Number(speed);
  return Number.isFinite(n) && n >= MIN_SECONDS_PER_YEAR && n <= MAX_SECONDS_PER_YEAR ? n : 0.22;
}

/** Empty, NaN and negative typing revert; any other number is clamped to the control. */
export function commitAtlasSpeed(text, lastSpeed) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed || trimmed === formatAtlasSpeed(lastSpeed)) return lastSpeed;
  const years = Number(trimmed);
  if (!Number.isFinite(years) || years < 0) return lastSpeed;
  return secondsPerYearFromYears(Math.max(ATLAS_SPEED_MIN_YPS, Math.min(ATLAS_SPEED_MAX_YPS, years)));
}

/** era tuple: [from, to, name, category, form of state, ruler, empire it belonged to] */
export const ERA = { from: 0, to: 1, name: 2, category: 3, form: 4, ruler: 5, bloc: 6 };

export const FORMS = {
  empire: { label: 'Empire or caliphate', dark: '#7e57c2', light: '#724bb6' },
  monarchy: { label: 'Kingdom or principality', dark: '#5c7fd6', light: '#4a6cc4' },
  republic: { label: 'Republic or modern state', dark: '#2b93be', light: '#2580a8' },
  party: { label: 'One-party or military state', dark: '#c84343', light: '#bd3a3a' },
  colony: { label: 'Colony, territory or dependency', dark: '#3d8b78', light: '#388370' },
  league: { label: 'League or confederation', dark: '#d49b2a', light: '#c0861a' },
  church: { label: 'Religious state', dark: '#b8659b', light: '#a6558a' },
  faction: { label: 'Rival or rebel government', dark: '#a8673c', light: '#99592f' },
  other: { label: 'People, culture or unclassified', dark: '#5a718a', light: '#697d94' }
};

// Rulers and empires that keep one recognisable color through time. Each is
// far enough from the rest to tell apart where two of them meet.
const EMPIRES = [
  ['British Empire', '#d9386a', /british|united kingdom|great britain|^(kingdom of )?england/i],
  ['Spanish Empire', '#e0b419', /spain|spanish|castil/i],
  ['French colonial empire', '#2b5ce0', /france|french|frankish/i],
  ['Portuguese Empire', '#198a5b', /portug/i],
  ['Russia and the USSR', '#b82828', /russia|soviet|ussr|muscov|moscow/i],
  ['Ottoman Empire', '#1ed2c6', /ottoman/i],
  ['Chinese dynasties', '#c9822b', /china|chinese|\b(han|tang|song|yuan|ming|qing|sui|xin|western jin|eastern jin) (dynasty|empire)|great (ming|qing|yuan)|^(ming|qing|tang|yuan|sui)\b/i],
  ['Dutch Empire', '#ff7a1a', /netherlands|dutch/i],
  ['Austria and the Habsburgs', '#7244d4', /austria|habsburg/i],
  ['Germany', '#4b5a6b', /german|prussia/i],
  ['United States', '#1b88c9', /united states/i],
  ['Japan', '#b838b5', /japan|shogunate/i],
  ['Belgium', '#9ea81e', /belgi/i],
  ['Italy', '#4ed266', /ital(y|ian)/i],
  ['Denmark', '#8a6696', /denmark|danish|kalmar/i],
  ['Mongol states', '#8a5a3c', /mongol|timurid|golden horde|ilkhanate|chagatai|chaghadaid/i],
  ['Rome and Byzantium', '#8a2a72', /\broman empire|byzantin|^roman/i],
  ['Caliphates', '#66aeea', /caliphate/i],
  ['Persian empires', '#d2a2de', /parthia|sas+an|safavid|achaemenid|persia/i],
  ['Indian empires', '#eaa28a', /gupta|kushan|mughal|maurya|chola|delhi sultanate|maratha/i],
  ['Sweden', '#967eea', /swed/i],
  ['Venice', '#5aa296', /veni(ce|tian)/i]
].map(([name, color, pattern]) => ({ name, color, pattern }));
/** The colors states are told apart by. color_atlas.mjs hands them out so that no neighbors match. */
export const HUES = EMPIRES.map(e => e.color);
const HOLY = /holy roman/i;
export const OTHER = 'Other states';
const SINGLE = 'single';

/** The named empire a state is or answers to, or null. */
export function empireOf(name) {
  if (!name || HOLY.test(name)) return null;
  return EMPIRES.find(e => e.pattern.test(name)) || null;
}

export const AREA_BUCKETS = [
  { key: 'a1', label: 'Under 10,000 km²', max: 1e4, color: '#344e6c' },
  { key: 'a2', label: '10,000 – 100,000 km²', max: 1e5, color: '#2d6d8a' },
  { key: 'a3', label: '100,000 – 500,000 km²', max: 5e5, color: '#2e8b88' },
  { key: 'a4', label: '500,000 – 2 million km²', max: 2e6, color: '#6aa35b' },
  { key: 'a5', label: '2 – 8 million km²', max: 8e6, color: '#d49b35' },
  { key: 'a6', label: 'Over 8 million km²', max: Infinity, color: '#cf4d48' }
];
export const areaBucket = km2 => AREA_BUCKETS.find(b => km2 < b.max);

const CORE = { key: 'core', label: 'States', color: '#347fc4' };
const COLONY = { key: 'colony', label: 'Colonies, territories and dependencies', color: '#d99436' };

export const ATLAS_LENSES = [
  { id: 'form', label: 'Form of state' },
  { id: 'empire_colonies', label: 'Empires & colonies (shaded)' },
  { id: 'empire', label: 'Major empires' },
  { id: 'core_colony', label: 'States vs. colonies' },
  { id: 'area', label: 'Territory size' },
  { id: 'distinct', label: 'Distinct color per polity' },
  { id: 'blank', label: 'Blank map (borders only)' }
];
/** How land a polity owns is drawn. Stored as two flags, so older links still read. */
export const TERRITORY_MODES = [
  { id: 'lighter', label: 'Lighter shade of the owner', colonies: true, merge: false },
  { id: 'merged', label: 'Merged into the owner', colonies: true, merge: true },
  { id: 'separate', label: 'As polities of their own', colonies: false, merge: false }
];
export const territoryMode = view => TERRITORY_MODES.find(m => m.merge === view.merge && (m.merge || m.colonies === view.colonies));
/** Merging would leave nothing to compare in the states and colonies lens. */
export const mergesTerritories = view => view.merge && view.lens !== 'core_colony';
export const DEFAULT_ATLAS_VIEW = Object.freeze({ lens: 'form', seed: 1, colonies: true, merge: false, shifts: false, labels: true, filter: null, speed: 0.22 });

export function normalizeAtlasView(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    lens: ATLAS_LENSES.some(l => l.id === v.lens) ? v.lens : DEFAULT_ATLAS_VIEW.lens,
    seed: Number.isInteger(v.seed) && v.seed > 0 && v.seed < 10000 ? v.seed : 1,
    colonies: v.colonies !== false,
    merge: v.merge === true,
    shifts: v.shifts === true,
    labels: v.labels !== false,
    filter: typeof v.filter === 'string' && v.filter ? v.filter : null,
    speed: normalizeAtlasSpeed(v.speed) // seconds per year; old presets stay valid
  };
}

/** What shares one color: a nation and all it holds, else one polity. */
export const colorKey = (nation, entityId) => (nation ? `nation:${nation}` : entityId);

// --- color ------------------------------------------------------------------

const rgb = hex => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hex = parts => `#${parts.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
function hsl(h, s, l) {
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return hex([f(0), f(8), f(4)]);
}
/** How much lighter a dependency is drawn. Neighbors under one owner take different steps. */
export const COLONY_SHADES = [0.38, 0.2, 0.52];
/** A dependency keeps its group's hue, lighter. */
export const colonyShade = (color, step = 0) => hex(rgb(color).map(v => v + (255 - v) * COLONY_SHADES[step]));
/** A seed's shuffle of the hues. Shuffling keeps different slots different. */
const shuffles = new Map([[1, HUES]]);
function huesFor(seed) {
  let hues = shuffles.get(seed);
  if (hues) return hues;
  hues = [...HUES];
  let h = (seed * 1013904223) >>> 0;
  for (let i = hues.length - 1; i > 0; i--) {
    h = (Math.imul(h ^ (h >>> 15), 2246822507) + 0x6d2b79f5) >>> 0;
    const j = h % (i + 1);
    [hues[i], hues[j]] = [hues[j], hues[i]];
  }
  shuffles.set(seed, hues);
  return hues;
}

// --- one polity, one year ----------------------------------------------------

export function entityEra(entity, year) {
  const { eras } = entity;
  return eras.find(era => year >= era[0] && year <= era[1]) || (year < eras[0][0] ? eras[0] : eras.filter(era => era[0] <= year).at(-1));
}
export const isColonyEra = era => era[ERA.category] === 'colony';

export function atlasStyle(region, view, theme, palette) {
  const { era, entityId, area } = region.atlas;
  const colony = isColonyEra(era);
  const shade = (color, step) => (view.colonies && colony ? colonyShade(color, step) : color);
  switch (view.lens) {
    case 'blank': return { color: (palette || PALETTES[theme]).land, group: 'blank', colony };
    case 'core_colony': { const g = colony ? COLONY : CORE; return { color: g.color, group: g.key, colony }; }
    case 'area': { const b = areaBucket(area); return { color: b.color, group: b.key, colony }; }
    case 'distinct': {
      // A possession is colored from its owner, and a country keeps its color
      // when its government changes. Empires start from their usual color.
      const { nation, owner, holds, slot, ownSlot, step } = region.atlas;
      const own = !view.colonies && colony;
      const base = huesFor(view.seed)[own ? ownSlot : slot];
      const group = owner || (nation && colony ? `nation:${nation}` : holds ? entityId : SINGLE);
      return { color: shade(base, step), base, group: view.colonies ? group : SINGLE, label: group === SINGLE ? undefined : region.atlas.ownerName || (colony ? nation : era[ERA.name]), colony };
    }
    case 'empire':
    case 'empire_colonies': {
      const empire = empireOf(era[ERA.ruler]) || empireOf(era[ERA.name]) || empireOf(era[ERA.bloc]);
      const shaded = view.lens === 'empire_colonies';
      const group = empire?.name || OTHER;
      const hues = huesFor(shaded ? view.seed : 1);
      const base = empire ? hues[HUES.indexOf(empire.color)] : shaded ? hues[region.atlas.slot] : '#4f6680';
      return { color: colony && (shaded || view.colonies) ? colonyShade(base, shaded ? region.atlas.step : 0) : base, base, group, colony };
    }
    default: {
      const key = FORMS[era[ERA.category]] ? era[ERA.category] : 'other';
      return { color: FORMS[key][theme === 'light' ? 'light' : 'dark'], group: key, colony };
    }
  }
}

/** Legend rows for one year: how many polities, and what share of mapped area. */
export function atlasLegendRows(regions, styles, view, theme) {
  const groups = new Map();
  let total = 0, colonies = 0;
  regions.forEach((region, i) => {
    const { group, colony, base, label } = styles[i], { area } = region.atlas;
    const g = groups.get(group) || { count: 0, area: 0, colony: false, base, label };
    g.count++; g.area += area; g.colony ||= colony;
    groups.set(group, g);
    total += area; if (colony) colonies++;
  });
  const row = (key, label, color, extra) => {
    const g = groups.get(key);
    return g && { key, label, color, count: g.count, share: total ? g.area / total : 0, ...extra };
  };
  const plain = label => [{ key: view.lens, label, color: '#888888', count: regions.length, share: 1, swatchless: true }];
  const rows = {
    blank: () => plain('Borders only'),
    distinct: () => (groups.size === 1 && groups.has(SINGLE) ? plain('One color per polity') : [...groups].map(([key, g]) => (key === SINGLE
      ? row(key, 'States without territories', '#888888', { multiColor: true })
      : row(key, g.label, g.base, g.colony ? { colonyColor: colonyShade(g.base) } : {})))
      .sort((a, b) => (a.key === SINGLE) - (b.key === SINGLE) || b.share - a.share)),
    core_colony: () => [CORE, COLONY].map(b => row(b.key, b.label, b.color)),
    area: () => AREA_BUCKETS.map(b => row(b.key, b.label, b.color)),
    form: () => Object.entries(FORMS).map(([key, f]) => row(key, f.label, theme === 'light' ? f.light : f.dark)),
    empire: () => empires(false),
    empire_colonies: () => empires(true)
  };
  function empires(shaded) {
    return [...groups].map(([key, g]) => row(key, key, g.base, key === OTHER && shaded ? { multiColor: true }
      : g.colony && (shaded || view.colonies) && key !== OTHER ? { colonyColor: colonyShade(g.base) } : {}))
      .sort((a, b) => (a.key === OTHER) - (b.key === OTHER) || b.share - a.share);
  }
  return { title: ATLAS_LENSES.find(l => l.id === view.lens).label, rows: rows[view.lens]().filter(Boolean), polities: regions.length, colonies };
}
