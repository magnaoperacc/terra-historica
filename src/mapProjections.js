import { geoEqualEarth, geoEquirectangular, geoMercator, geoNaturalEarth1, geoPath } from 'd3-geo';
import { geoMollweide, geoRobinson, geoWinkel3, geoVanDerGrinten } from 'd3-geo-projection';

export const PROJECTIONS = {
  equirectangular: { label: 'Equirectangular', make: geoEquirectangular },
  mercator: { label: 'Mercator', make: geoMercator },
  naturalEarth: { label: 'Natural Earth', make: geoNaturalEarth1 },
  robinson: { label: 'Robinson', make: geoRobinson },
  winkel3: { label: 'Winkel Tripel', make: geoWinkel3 },
  vanDerGrinten: { label: 'Van der Grinten', make: geoVanDerGrinten },
  equalEarth: { label: 'Equal Earth', make: geoEqualEarth },
  mollweide: { label: 'Mollweide', make: geoMollweide }
};
export const SPHERE = { type: 'Sphere' };
// Nominal surface area of the spherical Earth used for a global pixel budget.
export const EARTH_KM2 = 4 * Math.PI * 6371.0088 ** 2;
export function qualityValue(value) { return Math.max(1, Math.min(1000, Number(value) || 20)); }
export function exportProjection(id, km2PerPixel = 20, centralMeridian = 0) {
  const quality = qualityValue(km2PerPixel);
  const projection = (PROJECTIONS[id] || PROJECTIONS.naturalEarth).make()
    .rotate([-centralMeridian, 0]).scale(150).translate([0, 0]);
  const path = geoPath(projection);
  // Refine after rescaling because adaptive curve sampling changes with scale.
  projection.precision(0.05 + (quality-1)/999 * 0.95);
  for(let i=0;i<3;i++) projection.scale(projection.scale()*Math.sqrt(EARTH_KM2/quality/path.area(SPHERE)));
  const [[x0,y0],[x1,y1]]=path.bounds(SPHERE);
  const width=Math.ceil(x1-x0),height=Math.ceil(y1-y0);
  projection.translate([-x0,-y0]);
  return { projection, width, height, quality };
}

// Dataset polygons close at ±180° for GeoJSON. Those closure edges are not
// political borders or coastlines, so no outline may draw them: on the globe
// they cut Chukotka in two, and in a recentred export they move into Russia
// with the seam. The poles close the same way, along a line of zero length.
const isClosure=(a,b)=>
  (Math.abs(Math.abs(a[0])-180)<1e-5 && Math.abs(Math.abs(b[0])-180)<1e-5) ||
  (Math.abs(a[1])>89.9999 && Math.abs(b[1])>89.9999);

const polygonsOf=(g)=>g?.type==='MultiPolygon' ? g.coordinates : g?.type==='Polygon' ? [g.coordinates] : [];

function borderLines(geometry) {
  const lines=[];
  for(const polygon of polygonsOf(geometry)) for(const ring of polygon) {
    let line=[];
    for(let i=1;i<ring.length;i++) {
      const a=ring[i-1],b=ring[i];
      if(isClosure(a,b)) {if(line.length>1) lines.push(line);line=[];}
      else {if(!line.length) line.push(a);line.push(b);}
    }
    if(line.length>1) lines.push(line);
  }
  return lines;
}

/**
 * The part of a region's geometry worth stroking. Nearly every region never
 * touches the cut and comes back as the same object, so callers can reuse
 * whatever they already derived from it.
 */
export function outlineGeometry(geometry) {
  const cut=polygonsOf(geometry).some(polygon=>polygon.some(ring=>ring.some((b,i)=>i>0 && isClosure(ring[i-1],b))));
  return cut ? {type:'MultiLineString',coordinates:borderLines(geometry)} : geometry;
}

export function geographicBorders(features) {
  return {type:'MultiLineString',coordinates:features.flatMap(f=>borderLines(f.geometry))};
}
