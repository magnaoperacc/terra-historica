import { BufferAttribute, BufferGeometry, CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';
import { ALT, buildLines } from '../globeLayers.js';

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

/** Every border in one frame as a single line geometry, or null. */
export function frameBorders(frame, radius) {
  const list = frame.regions.map(r => part(r.atlas.border, radius)).filter(Boolean);
  if (!list.length) return null;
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

/**
 * Paint territories onto the land mesh through a texture, so a year change
 * never triangulates anything and color can never reach the sea. The texture is
 * looked up by direction from the globe's center, which has no seam at 180°.
 */
export function createLandPaint(material) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  material.onBeforeCompile = shader => {
    shader.uniforms.landPaint = { value: texture };
    shader.vertexShader = `varying vec3 landPosition;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nlandPosition = position;');
    shader.fragmentShader = `uniform sampler2D landPaint;\nvarying vec3 landPosition;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 d = normalize(landPosition);
      diffuseColor.rgb = texture2D(landPaint, vec2(atan(d.x, d.z) / 6.28318530718 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265359 + 0.5)).rgb;`);
  };
  material.customProgramCacheKey = () => 'atlas-land-paint';
  return {
    paint(frame, colorForRegion, width) {
      if (canvas.width !== width) { canvas.width = width; canvas.height = width / 2; texture.dispose(); }
      const scale = width / 360;
      context.clearRect(0, 0, width, width / 2);
      const drawn = frame.regions.map(({ key, feature: { geometry } }) => {
        const path = new Path2D();
        for (const rings of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
          for (const ring of rings) {
            ring.forEach(([lng, lat], i) => path[i ? 'lineTo' : 'moveTo']((lng + 180) * scale, (90 - lat) * scale));
            path.closePath();
          }
        }
        context.fillStyle = colorForRegion(key);
        context.fill(path, 'evenodd');
        return { path, color: context.fillStyle };
      });
      // Two soft edges on one line leave the bare land showing between them.
      // Stroking behind the fills plugs that without moving any border.
      context.globalCompositeOperation = 'destination-over';
      context.lineWidth = 1;
      for (const { path, color } of drawn) {
        context.strokeStyle = color;
        context.stroke(path);
      }
      context.fillStyle = colorForRegion('');
      context.fillRect(0, 0, width, width / 2);
      context.globalCompositeOperation = 'source-over';
      texture.needsUpdate = true;
    },
    dispose() { texture.dispose(); canvas.width = canvas.height = 0; }
  };
}
