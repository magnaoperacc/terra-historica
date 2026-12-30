import { ERA } from './model.js';
import { ATLAS_SOURCES } from './sources.js';

const cell = (value) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The states of one frame, with the credit the borders' license asks for. */
export const atlasCSV = (frame) => ['name,form,ruler,part_of,area_km2,borders_from,borders_to',
  ...frame.regions.map(({ name, atlas: a }) => [name, a.era[ERA.form], a.era[ERA.ruler] || '', a.era[ERA.bloc] || '', a.area, a.from, a.to].map(String).map(cell).join(',')),
  ...ATLAS_SOURCES.map((c) => cell(`# ${c.attribution}. ${c.license}. ${c.source_url}`))].join('\n');
