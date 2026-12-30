// Shared by runtime loading and offline packaging: one asset list prevents a
// newly registered dataset working online but silently fetching under file://.

export const DATA_FILES = {
  'atlas-topology': 'data/atlas/world_topology.json',
  'atlas-metadata': 'data/atlas/atlas_metadata.json',
  'atlas-waters': 'data/atlas/waters.json',
  'atlas-preview': 'data/atlas/preview.json',
  'country-profiles': 'data/countries/profiles.json',
  'world-bank-wdi': 'data/world-bank/wdi-snapshot.json',
  countries: 'data/ne_10m_admin_0_countries_dissolved.topo.json',
  provinces: 'data/ne_10m_admin_1_states_provinces_sharp.topo.json',
  rivers: 'data/ne_50m_rivers_lake_centerlines.topo.json',
  lakes: 'data/ne_10m_lakes_ranked.topo.json'
};

export const DATASETS = {
  countries: { label: 'National' },
  provinces: { label: 'Subnational' }
};
export const normalizeDataset = (id) => Object.hasOwn(DATASETS, id) ? id : 'countries';
