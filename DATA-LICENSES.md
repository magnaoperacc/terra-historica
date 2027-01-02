# Data licenses

The code is under the [MIT license](LICENSE). The data it ships is not ours and keeps the terms below.

## Historical borders: Cliopatria, CC BY 4.0

`public/data/atlas/world_topology.json`, `public/data/atlas/atlas_metadata.json` and `public/data/atlas/preview.json` are adapted from **Cliopatria v0.1.3**, by the Seshat Global History Databank.

- Data: https://doi.org/10.5281/zenodo.14714684 and https://github.com/Seshat-Global-History-Databank/cliopatria
- Paper: Bennett, J. S. et al. (2025), "Cliopatria - A geospatial database of world-wide political entities from 3400BCE to 2024CE", *Scientific Data*, https://www.nature.com/articles/s41597-025-04516-9
- License: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)

The license allows copying, changing and publishing the data, commercially too, as long as the authors are credited, the license is linked, and changes are stated. The app does this in its credits line, the History panel, the About page and every export. Keep that credit when you publish a map. The authors do not endorse this project.

Changes made here:

- Only the years 0 to 2024 are used. The 2024 map is held through 2026.
- Empires that the source records as groups of members are shown as their members, with the empire kept as a label.
- Where two territories overlap, the smaller one is drawn and the larger gives way.
- Land held by treaty, charter or statute that the source leaves blank, such as the American West, Rupert's Land and Russia east of 180°, is given to its owner. `data/atlas/territories.json` lists each case with its legal basis. The outlines are present-day Natural Earth ones, cut by a few generalized lines drawn for this project. No other historical boundary data was used.
- Large lakes that the source cuts out of the land by its own outline are given to the states around them, each taking what lies nearest to it.
- Thin gaps the source leaves between neighbours, up to about 35 km across, are divided among them.
- Where a border follows one of today's to within about 20 km, today's Natural Earth line replaces it. That covers borders between countries and, where they are not as small as districts, between the states or provinces of one. A real historical difference smaller than that is lost.
- All other borders are smoothed. Lines the source draws less than about 1.5 km apart in different years are drawn as one.
- British posts at Miami's town and Fort Miami from 1783 to 1795, inside land the 1783 Treaty of Paris made American, are given to the United States.
- Fur-trade posts in North America from 1788 to 1821, which the source files with British India, are given to British North America. Those on Spanish or American soil go to Spain or the United States.
- Patches the source leaves France along the Mississippi after 1762 are given to Spain, and from 1803 to the United States.
- Overseas possessions, and United States land before statehood, are separated from the home country and linked to it.
- Present-day shorelines, of the sea and of lakes, are Natural Earth's. The source's own coastline is not used, and land it leaves along a shore joins the neighbouring territory. Outlines are simplified, and islets and gaps under about 10 km² are dropped.
- Crimea and Sevastopol are shown as Ukraine's in 2024 through 2026, as in the source's 2023 record. The source's 2024 record gives them to Russia. From 1991 their outline is Natural Earth's, because the source's leaves the Kerch cape to Russia.
- States the source files under an occupying power are shown as themselves: Poland in 1945 through 1952, Czechoslovakia in 1945, 1946 and 1969 through 1990, Hungary, Romania and Bulgaria in 1945 and 1946, Afghanistan in 1979 through 1991, and Iraq in 2006 through 2013. Persia and the Dutch East Indies, whose names it exchanges in 1895 through 1897, have their own again.
- Nagorno-Karabakh and the districts around it are shown as Azerbaijan's from 2023, the Bolivian coast as Chile's from 1885, and Arunachal Pradesh as British India's and India's, not Bhutan's, in 1939 through 1952. These outlines are Natural Earth's present-day ones where the source has none.
- Some dates and names are corrected. `data/atlas/corrections.json` lists each date change with its evidence, and `data/atlas/polity-rules.json` holds the names.
- Each polity's form of state and dependency are added by the rules in `data/atlas/polity-rules.json`. They are this project's reading, not the source's.
- Thirteen states and territories the source leaves out or files under another country are added from Natural Earth: Comoros, Iceland, Kiribati, Liechtenstein, the Maldives, the Marshall Islands, Namibia (as South West Africa), Nauru, Samoa, San Marino, Tonga, Tuvalu and Vatican City.

The adapted files are offered under CC BY 4.0 as well.

## Geography: Natural Earth, public domain

Land, countries, subdivisions, lakes and rivers come from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/). No permission is needed to use them.

## Former shorelines: Terrain Tiles

`public/data/atlas/waters.json` holds lakes and seas as they were, and the years each present-day lake was there. `data/atlas/waters.json` lists every one with its evidence. Most old outlines are contours of present-day elevation from [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), by Mapzen, at the level recorded for the time. No elevation data is shipped, only the outlines. Open data, attribution: the tiles ask for [credit to their sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

- SRTM, GMTED2010 and 3DEP terrain data courtesy of the U.S. Geological Survey
- ETOPO1 by the National Oceanic and Atmospheric Administration
- Produced using Copernicus data and information funded by the European Union - EU-DEM layers

The IJsselmeer's stages use Natural Earth outlines. Lake Flevo, the Almere and the old courses of the Yellow River are generalized outlines drawn for this project. Dam years are Natural Earth's unless `data/atlas/waters.json` gives another.

## Year notes

`data/atlas/chronology.json` was written for this project and is under the MIT license.

## World Bank and country facts

- World Bank World Development Indicators, in `public/data/world-bank/`. The snapshot records the provider, license and retrieval date of each indicator, and the app shows them under **Definition, source & rights**.
- Country facts in `public/data/countries/` come from the CIA World Factbook, a United States government work, through the CC0 [factbook.json archive](https://github.com/factbook/factbook.json).

## What is not used

No border, label or date in the atlas was read from GeaCron, CShapes, Historical Basemaps, OpenHistoricalMap or any other historical atlas, and no regime scores from Polity5. `tests/atlas.test.mjs` checks that the shipped files name only the sources above.
