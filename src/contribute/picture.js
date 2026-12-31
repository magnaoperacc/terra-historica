import { MAX_PICTURE, MAX_REFERENCE, fileType } from './report.js';

const blobOf = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('This browser could not save the picture.'))), type, quality));

export function drawStrokes(context, strokes, width) {
  context.strokeStyle = '#e5172f'; context.lineWidth = Math.max(3, width / 280); context.lineCap = context.lineJoin = 'round';
  for (const stroke of strokes) {
    context.beginPath();
    stroke.forEach(([x, y], i) => context[i ? 'lineTo' : 'moveTo'](x * width, y * width));
    if (stroke.length === 1) context.lineTo(stroke[0][0] * width + 0.1, stroke[0][1] * width);
    context.stroke();
  }
}

/** The captured map with its marks, as a JPEG the server accepts. */
export async function markedPicture({ canvas }, strokes) {
  const copy = document.createElement('canvas');
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext('2d');
  context.drawImage(canvas, 0, 0);
  drawStrokes(context, strokes, copy.width);
  for (const quality of [0.92, 0.8, 0.6]) { const blob = await blobOf(copy, 'image/jpeg', quality); if (blob.size <= MAX_PICTURE) return blob; }
  throw new Error('The picture is too large. Make the window smaller and capture again.');
}

/** Where the marks are on the Earth. Points beside the globe are left out, and long lines thinned. */
export function markedPlaces({ viewWidth, locate }, strokes) {
  return strokes.map(stroke => {
    const step = Math.ceil(stroke.length / 60);
    return stroke.filter((_, i) => i % step === 0).map(([x, y]) => locate(x * viewWidth, y * viewWidth)).filter(point => point?.every(Number.isFinite));
  }).filter(stroke => stroke.length);
}

/** A reference map as chosen, or converted to JPEG when it is another kind of picture or too large. */
export async function prepareReference(file) {
  const type = fileType(new Uint8Array(await file.arrayBuffer()));
  if (type && file.size <= MAX_REFERENCE) return file;
  if (type === 'pdf' || type === 'geojson') throw new Error(`That file is larger than ${MAX_REFERENCE / 1024 / 1024} MB.`);
  let image;
  try { image = await createImageBitmap(file); } catch { throw new Error('Choose a picture, a PDF or a GeoJSON file.'); }
  const scale = Math.min(1, 5000 / Math.max(image.width, image.height)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.92, 0.75]) { const blob = await blobOf(canvas, 'image/jpeg', quality); if (blob.size <= MAX_REFERENCE) return new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' }); }
  throw new Error(`That picture is larger than ${MAX_REFERENCE / 1024 / 1024} MB.`);
}
