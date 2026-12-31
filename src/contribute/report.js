import { ATLAS_END, ATLAS_START } from '../atlas/model.js';

// What a border report is. The form, the Worker and the document all use these
// rules, so a report the form accepts is one the server accepts.

export const MAX_PICTURE = 4 * 1024 * 1024;
export const MAX_REFERENCE = 8 * 1024 * 1024;
export const MAX_PROBLEM = 5000;
export const REPORT_STATUSES = ['new', 'fixed', 'dismissed'];
const MAX_STROKES = 30, MAX_POINTS = 60;

export class ReportError extends Error {}

const text = (value, limit) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, limit) : '');
const year = value => {
  const number = typeof value === 'number' ? value : /^\s*\d{1,4}\s*$/.test(value ?? '') ? Number(value) : NaN;
  return Number.isInteger(number) && number >= ATLAS_START && number <= ATLAS_END ? number : null;
};
const isPoint = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;

/** The report as it is kept, or a ReportError that says what to fix. Unknown fields are dropped. */
export function normalizeReport(input) {
  if (!input || typeof input !== 'object') throw new ReportError('The report could not be read.');
  const at = year(input.year), from = year(input.from), to = year(input.to);
  const report = {
    polity: { id: text(input.polity?.id, 200) || null, name: text(input.polity?.name, 200) },
    year: at, from, to,
    problem: text(input.problem, MAX_PROBLEM),
    source: text(input.source, 1000),
    contributor: { name: text(input.contributor?.name, 100), email: text(input.contributor?.email, 200) },
    marks: (Array.isArray(input.marks) ? input.marks : []).slice(0, MAX_STROKES)
      .map(stroke => (Array.isArray(stroke) ? stroke.filter(isPoint).slice(0, MAX_POINTS).map(point => point.map(n => Math.round(n * 1000) / 1000)) : []))
      .filter(stroke => stroke.length)
  };
  if (at === null) throw new ReportError('Capture the map first.');
  if (!report.polity.name) throw new ReportError('Say which state or territory this is about.');
  if (from === null || to === null) throw new ReportError(`Give the years as numbers from ${ATLAS_START} to ${ATLAS_END}.`);
  if (from > to) throw new ReportError('The first year is after the last year.');
  if (!report.problem) throw new ReportError('Say what is wrong with the border.');
  if (report.contributor.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(report.contributor.email)) throw new ReportError('That email address is not complete.');
  return report;
}

/** Without a map or a source there is nothing to correct the border from. */
export function needsEvidence(report, hasReference) {
  if (!hasReference && !report.source) throw new ReportError('Add a reference map, or say where the right border can be found.');
}

export const FILE_TYPES = {
  png: { mime: 'image/png', label: 'PNG image' },
  jpg: { mime: 'image/jpeg', label: 'JPEG image' },
  pdf: { mime: 'application/pdf', label: 'PDF' },
  geojson: { mime: 'application/geo+json', label: 'GeoJSON map data' }
};
export const isImage = type => type === 'png' || type === 'jpg';

const GEOJSON = ['FeatureCollection', 'Feature', 'GeometryCollection', 'Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'];

/** What a file is, by its contents and not its name: a key of FILE_TYPES, or null. */
export function fileType(bytes) {
  const starts = (...signature) => signature.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return imageSize(bytes) ? 'png' : null;
  if (starts(0xff, 0xd8, 0xff)) return imageSize(bytes) ? 'jpg' : null;
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'pdf';
  try { return GEOJSON.includes(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))?.type) ? 'geojson' : null; }
  catch { return null; }
}

/** `[width, height]` of a PNG or JPEG, or null. */
export function imageSize(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = (width, height) => (width && height ? [width, height] : null);
  if (bytes[0] === 0x89) return bytes.length > 24 ? size(view.getUint32(16), view.getUint32(20)) : null;
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return size(view.getUint16(at + 7), view.getUint16(at + 5));
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** `[west, south, east, north]` around the marks. West is greater than east where they cross 180°. */
export function markBounds(marks) {
  const points = marks.flat();
  if (!points.length) return null;
  const lngs = points.map(p => p[0]).sort((a, b) => a - b), lats = points.map(p => p[1]);
  // The box is everything but the widest gap between neighbouring longitudes.
  let west = lngs[0], east = lngs.at(-1), widest = west + 360 - east;
  for (let i = 1; i < lngs.length; i++) if (lngs[i] - lngs[i - 1] > widest) { widest = lngs[i] - lngs[i - 1]; west = lngs[i]; east = lngs[i - 1]; }
  return [west, Math.min(...lats), east, Math.max(...lats)];
}

/** A name for a report's files, such as `border-report-ottoman-empire-1400`. */
export function reportFileName(report) {
  const name = report.polity.name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60);
  return `border-report-${name || 'border'}-${report.year}`;
}
