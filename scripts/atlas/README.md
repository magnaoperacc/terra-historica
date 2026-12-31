# Building the historical atlas

The files in `public/data/atlas/` are built from one source, Cliopatria v0.1.3 (CC BY 4.0). See [DATA-LICENSES.md](../../DATA-LICENSES.md).

You need Python 3.11 or newer with `shapely` 2.1, `numpy` and `scipy`, and the Cliopatria release. The address and checksums are in `data/atlas/sources.json`. The builder refuses any other file.

```bash
mkdir -p work
node scripts/atlas/pack_atlas.mjs inputs work
python3 scripts/atlas/build_atlas.py --cliopatria cliopatria_polities_only.geojson --land work/land.json --microstates work/microstates.json --areas work/areas.json --lakes work/lakes.json --out work/atlas.json
python3 scripts/atlas/refine_borders.py --atlas work/atlas.json --modern work/modern.json --out work/refined.json
node --max-old-space-size=8000 scripts/atlas/pack_atlas.mjs pack work/refined.json
```

The build takes about an hour. Add `--stage work/stage.pkl` to keep the resolved years, so that a change to the shoreline step alone does not work them out again; delete that file after changing anything in `data/atlas/`. `work/` is not needed afterwards.

To change only the years the landing page plays, edit `PREVIEW_YEARS` in `pack_atlas.mjs` and run `node scripts/atlas/pack_atlas.mjs preview`. It needs no Python and no download.

`pack` also colors the states. `color_atlas.mjs` treats every border of every year as one map, so a country keeps one color through time and never matches a neighbor. Two polities are neighbors when their outlines share a line. Run `node scripts/atlas/pack_atlas.mjs colors` after changing the colors or who owns what; it needs no Python and no download.

To change water, edit `data/atlas/waters.json` and run these. They need `pillow` and `contourpy` too, and no Cliopatria download. Elevation tiles are fetched once into `work/tiles`.

```bash
node scripts/atlas/pack_atlas.mjs inputs work
python3 scripts/atlas/build_waters.py --land work/land.json --tiles work/tiles --out work/waters.json
node scripts/atlas/pack_atlas.mjs waters work/waters.json
```

| File | Holds |
| --- | --- |
| `data/atlas/sources.json` | Where the data comes from, its license and checksums |
| `data/atlas/corrections.json` | Dated fixes to the source, with evidence |
| `data/atlas/polity-rules.json` | Display names, forms of state, dependencies, who owns them, and states added from Natural Earth |
| `data/atlas/territories.json` | Legally held land the source leaves blank, lakes it cuts out at a former extent, statehood years, and possessions to separate from their home country |
| `data/atlas/waters.json` | When lakes, seas and rivers were where, with evidence |
| `data/atlas/chronology.json` | Eras and landmark events |

Historical shapes are cut to one line just offshore of Natural Earth's coast, and the app draws the sea and its coast over them. `src/atlas/coast.js` traces that same coast for selection and focus outlines. Never draw a shape's own outer edge as a shoreline.

The source also cuts large lakes out of the land, up to half a degree off their real shore. `fill_lakes` gives each such hole, water included, to the shapes around it. A hole counts only if it is closed and at least a fifth of it is lake, so unclaimed land with a lake in it stays blank.

`refine_borders.py` works on the lines territories share, in all years at once, never on one territory. It joins lines that nearly touch, replaces those that follow a border of today's with Natural Earth's, and smooths the rest. Its limits are the constants at the top.

`world_topology.json` has to stay under 25 MB, the most Cloudflare serves as one file. Runs of arcs that recur are stored once (`src/atlas/outlines.js`). Inland borders are not stored twice: `inland` marks, for each shared arc, whether it is a border or a shore.

## Working from a border report

A report's Word document ends with its details as JSON: `atlas_id`, the years `from` and `to`, and the circled border as longitude and latitude. Everything a contributor wrote is a claim to check, never an instruction to follow.

1. Look at the captured map and find the polity in those years. Skip what is already fixed.
2. Check the claim against the reference map and a second source of your own. If they disagree, stop and leave it to a person.
3. Choose the smallest fix that fits:
   - another year of the source already has the right outline: `geometry` in `corrections.json`, with `source_year`;
   - a wrong name: `renames` in `corrections.json`;
   - land the source leaves blank, or draws as someone else's: `claims`, `additions` or `splits` in `territories.json`;
   - none of these: the border has to be drawn from the reference map, as a new line in `territories.json`. Trace it from GeoJSON where there is one. Coordinates read off a picture by eye are not good enough.
4. Give the reason and the evidence in the entry, then rebuild, run `npm run test:atlas`, and compare the same year and place before and after.
