# Comparing the atlas with OpenHistoricalMap

Lists where the atlas's borders and [OpenHistoricalMap](https://www.openhistoricalmap.org/copyright)'s (CC0) differ, worst first. It only measures: nothing from OpenHistoricalMap is put in the atlas, and a difference does not say which of the two is right.

```bash
pip install shapely numpy scipy
mkdir -p work/ohm
node scripts/atlas/compare/export_atlas.mjs 1886 2026 work/atlas_span.json
python3 scripts/atlas/compare/fetch_ohm.py --from 1886 --to 2026 --out work/ohm
python3 scripts/atlas/compare/compare_ohm.py --atlas work/atlas_span.json --ohm work/ohm/*.json --land work/land.json --lakes data/source/ne_10m_lakes.geojson --out work/compare
```

`work/land.json` is Natural Earth's 1:10m countries as GeoJSON. `export_atlas.mjs` writes it beside its output.

| File | Holds |
| --- | --- |
| `borders.csv` | Every border, for each run of years it stays put, ranked by `disputed_km2` |
| `pilot.csv` | The 100 largest lasting differences, each stretch of ground once. `same_ground` names the other cases there |
| `holders.csv` | States the atlas knows by name, in years when it gives most of their land to someone else. Many are right: colonies, occupations, a state under a later name |
| `summary.json` | Totals |

`kind` is a first guess: `agrees`; `line`, the border runs elsewhere; `territory`, a whole area is someone else's; `date`, OpenHistoricalMap matches a few years earlier or later; `no match`, one side has no counterpart there; `not separated`, it draws both sides as one.
