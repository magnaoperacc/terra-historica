import { BufferAttribute, BufferGeometry, EqualStencilFunc, Group, Mesh, MeshBasicMaterial, ReplaceStencilOp } from 'three';
import { ALT, DETAIL, RENDER_ORDER, buildLines, buildSurface } from '../globeLayers.js';

// Outlines are tessellated once per border object. Consecutive years share most
// of them, so a year change only cuts the ones that moved.
const parts = new WeakMap();
function part(border, radius) {
  if (!parts.has(border)) {
    const g = border.coordinates.length ? buildLines([border], radius, ALT.borders) : null;
    parts.set(border, g && { position: g.getAttribute('position').array, index: g.index.array });
    g?.dispose();
  }
  return parts.get(border);
}

/** Several { position, index } as one geometry. */
function joined(list) {
  const position = new Float32Array(list.reduce((n, p) => n + p.position.length, 0));
  const index = new Uint32Array(list.reduce((n, p) => n + p.index.length, 0));
  let v = 0, c = 0;
  for (const p of list) {
    position.set(p.position, v);
    for (let i = 0; i < p.index.length; i++) index[c + i] = p.index[i] + v / 3;
    v += p.position.length; c += p.index.length;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

/** Every border in one frame as a single line geometry, or null. */
export function frameBorders(frame, radius) {
  const list = frame.regions.map(r => part(r.atlas.border, radius)).filter(Boolean);
  return list.length ? joined(list) : null;
}

// How finely a territory is cut. Its outline takes the points the border lines
// do; inside, only the straightness of a triangle's edges matters.
const CUT = { densify: DETAIL.land.densify, resolution: 3 };
const KEPT = 600;

/** A polygon's points as a key: the same land in another year reads the same. */
function keyOf(rings) {
  let a = 0x811c9dc5, b = 0x9e3779b9, count = 0;
  for (const ring of rings) {
    for (const [lng, lat] of ring) {
      a = Math.imul(a ^ Math.round(lng * 1e5), 0x01000193);
      b = Math.imul(b ^ Math.round(lat * 1e5), 0x85ebca6b) + a | 0;
      count++;
    }
    a = Math.imul(a ^ ring.length, 0x01000193);
  }
  return `${count}/${a}/${b}`;
}

/** Keep a cache to its newest entries. */
function trim(map, most) {
  for (const key of map.keys()) { if (map.size <= most) return; map.delete(key); }
}

/** One territory's mesh. An empire that gains an island cuts only the island. */
function cutTerritory({ geometry: { type, coordinates } }, radius, pieces) {
  const parts = (type === 'Polygon' ? [coordinates] : coordinates).map(rings => {
    const key = keyOf(rings);
    let part = pieces.get(key);
    if (part === undefined) {
      const surface = buildSurface([{ geometry: { type: 'Polygon', coordinates: rings } }], radius, ALT.land, CUT);
      part = surface && { position: surface.geometry.getAttribute('position').array, index: surface.indices };
    }
    pieces.delete(key);
    pieces.set(key, part);
    return part;
  }).filter(Boolean);
  return parts.length ? joined(parts) : null;
}

/**
 * Territories as filled shapes over the land mesh, so an edge is as sharp up
 * close as it is from afar.
 *
 * They run a little past the shore, so the land marks the stencil and they are
 * drawn only where it did: color can never reach the sea. Order alone decides
 * what is on top, largest first, as on the 2D map; the depth buffer cannot tell
 * them from the land. Each is cut once and kept, so a new year only cuts the
 * territories that changed.
 */
export function createFills(radius) {
  const group = new Group();
  const cut = new Map(); // feature -> geometry, least recently shown first
  const pieces = new Map(); // polygon -> its points and triangles, likewise
  const shown = new Map(); // feature -> mesh
  const cap = feature => {
    let geometry = cut.get(feature);
    if (geometry === undefined) {
      geometry = cutTerritory(feature, radius, pieces);
    }
    cut.delete(feature);
    cut.set(feature, geometry);
    return geometry;
  };
  const drop = feature => {
    const mesh = shown.get(feature);
    group.remove(mesh);
    mesh.geometry.dispose(); // from the graphics card; the points stay
    mesh.material.dispose();
    shown.delete(feature);
  };
  return {
    group,
    show(regions) {
      const now = new Set(regions.map(r => r.feature));
      for (const feature of [...shown.keys()]) if (!now.has(feature)) drop(feature);
      regions.forEach(({ key, feature }, i) => {
        const geometry = cap(feature);
        if (!geometry) return;
        let mesh = shown.get(feature);
        if (!mesh) {
          mesh = new Mesh(geometry, new MeshBasicMaterial({ depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: EqualStencilFunc }));
          mesh.raycast = () => {};
          shown.set(feature, mesh);
          group.add(mesh);
        }
        mesh.userData.key = key;
        mesh.renderOrder = RENDER_ORDER.land + 0.4 * (i + 1) / (regions.length + 1);
      });
      for (const feature of cut.keys()) {
        if (cut.size <= KEPT) break;
        if (!shown.has(feature)) cut.delete(feature);
      }
      trim(pieces, 12000);
    },
    paint(colorForRegion) {
      for (const { material, userData } of shown.values()) material.color.set(colorForRegion(userData.key));
    },
    dispose() {
      for (const feature of [...shown.keys()]) drop(feature);
      cut.clear();
      pieces.clear();
      group.removeFromParent();
    }
  };
}

/** What the land mesh's material needs for fills to stay on it. */
export const MARKS_LAND = { stencilWrite: true, stencilRef: 1, stencilZPass: ReplaceStencilOp };
