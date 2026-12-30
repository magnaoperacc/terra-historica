# Terra Historica change log

What changed in Terra Historica, newest first. Dates are Las Vegas time.

## December 30, 2026

### Fixed

- Russia no longer stops at 180°. The Chukotka peninsula beyond it is Russian from 1778, and Wrangel Island is Soviet, then Russian, from 1926.
- Cape Dezhnev, the tip of Chukotka, is no longer drawn as part of Alaska.
- Land on the shores of large lakes, such as Great Bear, Ladoga, Onega and Baikal, and land the Aral and Caspian Seas have left dry, is no longer blank, and stray border lines no longer cross their water.

## December 29, 2026

The first version. It is built on [Terra Cognita](https://github.com/magnaoperacc/terra-cognita) and has everything Terra Cognita had on this date. Its [change log](https://github.com/magnaoperacc/terra-cognita/blob/main/CHANGELOG.md) covers the work before this.

### Added

- **History.** The world's states, empires and dependencies in any year from 0 to 2026, on the globe and on 2D maps.
- A timeline with playback, periods, moments to jump to, and bars showing how many borders changed in each year.
- Colors by form of state, by empire and its colonies, by territory size, or a distinct color for each state. A click in the legend shows one group alone.
- Territories tied to their owners: drawn in a lighter shade of the owner's color, merged into the owner, or on their own. Selecting a state lists what it owned that year.
- Search across every state in every year, and a panel with each one's status, size, dates and names over time.
- Notes on landmark events, and on large states that appear or disappear.
- History in share links, images, GIF and WebM animations, CSV files and interactive map files.
- Equal Earth and Mollweide projections.
- A name and logo: the Magna Opera globe with an open history book.

### Changed

- The homepage plays a short demo of changing borders: 1900 to 2000, a decade at a time, on a globe visitors can turn. It can be paused, replayed, stopped at any decade, or switched to the 2D map. It replaces the map of eight separate years.
- The globe beside the homepage's headline plays the same decades as it turns.
- Both homepage globes give each state its own color, and its territories a lighter shade of it, in place of a color for its form of government.

### Fixed

- On the homepage, Alaska is a shade of the United States' color before statehood, not a color that looked Canadian. Other possessions follow their owners too.
- Long straight borders on the homepage, such as the one between the United States and Canada, no longer curve.

### Data

- Land a state held by treaty or charter, such as the American West, British Canada and Australia, is shown as its owner's even where the source leaves it blank. `data/atlas/territories.json` gives the basis for each.
- All historical borders come from [Cliopatria](https://doi.org/10.5281/zenodo.14714684), under CC BY 4.0. [DATA-LICENSES.md](DATA-LICENSES.md) lists every source and what was changed.
