/** Validated point data shared by imports, projects and both renderers. */
export function normalizePoints(points) {
  if (!Array.isArray(points)) return [];
  return points.flatMap((point, index) => {
    if (!point || point.lat == null || point.lng == null || String(point.lat).trim() === '' || String(point.lng).trim() === '') return [];
    const lat = Number(point.lat), lng = Number(point.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
    return [{ id: String(point.id || `point-${index}`), name: String(point.name || `Point ${index + 1}`), lat, lng,
      size: Math.max(2, Math.min(30, Number(point.size) || 5)),
      color: typeof point.color === 'string' && /^#[0-9a-f]{6}$/i.test(point.color) ? point.color : '#e76f51',
      fields: Array.isArray(point.fields) ? point.fields.filter((field) => field && typeof field === 'object').map((field) => ({ k: String(field.k ?? ''), v: String(field.v ?? '') })) : [] }];
  });
}
