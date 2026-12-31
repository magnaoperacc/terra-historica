import { feature, merge } from 'topojson-client';
import { geoArea, geoCentroid } from 'd3-geo';
import { DATA_FILES, normalizeDataset } from './datasets.js';
import { COUNTRY_ALIASES } from './regionNames.js';

// ---------------------------------------------------------------------------
// Geometry loading + normalization into the internal region format:
//   { key, name, iso, admin, feature }
// Never hold on to live globe.gl objects — regions/features here are plain
// JSON-safe GeoJSON, cloned before handing to renderers where needed.
// ---------------------------------------------------------------------------

const cache = {};

export function decodeDataset(data) {
  return data.type === 'Topology' ? feature(data, data.objects.geography) : data;
}

async function fetchDataset(name) {
  // Offline single-file build injects window.__TH_DATA__ (gzip+base64 payloads
  // decoded at startup into plain objects).
  if (typeof window !== 'undefined' && window.__TH_DATA__ && window.__TH_DATA__[name]) {
    const data = await window.__TH_DATA__[name];
    return data;
  }
  if (!Object.hasOwn(DATA_FILES, name)) throw new Error(`Unknown dataset asset ${name}`);
  const res = await fetch(`/${DATA_FILES[name]}`);
  if (!res.ok) throw new Error(`Failed to load ${name}: HTTP ${res.status}`);
  return res.json();
}

export async function loadData(name) {
  if (!cache[name]) cache[name] = fetchDataset(name).catch(error => { delete cache[name]; throw error; });
  return cache[name];
}

export async function loadRaw(name) { return decodeDataset(await loadData(name)); }

// --- winding ----------------------------------------------------------------
// d3-geo treats rings as spherical: a ring wound the wrong way is "everything
// but the shape". If a polygon claims more than half the sphere, flip it.

function rewindRing(ring) { ring.reverse(); }

function rewindPolygon(coords) {
  const area = (rings) => geoArea({ type: 'Polygon', coordinates: rings });
  if (area([coords[0]]) > Math.PI) rewindRing(coords[0]);
  for (let i = 1; i < coords.length; i++) {
    if (area([coords[i]]) < Math.PI) rewindRing(coords[i]);
  }
}

export function rewindFeature(f) {
  const g = f.geometry;
  if (!g) return f;
  if (g.type === 'Polygon') rewindPolygon(g.coordinates);
  else if (g.type === 'MultiPolygon') g.coordinates.forEach(rewindPolygon);
  return f;
}

// --- region extraction -------------------------------------------------------

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function prop(p, ...names) {
  for (const n of names) {
    for (const k of Object.keys(p)) {
      if (k.toLowerCase() === n.toLowerCase() && p[k] != null && p[k] !== '' && p[k] !== '-99') return p[k];
    }
  }
  return null;
}

/** Convert a FeatureCollection into internal regions with stable keys. */
export function toRegions(fc, datasetId) {
  const seen = new Set();
  const regions = [];
  fc.features.forEach((f, i) => {
    if (!f.geometry || !['Polygon', 'MultiPolygon'].includes(f.geometry.type)) return;
    const p = f.properties || {};
    const name = prop(p, 'NAME', 'name', 'NAME_EN', 'admin', 'title', 'label', 'id') || `Region ${i + 1}`;
    const iso = datasetId === 'provinces'
      ? prop(p, 'iso_3166_2', 'code_hasc', 'postal', 'ISO_A3')
      : prop(p, 'ISO_A3', 'ADM0_A3', 'iso_3166_2', 'iso_a2', 'iso', 'postal');
    const admin = prop(p, 'adm1_code', 'code_hasc', 'fips', 'ADM0_A3');
    let key = datasetId === 'countries'
      ? (iso || slug(name))
      : datasetId === 'provinces'
        ? (admin || iso || slug(name))
        : (prop(p, 'id', 'ISO_A3', 'iso_3166_2', 'code') || slug(name) || `r${i}`);
    key = String(key);
    // guarantee stable, unique keys even for unnamed/duplicate features
    if (!key || seen.has(key)) key = `${key || 'r'}_${i}`;
    seen.add(key);
    rewindFeature(f);
    const known = datasetId === 'countries' ? COUNTRY_ALIASES.get(key) : null;
    regions.push({
      key, name: String(name), iso: iso ? String(iso) : '', admin: admin ? String(admin) : '', feature: f,
      // Only the importer reads these: other names for the region, and the
      // country a subdivision belongs to.
      aliases: [...new Set([p.NAME_EN, p.ADMIN, p.name_en, ...(known?.names || [])])].filter((other) => other && other !== name),
      alias_codes: known ? [known.code] : [],
      country: datasetId === 'provinces' ? p.adm0_a3 || '' : ''
    });
  });
  return regions;
}

/** Load a registered political dataset. */
export async function loadRegions(detail) {
  const id = normalizeDataset(detail);
  return toRegions(await loadRaw(id), id);
}

/** Present-day land as one geometry, with no country lines in it. */
export async function loadLand() {
  const topology = await loadData('countries');
  return rewindFeature({ type: 'Feature', properties: {}, geometry: merge(topology, topology.objects.geography.geometries) }).geometry;
}

/** The country a subdivision belongs to, or null for a region that is a country. */
export function parentCountry(region) {
  const p = region.feature?.properties;
  return p?.adm0_a3 ? { key: p.adm0_a3, name: p.admin, feature: { properties: { ADMIN: p.admin } } } : null;
}

/** "State · United States of America"; some subdivisions have no recorded type. */
export function subdivisionLabel(region) {
  const country = parentCountry(region);
  return country ? [region.feature.properties.type_en, country.name].filter(Boolean).join(' · ') : '';
}

export function regionCentroid(region) {
  return geoCentroid(region.feature); // [lng, lat]
}

const ringArea = (ring) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
};

/**
 * Where to put a label: the planar centroid of the feature's largest single
 * polygon. Deliberately not geoCentroid — that is spherical and averages every
 * piece, so Alaska drags the United States' label into the Pacific, and it is
 * far too slow to run over 4,596 provinces on every frame.
 */
export function labelPoint(feature) {
  const g = feature.geometry;
  if (!g) return null;
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let best = null, bestArea = -1;
  for (const polygon of polygons) {
    const area = Math.abs(ringArea(polygon[0]));
    if (area > bestArea) { bestArea = area; best = polygon[0]; }
  }
  if (!best) return null;
  const area = ringArea(best);
  if (!area) {
    const n = best.length;
    return [best.reduce((t, p) => t + p[0], 0) / n, best.reduce((t, p) => t + p[1], 0) / n];
  }
  let x = 0, y = 0;
  for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
    const cross = best[j][0] * best[i][1] - best[i][0] * best[j][1];
    x += (best[j][0] + best[i][0]) * cross;
    y += (best[j][1] + best[i][1]) * cross;
  }
  return [x / (6 * area), y / (6 * area)];
}

/**
 * The codes worth showing beside a region's name, deduplicated.
 *
 * A country's `iso` and `admin` are both read from the same Natural Earth
 * property in practice — ISO_A3 and ADM0_A3 are the same three letters — so
 * printing both gave every country a label like "USA · USA".
 */
export function regionCodes(region) {
  const seen = new Set();
  const codes = [];
  for (const code of [region.iso, region.admin]) {
    const text = (code || '').trim();
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    codes.push(text);
  }
  return codes.length ? codes : [region.key];
}

/** Search regions by name / ISO / admin code. */
export function searchRegions(regions, q) {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const starts = [], contains = [];
  for (const r of regions) {
    const name = r.name.toLowerCase(), iso = r.iso.toLowerCase(), adm = r.admin.toLowerCase();
    if (name.startsWith(s) || iso === s || adm === s) starts.push(r);
    else if (name.includes(s) || iso.includes(s) || adm.includes(s)) contains.push(r);
    if (starts.length > 8) break;
  }
  return [...starts, ...contains].slice(0, 8);
}
