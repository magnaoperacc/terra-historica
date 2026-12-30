import { PIXEL_DEFAULTS, renderPixelMap } from './pixelMap.js';

const crcTable = Uint32Array.from({length:256}, (_,n) => {
  for(let k=0;k<8;k++) n=n&1 ? 0xedb88320^(n>>>1):n>>>1;
  return n>>>0;
});
export function pngChunk(type, bytes) {
  const chunk = new Uint8Array(bytes.length+12), view=new DataView(chunk.buffer);
  view.setUint32(0,bytes.length);
  for(let i=0;i<4;i++) chunk[4+i]=type.charCodeAt(i);
  chunk.set(bytes,8);
  let crc=0xffffffff;
  for(let i=4;i<chunk.length-4;i++) crc=crcTable[(crc^chunk[i])&255]^(crc>>>8);
  view.setUint32(chunk.length-4,(crc^0xffffffff)>>>0);
  return chunk;
}
export function pngHeader(width,height,colors) {
  const header=new Uint8Array(13), view=new DataView(header.buffer);
  view.setUint32(0,width); view.setUint32(4,height); header[8]=8; header[9]=3;
  return [new Uint8Array([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),
    pngChunk('PLTE',new Uint8Array(colors.flat())),pngChunk('tRNS',new Uint8Array([0,...colors.slice(1).map(()=>255)]))];
}

function stripScene(scene, top, bottom) {
  const compiled={};
  for(const [layer,shapes] of Object.entries(scene.compiled)) {
    if(!shapes) { compiled[layer]=null; continue; }
    compiled[layer]=shapes.filter(s=>s.bounds[3]>=top && s.bounds[1]<=bottom).map(s=>
      ({...s,segments:s.segments.filter(([,ay,,by])=>Math.max(ay,by)>=top && Math.min(ay,by)<=bottom)}));
  }
  return {...scene,compiled};
}

/** Indexed PNG encoded in bounded tiles, even at the 1 km²/px endpoint.
 * No full-size canvas, full RGBA world buffer, or giant data URL is allocated.
 */
export async function exportPixelPNG(scene, options, { cancelled=()=>false, onProgress=()=>{} }={}) {
  const o={...PIXEL_DEFAULTS,...options,scale:1};
  const width=scene.size.w,height=scene.size.h;
  const colors=[[0,0,0],...['land','water','borders'].map(key=>o[key].slice(1).match(/../g).map(h=>parseInt(h,16))),[0,0,0]];
  const palette=new Map(colors.slice(1).map((rgb,i)=>[(rgb[0]<<16)|(rgb[1]<<8)|rgb[2],i+1]));
  const chunks=pngHeader(width,height,colors);
  const tileWidth=2048, stripHeight=128, pad=Math.max(1,Math.min(20,Math.round(Number(o.borderWidth)||1)))+1;
  let y=0;
  const stream=new ReadableStream({
    async pull(controller) {
      if(cancelled()) { controller.error(new Error('Export cancelled.')); return; }
      if(y>=height) {controller.close();return;}
      try {
        const rows=Math.min(stripHeight,height-y), raw=new Uint8Array((width+1)*rows);
        const strip=stripScene(scene,y-pad,y+rows+pad);
        for(let x=0;x<width;x+=tileWidth) {
          if(cancelled()) throw new Error('Export cancelled.');
          const columns=Math.min(tileWidth,width-x);
          const compiled=Object.fromEntries(Object.entries(strip.compiled).map(([key,shapes])=>[key,shapes?.filter(s=>s.bounds[2]>=x-pad && s.bounds[0]<=x+columns+pad)]));
          const canvas=renderPixelMap({...strip,compiled},o,{x:x-pad,y:y-pad,width:columns+pad*2,height:rows+pad*2});
          const pixels=canvas.getContext('2d').getImageData(pad,pad,columns,rows).data;
          for(let row=0;row<rows;row++) for(let col=0;col<columns;col++) {
            const i=(row*columns+col)*4;
            raw[row*(width+1)+1+x+col]=pixels[i+3] ? palette.get((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]):0;
          }
          canvas.width=canvas.height=0;
          // Let progress and Cancel paint while high resolution tiles render.
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        y+=rows; onProgress({done:y,total:height}); controller.enqueue(raw);
      } catch(error) {controller.error(error);}
    }
  });
  const reader=stream.pipeThrough(new CompressionStream('deflate')).getReader();
  try {
    while(true) {
      const {value,done}=await reader.read(); if(done) break;
      chunks.push(pngChunk('IDAT',value));
    }
  } catch(error) {await reader.cancel(error).catch(()=>{});throw error;}
  chunks.push(pngChunk('IEND',new Uint8Array()));
  return new Blob(chunks,{type:'image/png'});
}
