import { ATLAS_END, ATLAS_START, SOURCE_END, formatAtlasYear } from './model.js';

// Credits for the historical atlas, in the shape `src/provenance.js` prints on
// screen and in exports. Checked against DATA-LICENSES.md by tests/atlas.test.mjs.

export const CLIOPATRIA = {
  id: 'cliopatria', name: 'Cliopatria v0.1.3',
  attribution: 'Borders: Cliopatria v0.1.3 (Bennett et al. 2025, Seshat Global History Databank), modified',
  license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/',
  source_url: 'https://doi.org/10.5281/zenodo.14714684'
};
export const NATURAL_EARTH = {
  id: 'natural-earth', name: 'Natural Earth',
  attribution: 'Land and coastlines: Natural Earth',
  license: 'Public domain', license_url: 'https://www.naturalearthdata.com/about/terms-of-use/',
  source_url: 'https://www.naturalearthdata.com/'
};
export const TERRAIN = {
  id: 'terrain-tiles', name: 'Terrain Tiles',
  attribution: 'Former shorelines: from Terrain Tiles by Mapzen (SRTM, GMTED2010 and 3DEP courtesy of the U.S. Geological Survey; ETOPO1 by NOAA; EU-DEM produced using Copernicus data and information funded by the European Union)',
  license: 'Open data, attribution', license_url: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
  source_url: 'https://registry.opendata.aws/terrain-tiles/'
};
export const ATLAS_SOURCES = [CLIOPATRIA, NATURAL_EARTH, TERRAIN];

/** What was done to the source, which its license asks to be stated. */
export const ATLAS_CHANGES = [
  'Empires that the source records as groups of members are shown as their members, with the empire kept as a label.',
  'Where two territories overlap, the smaller one is drawn and the larger gives way.',
  'Land held by treaty, charter or statute that the source leaves blank is given to its owner, using present-day Natural Earth outlines. Each case is listed in data/atlas/territories.json.',
  'Thin gaps the source leaves between neighbours, up to about 35 km across, are divided among them.',
  'Where a border follows one of today’s, between countries or between states or provinces, to within about 20 km, today’s Natural Earth line replaces it. A real historical difference smaller than that is lost.',
  'All other borders are smoothed, and lines the source draws a little differently from year to year are drawn as one.',
  'Overseas possessions, and United States land before statehood, are separated from the home country and linked to it.',
  'Present-day shorelines, of the sea and of lakes, are Natural Earth’s. The source’s own coastline is not used, and land it leaves along a shore joins the neighbouring territory.',
  'Reservoirs appear in the year of their dam. Lakes and seas that have since moved, shrunk or been drained are drawn from present-day elevation at their recorded level. Each is listed with its evidence in data/atlas/waters.json.',
  'A few dates and names were corrected; each change is listed with its evidence in data/atlas/corrections.json.',
  `The last map, ${SOURCE_END}, is held through ${ATLAS_END}.`
];

export const ATLAS_LIMITS = [
  'Early borders are scholarly estimates. Many premodern states had zones of influence rather than lines.',
  'Ownership here is legal title as states recognised it. Much of that land was governed by Indigenous nations who had not agreed to it.',
  'Land without a color was not mapped by the source. It was not necessarily empty.',
  'The form of state is worked out mostly from each polity’s name and is a reading aid, not a judgement of how it was governed.',
  'Water changes with the year only where it is listed: the Aral, Caspian and Dead Seas, the Zuiderzee and the lakes of Holland, lakes Chad, Cahuilla, Texcoco, Tulare, Owens, Fucino and Copais, the lower Yellow River, and larger reservoirs. Former shorelines are approximate. Every other coast and river is today’s.'
];

/** What the map for one year really shows. */
export function atlasCoverage(year) {
  return year > SOURCE_END
    ? { held: true, summary: `The source ends in ${SOURCE_END}. This is its ${SOURCE_END} map, carried forward.` }
    : { held: false, summary: `Borders recorded for ${formatAtlasYear(year)}.` };
}

/** Read a typed year. A year outside the atlas is reported, never clamped. */
export function resolveAtlasYear(value) {
  const text = String(value).trim();
  if (!/^-?\d+$/.test(text)) return { ok: false, reason: 'Enter a whole year.' };
  const year = Number(text);
  if (year < ATLAS_START) return { ok: false, reason: `The atlas begins in ${formatAtlasYear(ATLAS_START)}.` };
  if (year > ATLAS_END) return { ok: false, reason: `The atlas ends in ${ATLAS_END}.` };
  return { ok: true, year };
}
