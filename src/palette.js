// Map/globe colors are driven from these JS objects (not CSS variables) so that
// WebGL materials, SVG attributes and PNG export all see identical values.

export const PALETTES = {
  light: {
    water: '#b8d4e8',
    land: '#e8e2d4',
    noData: '#c9c6bd',
    border: '#72776f',
    graticule: 'rgba(60,80,100,0.25)',
    hover: '#f5c542',
    hatch: 'rgba(255,255,255,0.34)',
    selectedStroke: '#e05d2d',
    atmosphere: '#88b8e8',
    spaceBg: '#e7ecf1',
    // Area of focus: everything outside it is blended towards `focusDim`, and
    // its own boundary is drawn in `focusStroke` over a `focusHalo` casing so
    // the line stays legible on top of any choropleth or manual fill.
    //
    // The stroke is near the end of the theme's own value range rather than the
    // brand accent, because it has to survive being drawn one pixel wide over an
    // arbitrary fill: the globe renders every line at one device pixel — WebGL
    // ignores `linewidth` — so a mid-blue outline disappears into the mid-blue
    // middle of a blues ramp. The 2D map keeps the casing underneath as well,
    // where stroke width is available.
    focusDim: '#efece3',
    focusStroke: '#0d2a52',
    focusHalo: '#fcfbf7'
  },
  dark: {
    water: '#18314d',
    land: '#3a4152',
    noData: '#555d6d',
    border: '#748092',
    graticule: 'rgba(160,180,210,0.22)',
    hover: '#f5c542',
    hatch: 'rgba(255,255,255,0.2)',
    selectedStroke: '#ff8c4a',
    atmosphere: '#3a6ea8',
    spaceBg: '#090d12',
    focusDim: '#161c26',
    focusStroke: '#e8f1ff',
    focusHalo: '#080c12'
  }
};

export const DEFAULT_MAP_COLORS = { water: null, land: null, border: null };

/** Resolve literal colors for SVG/WebGL; those renderers cannot consume CSS variables. */
export function getMapPalette(theme, overrides = DEFAULT_MAP_COLORS) {
  const base = PALETTES[theme] || PALETTES.dark;
  return {
    ...base,
    water: overrides.water || base.water,
    land: overrides.land || base.land,
    border: overrides.border || base.border
  };
}

// --- color arithmetic --------------------------------------------------------
// Region fills arrive as hex (manual colors and the base palette) or as
// `rgb(r, g, b)` (d3 ramps), so anything that blends them has to read both.

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i;

/** Parse a CSS color this app can produce into [r, g, b], or null. */
export function parseColor(color) {
  const text = String(color || '').trim();
  const hex = HEX.exec(text);
  if (hex) {
    const body = hex[1];
    const full = body.length === 3 ? body.split('').map((c) => c + c).join('') : body;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16)
    ];
  }
  const rgb = RGB.exec(text);
  if (rgb) return [Math.round(+rgb[1]), Math.round(+rgb[2]), Math.round(+rgb[3])];
  return null;
}

const channel = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/**
 * Blend `color` `amount` of the way towards `towards`, as `#rrggbb`. Anything
 * unparseable is returned untouched rather than replaced with a guess, so an
 * exotic user color can never be silently rewritten.
 */
export function mixColor(color, towards, amount) {
  const a = parseColor(color);
  const b = parseColor(towards);
  if (!a || !b) return color;
  const t = Math.max(0, Math.min(1, amount));
  return `#${channel(a[0] + (b[0] - a[0]) * t)}${channel(a[1] + (b[1] - a[1]) * t)}${channel(a[2] + (b[2] - a[2]) * t)}`;
}

export const SWATCHES = [
  '#e63946', '#f77f2f', '#f5c542', '#8ac926', '#2a9d3f', '#25b5a8',
  '#219ebc', '#3a6ee8', '#7b2fbf', '#c94f9e', '#8d5a3a', '#6c757d'
];
