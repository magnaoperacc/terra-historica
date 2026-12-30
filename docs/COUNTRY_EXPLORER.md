# Country-first Explore

Explore starts with the native present-day country geography. Four World Bank cards (GDP, population, GDP per capita, life expectancy) sit in the Explore panel, and nothing is mapped until one is chosen. A chosen indicator opens on its latest year with the timeline dock, a map scale, and an optional second indicator to compare as a chart, two synchronized maps, or a calculated map. Existing saved indicator scenes remain available; **Clear indicator map** returns to the plain map, with undo support. Create scene state remains separate.

With no indicator mapped, hover (or browse countries with the map/globe keyboard controls) shows the latest available GDP, population, GDP per capita and life expectancy, four historical sparklines, observation years, and descending ranks among mapped economies reporting in that same year. Ties share ranks; aggregates and missing values are excluded. Selection highlights the country in either renderer and opens its location, capital, top exports, Wikipedia link and full indicator charts with observation tables and sources. Charts retain data gaps. Country insights are indexed once per snapshot, outside document state and map coloring.

## Performance

The data catalog no longer automatically installs a WDI timeline, and indicator series derivation is memoized.

## Bundled country facts

`public/data/countries/profiles.json` contains 251 mapped profiles and 232 export summaries. Facts come from CIA World Factbook via the CC0 [factbook.json archive](https://github.com/factbook/factbook.json/tree/144d6977b2b01ac1cbd220de754c0a005616760b), revision `144d6977b2b01ac1cbd220de754c0a005616760b`, retrieved September 28, 2026 UTC. This is an archived source, not a claim of current trade figures. Export observation dates and source notes are retained. Nine unmatched geographic entities use the map's continent metadata and explicit missing-export messaging rather than invented facts.

Rebuild with `python3 scripts/prepare-country-profiles.py CHECKOUT REVISION`. The generator accepts exact normalized country names or reviewed overrides, records source hashes/links, strips HTML, and includes Wikipedia disambiguation. The registered asset is included by the existing offline packager. No browsing-time external API requests are needed; external source/Wikipedia links require a connection.

## Automatic selection focus (October 1, 2026)

Selecting a country through either renderer, keyboard navigation, or search now also sets its focus and uses the existing geometry-based camera fit. Clicking another country switches focus directly. Clicking empty map/globe space, clicking outside the country panel, closing it, or pressing Escape clears selection and focus and restores the camera framing captured before the first selection. Clear focus also dismisses the automatically focused selection. Map/globe clicks are resolved by their renderers so an orbit or pan does not count as dismissal. Restoring the view cancels an in-progress country flight.
