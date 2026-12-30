import { wrapCredits } from './provenance.js';
import * as gifenc from 'gifenc';
// Vite resolves the ESM named exports; Node resolves the CommonJS object.
// The ESM default is the encoder function itself, not that object.
const { GIFEncoder, applyPalette, quantize } = gifenc.GIFEncoder ? gifenc : gifenc.default;

// ---------------------------------------------------------------------------
// Image export.
//
// Both views hand back a plain canvas of exactly what is on screen; everything
// added on top of it — the legend, the year caption, the watermark — is drawn
// here so a PNG, a JPEG and one frame of a GIF are composed by the same code
// and cannot drift apart.
// ---------------------------------------------------------------------------

export const EXPORT_FORMATS = [
  { id: 'png', label: 'PNG', extension: 'png', mime: 'image/png', hint: 'Lossless, transparent-capable.' },
  { id: 'jpeg', label: 'JPEG', extension: 'jpg', mime: 'image/jpeg', hint: 'Smaller file, no transparency.' },
  { id: 'webm', label: 'WebM video', extension: 'webm', mime: 'video/webm', hint: 'Records the timeline in real time with full color.' },
  { id: 'gif', label: 'GIF', extension: 'gif', mime: 'image/gif', hint: 'Animates the timeline, one frame per year.' }
];

// A GIF holds 256 colors per frame and every frame of the animation in memory,
// so it is rendered at a bounded width no matter how large the window is.
const GIF_MAX_WIDTH = 1000;

const images = new Map();

/** Load (and cache) an image URL — used for the watermark marks. */
export function loadImage(src) {
  if (!images.has(src)) {
    images.set(src, new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Could not load ${src}`));
      img.src = src;
    }));
  }
  return images.get(src);
}

/** Interface colors for the exported chrome, straight from the live stylesheet. */
export function readChrome() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => (style.getPropertyValue(name) || '').trim() || fallback;
  return {
    surface: read('--cu-surface', '#ffffff'),
    text: read('--cu-text', '#111417'),
    muted: read('--cu-text-muted', '#666666'),
    border: read('--cu-border', '#d4d2c9')
  };
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const FONT = '"Geist", "Inter", "Helvetica Neue", Arial, sans-serif';
const MONO = '"IBM Plex Mono", "SFMono-Regular", Consolas, monospace';

/**
 * The on-map numbers' face, at a given scale. Exported because the layout pass
 * has to measure text for a frame that is not on screen, and a box measured in
 * one face and drawn in another would de-clutter against the wrong widths.
 */
export const labelFont = (scale = 1) => `600 ${12 * scale}px ${MONO}`;

/**
 * The gradient or category legend, drawn to match the on-screen one.
 * Returns the height it used so callers can stack below it.
 */
export function drawLegend(ctx, legend, chrome, { x, y, scale = 1 }) {
  if (!legend) return 0;
  const pad = 14 * scale;
  const width = 260 * scale;
  const rows = legend.kind === 'categorical' ? Math.min(legend.items.length, 12) : 0;
  const overflow = legend.kind === 'categorical' ? Math.max(0, legend.items.length - rows) : 0;
  const height = (legend.kind === 'categorical' ? 48 + (rows + (overflow ? 1 : 0)) * 20 : 98) * scale;
  const top = y - height;

  ctx.save();
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = chrome.surface;
  roundedRect(ctx, x, top, width, height, 10 * scale);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = chrome.border;
  ctx.lineWidth = Math.max(1, scale);
  ctx.stroke();

  ctx.fillStyle = chrome.text;
  ctx.font = `600 ${13 * scale}px ${FONT}`;
  ctx.textBaseline = 'top';
  ctx.fillText(legend.title, x + pad, top + pad, width - pad * 2);

  if (legend.kind === 'categorical') {
    ctx.font = `${11 * scale}px ${FONT}`;
    legend.items.slice(0, rows).forEach((item, i) => {
      const ry = top + (32 + i * 20) * scale;
      ctx.fillStyle = item.color;
      roundedRect(ctx, x + pad, ry, 10 * scale, 10 * scale, 2 * scale);
      ctx.fill();
      ctx.fillStyle = chrome.muted;
      ctx.fillText(item.label, x + pad + 16 * scale, ry - scale, width - pad * 2 - 20 * scale);
    });
    if (overflow) ctx.fillText(`+${overflow} more`, x + pad, top + (32 + rows * 20) * scale);
  } else {
    const barY = top + 34 * scale;
    const barW = width - pad * 2;
    const barH = 12 * scale;
    const gradient = ctx.createLinearGradient(x + pad, 0, x + pad + barW, 0);
    for (let i = 0; i <= 16; i++) gradient.addColorStop(i / 16, legend.ramp(i / 16));
    ctx.fillStyle = gradient;
    roundedRect(ctx, x + pad, barY, barW, barH, 3 * scale);
    ctx.fill();

    ctx.font = `${11 * scale}px ${MONO}`;
    ctx.fillStyle = chrome.muted;
    const labelY = barY + barH + 6 * scale;
    ctx.textAlign = 'left';
    ctx.fillText(legend.labels[0], x + pad, labelY);
    ctx.textAlign = 'center';
    ctx.fillText(legend.labels[1], x + pad + barW / 2, labelY);
    ctx.textAlign = 'right';
    ctx.fillText(legend.labels[2], x + pad + barW, labelY);
    ctx.textAlign = 'left';

    const swatch = barY + barH + 24 * scale;
    ctx.fillStyle = legend.noData;
    roundedRect(ctx, x + pad, swatch, 10 * scale, 10 * scale, 2 * scale);
    ctx.fill();
    ctx.fillStyle = chrome.muted;
    ctx.font = `${11 * scale}px ${FONT}`;
    ctx.fillText('No data', x + pad + 16 * scale, swatch - scale);
  }
  ctx.restore();
  return height;
}

/** The timeline year, large enough to read in an animation. */
export function drawCaption(ctx, text, chrome, { x, y, scale = 1 }) {
  ctx.save();
  ctx.font = `700 ${34 * scale}px ${MONO}`;
  ctx.textBaseline = 'top';
  const width = ctx.measureText(text).width + 28 * scale;
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = chrome.surface;
  roundedRect(ctx, x, y, width, 52 * scale, 10 * scale);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = chrome.border;
  ctx.lineWidth = Math.max(1, scale);
  ctx.stroke();
  ctx.fillStyle = chrome.text;
  ctx.fillText(text, x + 14 * scale, y + 9 * scale);
  ctx.restore();
}

/**
 * The on-map numbers. Positions and text are resolved by `src/labels.js` — from
 * the on-screen overlay for a still export, and from the frame's own data for
 * each frame of an animation.
 */
export function drawLabels(ctx, labels, chrome, { k, width, height, scale }) {
  if (!labels?.length) return;
  ctx.save();
  ctx.font = labelFont(scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3.5 * scale;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = chrome.surface;
  for (const label of labels) {
    const x = label.x * k;
    const y = label.y * k;
    if (x < 0 || y < 0 || x > width || y > height) continue;
    ctx.strokeText(label.text, x, y);
    ctx.fillStyle = chrome.text;
    ctx.fillText(label.text, x, y);
  }
  ctx.restore();
}

/** The Terra Historica mark, top-right, on every export. */
export function drawWatermark(ctx, logo, { width, scale = 1 }) {
  if (!logo) return;
  const size = Math.max(40 * scale, Math.min(96 * scale, width * 0.055));
  const margin = 16 * scale;
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.drawImage(logo, width - size - margin, margin, size, size);
  ctx.restore();
}

/**
 * One finished frame: the view, then the legend, the caption and the mark.
 * `source` is the canvas a view just rendered into.
 */
export function composeFrame({ source, background, chrome, legend, caption, meta, logo, labels, viewWidth, maxWidth, credits = [], creditReserve = credits }) {
  const ratio = maxWidth && source.width > maxWidth ? maxWidth / source.width : 1;
  const width = Math.round(source.width * ratio);
  const height = Math.round(source.height * ratio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const creditScale = Math.max(1, width / 1000);
  ctx.font = `${11 * creditScale}px ${FONT}`;
  const creditRows = wrapCredits(ctx, credits, width - 24 * creditScale);
  const reservedRows = wrapCredits(ctx, creditReserve, width - 24 * creditScale);
  const creditHeight = creditRows.length ? (Math.max(creditRows.length, reservedRows.length) * 15 + 16) * creditScale : 0;
  canvas.height = height + Math.ceil(creditHeight);

  // JPEG and GIF have no alpha, and a transparent PNG of a dark globe is
  // unreadable on a light page, so every export gets the view's own backdrop.
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  // Everything drawn on top is scaled by how much larger the export is than
  // the view on screen, so a 3x PNG is a faithful enlargement rather than the
  // same map with proportionally tiny chrome. A GIF is rendered *smaller* than
  // the window, and there the scale is held at 1 so the text stays legible.
  const k = viewWidth ? width / viewWidth : width / 900;
  const chromeScale = Math.max(1, k);
  const margin = 16 * chromeScale;
  if (labels?.length) drawLabels(ctx, labels, chrome, { k, width, height, scale: chromeScale });
  if (legend) drawLegend(ctx, legend, chrome, { x: margin, y: height - margin, scale: chromeScale });
  if (caption) drawCaption(ctx, caption, chrome, { x: margin, y: margin, scale: chromeScale });
  if (meta?.title || meta?.source) {
    const lines = [meta.title, meta.source ? `Source: ${meta.source}` : ''].filter(Boolean);
    const x = margin, y = margin + (caption ? 58 * chromeScale : 0);
    const panelWidth = Math.min(width - margin * 2, 440 * chromeScale);
    ctx.fillStyle = chrome.surface;
    ctx.fillRect(x, y, panelWidth, (lines.length * 22 + 20) * chromeScale);
    ctx.fillStyle = chrome.text; ctx.textBaseline = 'top';
    lines.forEach((line, index) => {
      ctx.font = `${index === 0 && meta.title ? 600 : 400} ${13 * chromeScale}px ${FONT}`;
      ctx.fillText(String(line), x + 10 * chromeScale, y + (10 + index * 22) * chromeScale, panelWidth - 20 * chromeScale);
    });
  }
  drawWatermark(ctx, logo, { width, scale: chromeScale });
  if (creditHeight) {
    ctx.fillStyle = chrome.surface; ctx.fillRect(0, height, width, creditHeight);
    ctx.fillStyle = chrome.text; ctx.font = `${11 * creditScale}px ${FONT}`; ctx.textBaseline = 'top';
    creditRows.forEach((line, i) => ctx.fillText(line, 12 * creditScale, height + (8 + i * 15) * creditScale));
  }
  return canvas;
}

export function canvasToDataURL(canvas, format, quality = 0.92) {
  const spec = EXPORT_FORMATS.find((f) => f.id === format) || EXPORT_FORMATS[0];
  return canvas.toDataURL(spec.mime, quality);
}

/**
 * Streaming GIF writer. Frames are encoded as they arrive rather than collected
 * first — a fifty-year animation would otherwise hold fifty full-size canvases
 * in memory at once. Every frame is quantized against the palette built from
 * the first one, so a region's colour is stable across the animation instead of
 * shimmering as the palette is refitted frame by frame.
 */
export function createGIFWriter({ delayMs = 1000 } = {}) {
  const encoder = GIFEncoder();
  let palette = null;
  let width = 0;
  let height = 0;
  let frames = 0;

  return {
    add(canvas) {
      if (!palette) {
        width = canvas.width;
        height = canvas.height;
      } else if (canvas.width !== width || canvas.height !== height) {
        throw new Error('Every GIF frame must be the same size.');
      }
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
      if (!palette) palette = quantize(pixels, 256, { format: 'rgb565' });
      encoder.writeFrame(applyPalette(pixels, palette, 'rgb565'), width, height, { palette, delay: delayMs });
      frames++;
    },
    get frames() { return frames; },
    finish() {
      if (!frames) throw new Error('No frames to encode.');
      encoder.finish();
      return new Blob([encoder.bytesView()], { type: 'image/gif' });
    }
  };
}

export { GIF_MAX_WIDTH };

/** Record composed frames through the browser's native WebM encoder. */
export function webmSupported() {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined'
    && !!HTMLCanvasElement.prototype.captureStream
    && ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].some((mime) => MediaRecorder.isTypeSupported(mime));
}
export function createWebMWriter({ delayMs }) {
  const canvas = document.createElement('canvas');
  let recorder, stream, frames = 0, stopped, recordingError;
  const chunks = [];
  const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((mime) => MediaRecorder.isTypeSupported(mime));
  return {
    get frames() { return frames; },
    async add(frame) {
      if (!recorder) {
        canvas.width = frame.width; canvas.height = frame.height;
        canvas.getContext('2d').drawImage(frame, 0, 0);
        stream = canvas.captureStream(30);
        recorder = new MediaRecorder(stream, { mimeType });
        stopped = new Promise((resolve) => { recorder.onstop = resolve; });
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.onerror = (event) => { recordingError = event.error || new Error('Video recording failed.'); };
        recorder.start();
      } else canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
      frames++;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (recordingError) throw recordingError;
    },
    async finish() {
      if (!recorder) throw new Error('No frames to record.');
      if (recorder.state !== 'inactive') recorder.stop();
      await stopped;
      stream.getTracks().forEach((track) => track.stop());
      if (recordingError) throw recordingError;
      return new Blob(chunks, { type: mimeType });
    },
    dispose() {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stream?.getTracks().forEach((track) => track.stop());
    }
  };
}
