# Homepage demo of changing borders

**Why:** a visitor should see what the atlas does without having to work for it.

**What:** the live map under the homepage's steps plays 1900 to 2000 by decade, on an interactive globe.

- Starts when half of it is in view, about two seconds a decade, once through, and stops on 2000.
- The year is shown large; its button is marked. Play/Pause becomes Replay at the end.
- Picking a year or clicking a territory stops it. Pointing at a territory, scrolling away or hiding the tab holds it. Dragging the globe does not.
- Opens on the 3D globe: drag to spin. A switch offers the 2D map, which is also the fallback without WebGL.
- The globe never takes the page's scroll: no wheel zoom, and a vertical swipe scrolls the page.
- Reduced motion: still until Play is pressed. Save-data: still behind the load button.
- It never writes to the store, and ignores the visitor's saved view, selection, points and rotation.

**Not doing:** loading the globe on arrival, moving the section, sound, captions about events.

## Approaches

1. Play the eight years already there (117 to 2026). No new data, but every step is a different world.
2. **Chosen by the owner:** 1900 to 2000 by decade. Steps small enough to follow; replaces the eight years.

## Parts

- `scripts/atlas/pack_atlas.mjs`: `preview` command, cutting `preview.json` from the packed atlas.
- `src/site/demo.js`: the playback rules, pure. Tested by `tests/demo.test.mjs`.
- `src/webgl.js`: the WebGL check, shared with the app.
- `src/GlobeView.jsx`: `standalone` mode for a page that is not the workspace.
- `src/site/ExamplePreview.jsx`, `Home.jsx`, `site.css`: the demo itself.

## Added at the owner's request

- The globe beside the headline plays the same decades, without controls, looping while it is on screen. Reduced motion shows 1900, still.
- Every state has its own color (`DEMO_VIEW`), not a color for its form of state. Possessions are a lighter shade of their owner's, so that Alaska reads as American.
