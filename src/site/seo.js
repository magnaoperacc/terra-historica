// The title and description of each public page, for the browser tab, search
// results and shared links. Search results cut titles off after about 60
// characters and descriptions after about 155. scripts/seo.mjs puts them in the
// hosted pages and lists the same pages in the sitemap.
export const APP_NAME = 'Terra Historica';
export const ORIGIN = 'https://terrahistorica.magnaopera.cc';

export const PAGE_META = {
  '/': {
    title: 'Terra Historica: world map of any year, 0 to 2026',
    description: 'A free historical atlas of states and empires. See the world’s borders in any year from 0 to 2026, on a 3D globe or a 2D map, and play the centuries.'
  },
  '/about': {
    title: 'About Terra Historica, a free historical atlas',
    description: 'Why Terra Historica exists, who makes it, and the sources and limits of its historical borders. A free atlas by Magna Opera.'
  },
  '/support': {
    title: 'Terra Historica help: using the historical atlas',
    description: 'How to pick a year, play history, look up states and empires, map your own data and share what you find in Terra Historica, with answers to problems.'
  }
};
