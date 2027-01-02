import { normalizeDerived } from './timeline.js';
import { normalizePoints } from './points.js';
import { DESTINATIONS, withKnownDetail } from './workspace.js';
import { clampAtlasYear, normalizeAtlasView } from './atlas/model.js';
// ---------------------------------------------------------------------------
// The form a map takes behind a share link and inside an exported map:
// JSON → gzip → base64url.
// Uses native CompressionStream/DecompressionStream (no library needed).
// ---------------------------------------------------------------------------

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function gzip(bytes) { return pipe(bytes, new CompressionStream('gzip')); }
const MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024;
export async function gunzip(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_DECOMPRESSED_BYTES) {
        await reader.cancel();
        throw new RangeError('the link exceeds the 32 MB decompressed size limit');
      }
      chunks.push(value);
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  } catch (error) {
    if (error instanceof RangeError) throw error;
    throw new Error('the link is damaged — it may have been cut short when it was copied');
  } finally {
    reader.releaseLock();
  }
}

const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
const plainObject = (value) => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

const SOURCE_LINKS = ['url', 'termsUrl', 'apiUrl', 'licenseUrl'];
/** A map may come from anyone, and its source links are there to be clicked: `javascript:` must not run. */
function isWebAddress(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

/** Remove unsafe keys and source links throughout both imported projects and decoded links. */
export function sanitizePayload(payload) {
  if (!plainObject(payload)) throw new Error('The project must be an object.');
  const requireObject = (value, label) => {
    if (value !== undefined && !plainObject(value)) throw new Error(`${label} must be an object.`);
  };
  requireObject(payload.data, 'Region data');
  requireObject(payload.timeline, 'Timeline');
  requireObject(payload.timeline?.values, 'Timeline values');
  requireObject(payload.timeline?.series, 'Timeline series');
  for (const entry of Object.values(payload.timeline?.series || {})) {
    requireObject(entry, 'Timeline series entry');
    requireObject(entry?.values, 'Timeline series values');
  }
  function clean(value, depth = 0) {
    if (depth > 100) throw new Error('The project is nested too deeply.');
    if (Array.isArray(value)) return value.map((entry) => clean(entry, depth + 1));
    if (!plainObject(value)) return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !forbiddenKeys.has(key))
      .map(([key, entry]) => [key, clean(entry, depth + 1)]));
  }
  let safe = clean(payload);
  if (safe.detail !== undefined) safe = withKnownDetail(safe);
  if (safe.atlasYear !== undefined) safe.atlasYear = clampAtlasYear(safe.atlasYear);
  if (safe.atlasView !== undefined) safe.atlasView = normalizeAtlasView(safe.atlasView);
  const source = (value) => plainObject(value) && typeof value.kind === 'string'
    ? { ...Object.fromEntries(Object.entries(value).filter(([key, entry]) => !SOURCE_LINKS.includes(key) || isWebAddress(entry))), kind: value.kind, name: typeof value.name === 'string' ? value.name : '' } : null;
  safe.sources = {
    data: source(safe.sources?.data),
    series: Object.fromEntries(Object.entries(plainObject(safe.sources?.series) ? safe.sources.series : {})
      .map(([key, value]) => [key, source(value)]).filter(([, value]) => value))
  };
  safe.points = normalizePoints(safe.points);
  safe.derived = normalizeDerived(safe.derived);
  safe.data = Object.fromEntries(Object.entries(safe.data || {}).filter(([, entry]) => plainObject(entry))
    .map(([key, entry]) => [key, {
      ...entry,
      fields: (Array.isArray(entry.fields) ? entry.fields : []).filter(plainObject)
        .map((field) => ({ k: String(field.k ?? ''), v: String(field.v ?? '') }))
    }]));
  if (plainObject(safe.workspaceScenes)) {
    safe.workspaceScenes = Object.fromEntries(Object.entries(safe.workspaceScenes)
      .filter(([key, scene]) => DESTINATIONS.includes(key) && plainObject(scene))
      .map(([key, scene]) => {
        const { workspaceScenes, ...kept } = sanitizePayload({ ...scene, workspaceScenes: undefined });
        return [key, kept];
      }));
  } else delete safe.workspaceScenes;
  return safe;
}

export function toBase64Url(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s) {
  // Base64URL alphabet is [A-Za-z0-9_-]; do NOT strip any of those characters.
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function encodeState(s, { viewOnly = false, meta = null, interactiveTimeline = true } = {}) {
  const payload = {
    v: 1,
    // Absent on every link made before view-only existed, so those keep
    // decoding as ordinary editable projects.
    viewOnly: viewOnly || undefined,
    meta: meta && Object.values(meta).some(Boolean) ? meta : undefined,
    data: s.data,
    destination: s.destination,
    ...(s.destination === 'history' ? { atlasYear: s.atlasYear, atlasView: s.atlasView } : {}),
    atlas: s.atlas || undefined,
    sources: s.sources,
    points: s.points?.length ? s.points : undefined,
    derived: s.derived?.length ? s.derived : undefined,
    timeline: s.timeline,
    // The year the sharer was looking at. Absent on older links, where it
    // decodes as 0 — exactly the frame those links have always opened on.
    frameIndex: s.frameIndex || undefined,
    // Only ever written to *withhold* the controls. Absent means interactive,
    // which is what every link made before this option existed already was.
    staticTimeline: interactiveTimeline ? undefined : true,
    choropleth: s.choropleth,
    projection: s.projection,
    theme: s.theme,
    themePreference: s.themePreference,
    layers: s.layers,
    mapColors: s.mapColors,
    detail: s.detail,
    view: s.view,
    rotationsPerMinute: s.rotationsPerMinute || undefined,
    // Also written in the old shape so a link opened by an older build still
    // spins at roughly the rate it was shared at.
    autoRotate: s.rotationsPerMinute > 0 || undefined,
    rotateSpeed: s.rotationsPerMinute > 0
      ? (s.rotationsPerMinute > 1 ? 'fast' : s.rotationsPerMinute < 0.4 ? 'slow' : 'normal')
      : undefined,
    // Also absent on older links, and an unknown key to older readers, so the
    // payload version stays at 1 in both directions.
    focus: s.focus || undefined
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return toBase64Url(await gzip(bytes));
}

export async function decodeState(encoded) {
  const bytes = fromBase64Url(encoded.trim());
  const json = new TextDecoder().decode(await gunzip(bytes));
  let payload;
  try {
    payload = JSON.parse(json);
  } catch {
    throw new Error('the link is incomplete or was truncated in transit');
  }
  if (!payload || typeof payload !== 'object') throw new Error('the link does not contain a visualization');
  if (payload.v !== 1) {
    throw new Error(`this link was made by a newer version of Terra Historica (format ${payload.v})`);
  }
  return sanitizePayload(payload);
}
