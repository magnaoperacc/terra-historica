// Each layer is rasterized independently, then thresholded before compositing.
// No antialiased shades or partial alpha can enter the exported PNG.
export const PIXEL_LAYERS = ['land', 'water', 'rivers', 'lakes', 'borders'];
export const PIXEL_DEFAULTS = {
  land: '#ffffff', water: '#8bb4f7', borders: '#000000', borderWidth: 1,
  rivers: true, lakes: true, scale: 1, km2PerPixel: 20, centralMeridian: 11,
  outlines: {}, order: PIXEL_LAYERS, output: 'composite'
};

export function paintMask(target, mask, color, invert = false) {
  const rgb = color.slice(1).match(/../g).map(value => parseInt(value, 16));
  for (let i = 0; i < target.length; i += 4) {
    if ((mask[i + 3] >= 128) !== invert) {
      target[i] = rgb[0]; target[i + 1] = rgb[1]; target[i + 2] = rgb[2]; target[i + 3] = 255;
    }
  }
}

// d3-geo emits M/L/Z polygon and line paths. Rasterize their segments on the
// integer grid so half-pixel canvas stroke coverage cannot shrink a 2px line.
function strokePixels(ctx, paths, transform, scale, width, height, thickness) {
  const line = (a, b) => {
    let [x0,y0]=a.map(Math.floor),[x1,y1]=b.map(Math.floor);
    const horizontal=Math.abs(x1-x0)>=Math.abs(y1-y0);
    // Use one canonical direction and sample the original segment equation.
    // Tile clipping cannot change the pixel phase, and reversed shared edges
    // produce exactly the same mask. Perpendicular spans have butt ends.
    if(horizontal ? x0>x1 : y0>y1) [x0,y0,x1,y1]=[x1,y1,x0,y0];
    const offset=Math.floor((thickness-1)/2);
    if(horizontal) {
      for(let x=Math.max(0,x0);x<=Math.min(width-1,x1);x++) {
        const y=y0+Math.round((x-x0)*(y1-y0)/(x1-x0||1));
        ctx.fillRect(x,y-offset,1,thickness);
      }
    } else {
      for(let y=Math.max(0,y0);y<=Math.min(height-1,y1);y++) {
        const x=x0+Math.round((y-y0)*(x1-x0)/(y1-y0||1));
        ctx.fillRect(x-offset,y,thickness,1);
      }
    }
  };
  for (const shape of paths) {
    const parts = typeof shape === 'string' ? compilePath(shape).segments : shape.segments;
    for (const [ax, ay, bx, by] of parts) {
      const a = [scale * (ax * transform.k + transform.x), scale * (ay * transform.k + transform.y)];
      const b = [scale * (bx * transform.k + transform.x), scale * (by * transform.k + transform.y)];
      if (Math.max(a[0],b[0]) < -thickness || Math.min(a[0],b[0]) > width || Math.max(a[1],b[1]) < -thickness || Math.min(a[1],b[1]) > height) continue;
      line(a, b);
    }
  }
}

// Nonzero-winding scanline coverage is evaluated once per output pixel.
// It is independent of shape multiplicity, unlike canvas antialias coverage.
function fillPixels(ctx, paths, transform, scale, width, height) {
  const rows=Array.from({length:height},()=>[]);
  for(const shape of paths) {
    const segments=typeof shape==='string' ? compilePath(shape).segments : shape.segments;
    for(const segment of segments) {
      const ax=scale*(segment[0]*transform.k+transform.x), ay=scale*(segment[1]*transform.k+transform.y);
      const bx=scale*(segment[2]*transform.k+transform.x), by=scale*(segment[3]*transform.k+transform.y);
      if(ay===by) continue;
      const first=Math.max(0,Math.ceil(Math.min(ay,by)-0.5));
      const last=Math.min(height,Math.ceil(Math.max(ay,by)-0.5));
      const direction=by>ay ? 1:-1;
      for(let y=first;y<last;y++) rows[y].push([ax+(y+0.5-ay)*(bx-ax)/(by-ay),direction]);
    }
  }
  for(let y=0;y<height;y++) {
    rows[y].sort((a,b)=>a[0]-b[0]);
    let winding=0,start=0;
    for(const [x,direction] of rows[y]) {
      if(winding===0) start=x;
      winding+=direction;
      if(winding===0) {
        const left=Math.max(0,Math.ceil(start-0.5)),right=Math.min(width,Math.ceil(x-0.5));
        if(right>left) ctx.fillRect(left,y,right-left,1);
      }
    }
  }
}

function compilePath(d = '') {
  const segments = [];
  let first, previous, x0=Infinity, y0=Infinity, x1=-Infinity, y1=-Infinity;
  for (const match of (d || '').matchAll(/([MLZ])([^MLZ]*)/g)) {
    if (match[1] === 'Z') { if (previous && first) segments.push([...previous,...first]); continue; }
    const values = match[2].trim().split(/[ ,]+/).map(Number);
    for (let i=0; i+1<values.length; i+=2) {
      const point=[values[i],values[i+1]];
      x0=Math.min(x0,point[0]); x1=Math.max(x1,point[0]); y0=Math.min(y0,point[1]); y1=Math.max(y1,point[1]);
      if (match[1] === 'M' && i===0) first=point;
      else if (previous) segments.push([...previous,...point]);
      previous=point;
    }
  }
  return { path: new Path2D(d || ''), segments, bounds: [x0,y0,x1,y1] };
}

export function preparePixelScene(scene) {
  return { ...scene, compiled: {
    land: scene.landPaths.map(compilePath), lakes: scene.lakePaths.map(compilePath),
    rivers: [compilePath(scene.riversPath)], borders: [compilePath(scene.bordersPath)],
    sphere: scene.spherePath ? [compilePath(scene.spherePath)] : null
  } };
}

// A separable box dilation produces an integer-width outline in linear time.
export function dilateMask(mask, width, height, radius) {
  const horizontal = new Uint8Array(width*height), output = new Uint8Array(width*height);
  for (let y=0;y<height;y++) {
    let count=0;
    for(let x=-radius;x<width;x++) {
      if(x+radius<width) count += mask[(y*width+x+radius)*4+3]>=128 ? 1:0;
      if(x-radius-1>=0) count -= mask[(y*width+x-radius-1)*4+3]>=128 ? 1:0;
      if(x>=0) horizontal[y*width+x]=count>0 ? 1:0;
    }
  }
  for(let x=0;x<width;x++) {
    let count=0;
    for(let y=-radius;y<height;y++) {
      if(y+radius<height) count+=horizontal[(y+radius)*width+x];
      if(y-radius-1>=0) count-=horizontal[(y-radius-1)*width+x];
      if(y>=0) output[y*width+x]=count>0 ? 1:0;
    }
  }
  return output;
}

export function renderPixelMap(scene, options, tile = null) {
  const { size, landPaths, bordersPath, riversPath, lakePaths, compiled } = scene;
  const o = { ...PIXEL_DEFAULTS, ...options };
  o.borderWidth = Math.max(1, Math.min(20, Math.round(Number(o.borderWidth) || 1)));
  const width = tile?.width || Math.round(size.w * o.scale), height = tile?.height || Math.round(size.h * o.scale);
  const transform = { ...scene.transform, x: scene.transform.x - (tile?.x || 0)/o.scale, y: scene.transform.y - (tile?.y || 0)/o.scale };
  if (width * height > 32_000_000) throw new Error('Use the tiled PNG exporter for this resolution.');
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  const output = ctx.createImageData(width, height);
  const mask = document.createElement('canvas');
  mask.width = width; mask.height = height;
  const m = mask.getContext('2d', { willReadFrequently: true });
  const drawMask = (paths, stroke = false) => {
    m.setTransform(1, 0, 0, 1, 0, 0); m.clearRect(0, 0, width, height);
    if (stroke) {
      m.fillStyle = '#ffffff';
      strokePixels(m, paths, transform, o.scale, width, height, stroke === 'border' ? o.borderWidth : 1);
    } else {
      m.fillStyle = '#ffffff';
      fillPixels(m, paths, transform, o.scale, width, height);
    }
    return m.getImageData(0, 0, width, height).data;
  };
  const land = drawMask(compiled?.land || landPaths);
  const sphere = compiled?.sphere ? drawMask(compiled.sphere) : scene.spherePath ? drawMask([scene.spherePath]) : null;
  const water = new Uint8ClampedArray(land.length);
  for(let i=3;i<water.length;i+=4) water[i] = land[i]<128 && (!sphere || sphere[i]>=128) ? 255:0;
  for (const layer of o.order) {
    if (o.output !== 'composite' && o.output !== layer) continue;
    if ((layer==='rivers' && !o.rivers) || (layer==='lakes' && !o.lakes)) continue;
    let data, color;
    if (layer === 'land') { data=land; color=o.land; }
    if (layer === 'water') { data=water; color=o.water; }
    if (layer === 'rivers') { data=drawMask(compiled?.rivers || [riversPath], true); color=o.water; }
    if (layer === 'lakes') { data=drawMask(compiled?.lakes || lakePaths); color=o.water; }
    if (layer === 'borders') { data=drawMask(compiled?.borders || [bordersPath], 'border'); color=o.borders; }
    if (!data) continue;
    // Borders already have the requested thickness. Outlining that stroke a
    // second time would turn width w into 3w and flare at every intersection.
    if (layer === 'borders' && o.outlines?.borders) color='#000000';
    if (o.outlines?.[layer] && layer !== 'borders') {
      const outline = dilateMask(data,width,height,o.borderWidth);
      for(let j=0;j<outline.length;j++) if(outline[j] && data[j*4+3]<128) {
        const i=j*4; output.data[i]=output.data[i+1]=output.data[i+2]=0; output.data[i+3]=255;
      }
    }
    paintMask(output.data, data, color);
  }
  // Outside the projected Earth is transparency, never an invented ocean.
  if (sphere) for(let i=3;i<output.data.length;i+=4) if(sphere[i]<128) output.data[i]=0;
  ctx.putImageData(output, 0, 0);
  mask.width = mask.height = 0;
  return canvas;
}
