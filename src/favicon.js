// ---------------------------------------------------------------------------
// Theme-aware favicon.
//
// The static favicon.svg carries a prefers-color-scheme rule, but that only
// tracks the OS — it never follows an explicit in-app light/dark choice, and
// several browsers (Safari most notably) either ignore SVG favicons entirely or
// cache them without re-evaluating the media query. So the icon is generated
// here with literal colors and rasterized to a PNG data URI, which every
// browser re-reads whenever the href changes.
// ---------------------------------------------------------------------------

// Colors are the literal values from public/favicon.svg; the paths
// are that file's Coordinate Globe artwork, unchanged.
const THEMES = {
  light: { bg: '#FCFBF7', globe: '#2F6FED', book: '#171A18', outline: '#FCFBF7' },
  dark: { bg: '#111417', globe: '#6EA8FF', book: '#FFFFFF', outline: '#111417' }
};

function markup({ bg, globe, book, outline }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">` +
    `<rect fill="${bg}" width="64" height="64" rx="13"/>` +
    `<circle fill="none" stroke="${globe}" stroke-width="4" cx="30" cy="29" r="19"/>` +
    `<path d="M11 29h38M30 10c7 6 10 12 10 19S37 42 30 48M30 10c-7 6-10 12-10 19s3 13 10 19" ` +
    `fill="none" stroke="${globe}" stroke-width="2.5" stroke-linecap="round"/>` +
    `<path d="M44 38C40 35 34 34 27 35V54C34 53 40 54 44 57C48 54 54 53 61 54V35C54 34 48 35 44 38ZM44 38V57" fill="${book}" stroke="${outline}" ` +
    `stroke-width="2.5" stroke-linejoin="round"/>` +
    `<circle fill="${globe}" cx="48.25" cy="14.75" r="3.25"/>` +
    `<circle fill="${globe}" cx="11.75" cy="43.25" r="3.25"/>` +
    `</svg>`;
}

function iconLink() {
  let link = document.querySelector('link#cd-favicon');
  if (link) return link;
  // Drop the build-time icons so nothing competes with the themed one.
  document.querySelectorAll('link[rel~="icon"]').forEach((el) => el.remove());
  link = document.createElement('link');
  link.id = 'cd-favicon';
  link.rel = 'icon';
  document.head.appendChild(link);
  return link;
}

const rasterCache = new Map();

function rasterize(svg) {
  if (rasterCache.has(svg)) return Promise.resolve(rasterCache.get(svg));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      canvas.getContext('2d').drawImage(image, 0, 0, 128, 128);
      const url = canvas.toDataURL('image/png');
      rasterCache.set(svg, url);
      resolve(url);
    };
    image.onerror = () => reject(new Error('favicon rasterization failed'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

let token = 0;

/** Point the browser at the icon for the resolved theme ('light' | 'dark'). */
export function applyFavicon(theme) {
  const svg = markup(THEMES[theme] || THEMES.dark);
  const link = iconLink();
  const current = ++token;
  // Show the SVG immediately; swap in the PNG for browsers that ignore SVG
  // icons. A stale async result must never overwrite a newer theme.
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  rasterize(svg).then((png) => {
    if (current !== token) return;
    link.type = 'image/png';
    link.href = png;
  }).catch(() => { /* keep the SVG icon */ });
}
