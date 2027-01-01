# Terra Historica: tech stack and core functionality

Terra Historica is a browser-based atlas of the world's borders from year 0 to 2026, and a map-making application. The public site and workspace share one application bundle.

## Tech stack

| Layer | Implementation |
| --- | --- |
| Client | React 18 with JavaScript/JSX, built by Vite 5. Styling is CSS with Magna Opera design tokens; Geist and IBM Plex Mono are bundled locally. |
| 2D geography | SVG map renderer using D3 geographic projections, scales, selection, and zoom. Runtime geography is prepared from Natural Earth data as TopoJSON. |
| Historical atlas | 2,027 yearly maps of about 1,400 polities, adapted from Cliopatria (CC BY 4.0) and packed as one TopoJSON file with shared arcs. Loaded when History opens. |
| 3D geography | WebGL globe using Three.js and `globe.gl`, with custom merged geometry, coloring, overlays, and picking. The app falls back to 2D if WebGL is unavailable. |
| Data and state | Shared app store and timeline modules; named projects use browser `localStorage`. A validated, optional published World Bank snapshot update is cached in IndexedDB. CSV/JSON parsing, choropleths, calculations, and exports run mainly in the browser. |
| Hosting | A Cloudflare Worker (`worker/`) serves the built app at terrahistorica.magnaopera.cc. It saves shared maps in Workers KV through `/api/maps`, and builds and reads history maps, and looks up states and events, for the Terra Suite MCP server, which Terra Cognita's Worker runs. `/mcp` here passes requests to it. Everything else is served as plain files. |
| Admin server | A separate Node.js server (`server/`) serves the built app and provides session-protected Admin APIs, feature flags, and staged releases. The Cloudflare site does not run it. |
| Packaging | Standard hosted Vite build plus a single-file offline HTML build with embedded assets, made with `npm run build:offline` and not offered for download by the hosted app. The offline file supports the workspace but has no live Admin service or network update path. The hosted app can download one map as a view-only HTML file, built from `dist/viewer-shell.html`. |

## Core functionality

- **History:** Move through the years, play them, color polities by form of state, empire, size or dependency, search and inspect any polity, and export or share a year or an animation.
- **Explore:** Browse present-day countries on the map or globe; search, select, focus, and inspect country details. A bundled, dated World Bank WDI catalog provides GDP, population, GDP per capita, and life-expectancy timelines, charts, tables, choropleths, and country comparisons. Country profile facts are also bundled; source links may open externally.
- **Create:** Import CSV/JSON data, review region matching, add points or derived fields, choose colors/labels/projections, and build numeric or categorical choropleths. Save named local projects, undo/redo edits, share a map through a short link, which saves a copy of it on the server, or export data and images. Image and animation formats include PNG, JPEG, GIF, and WebM where supported.
- **Admin:** Password-protected controls for feature flags and staged content. Production promotion is an explicit Admin operation.

## Architecture pointers

`src/App.jsx` coordinates the workspace; `src/workspace.js` and `src/store.js` hold destination and document state. `src/MapView.jsx` and `src/GlobeView.jsx` render the same geography/data model. `src/geo.js`, `src/datasets.js`, `src/timeline.js`, `src/choropleth.js`, and `src/focus.js` supply the common geographic and coloring behavior. `src/atlas/` and `src/ui/atlas/` support History. `src/worldBank.js` and `src/countryInsights.js` support Explore. `src/share.js` and `src/exporter.js` handle sharing and output. `worker/` is the hosted Cloudflare Worker: the MCP server and the maps it saves. `server/` contains the Node Admin service. Extend these shared paths when adding features so map, globe, timeline, saved projects, and exports remain consistent.

Start locally with `npm install` and `npm run dev`. Main checks are `npm run lint`, `npm test`, `npm run build`, `npm run build:offline`, and `npm run verify:offline`; see `README.md` and `docs/ADMIN.md` for setup and operational details.
