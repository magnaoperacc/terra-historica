# Terra Historica change log

What changed in Terra Historica, newest first. Dates are Las Vegas time.

## January 2, 2027

### Fixed

- **Countries shown as someone else's.** Persia and the Dutch East Indies no longer trade names in 1895 to 1897. Poland, Czechoslovakia, Hungary, Romania and Bulgaria are no longer Soviet after the war, Czechoslovakia is no longer Soviet from 1969 to 1990, Afghanistan stays whole from 1979 to 1991, and Iraq is not American from 2006 to 2013. Nagorno-Karabakh is Azerbaijan's from 2023, Antofagasta is Chile's from 1885, and Arunachal Pradesh is not Bhutan's in 1939 to 1952.
- **One color no longer covers the world from 1963 to 1966.** A scrap of Morocco's outline near Ceuta had no land left in it, and the map filled the whole world with Morocco's color. The atlas build now drops such scraps.
- **Ceuta and Melilla are Spain's from 1963 to 1975.** The source files them under Zanzibar, which also kept the sultanate on the map until 1975. It now leaves the map after 1966.

### Security

- A map from someone else can no longer carry a source link that runs code or opens anything but an `https` address.

## January 1, 2027

### Added

- **Copy buttons.** Support examples, MCP addresses, the offline build command, staged admin JSON, and a share link that could not be copied automatically now have a copy control. It copies the exact text and confirms with Copied.

## December 31, 2026

### Added

- **Report a border.** Contribute opens the atlas with a form beside it. Capture the map, circle the border that is wrong, say what it should be, and add a better map or its source. Send the report, or download it as a Word document. It is off until it is opened to the public.
- **Ask an assistant what happened.** Through the Terra Suite MCP, assistants can look up landmark events, periods and the years when most borders changed, the territories a state owned in a year, and the atlas's sources and limits.
- **Assistants can read your maps.** Give one a link to a history map and it can say what the map shows and list the states on it. It can also open a project file you downloaded.
- Each public page has its own title, description and address for search results and shared links, and its text can be read before the app loads. There is a sitemap and a robots.txt.

### Fixed

- A shared map of data can be downloaded as a CSV through an assistant. Only history maps could before.
- **No more British specks in American land.** The posts at Miami's town (Fort Wayne, Indiana) from 1783 to 1795 and Fort Miami (near Toledo, Ohio) from 1794 to 1795 are part of the United States.
- An address that does not exist now says so to search engines. It still opens the app.
- **Neighbors no longer share a color.** Colored by polity or by shaded empires, no two states or territories that border each other look the same, in any year. A country keeps one color through time. Some countries and empires have new colors, and neighboring territories of one owner take different shades of its color.

## December 30, 2026

### Added

- **Water that changes with the year.** The Salton Sea appears in 1905, the Aral Sea shrinks from 1970, and the Caspian stands higher from 1300 to 1929. The Zuiderzee forms, is closed off, and gives way to polders. Reservoirs appear with their dams. The lower Yellow River moves between its old courses. Lakes since drained, such as the Haarlemmermeer, Tulare and Texcoco, are back. `data/atlas/waters.json` lists each change with its evidence.
- **Ask an assistant for any year.** Terra Historica is part of the new Terra Suite MCP. Claude and other AI assistants can make maps of any year from 0 AD to 2026, look up states and empires, change a map you shared, and export images, animations and files. Connect them to `https://terracognita.magnaopera.cc/mcp`. Setup is in the [MCP documentation](https://terracognita.magnaopera.cc/docs/mcp).
- A history map opens beside the chat where the assistant supports it.

### Changed

- `https://terrahistorica.magnaopera.cc/mcp` now reaches the Terra Suite MCP. It was a separate server that could not use the atlas. Maps it already made still open. Remove the connector and add it again to get the new tools.
- History playback speed is a number of years per second, from 0.5 to 50, instead of four presets. Older share links and projects keep the pace they were saved with.
- The year on the History timeline can be typed, stepped with the arrows beside it, or moved with the Up and Down keys.

### Fixed

- Borders that run close to today’s, within about 20 km, are drawn along today’s line, in every year. That now includes today’s state and provincial lines, such as the Mississippi and the Ohio.
- Older borders that follow no line of today’s are smoothed.
- Territories on the globe have sharp edges however far you zoom in.
- The patches of French land left along the Mississippi after 1762 are Spain’s, and from 1803 the United States’.
- British trading posts inside Canada, Louisiana and the United States from 1788 to 1821 are part of the land around them, not small circles with a border of their own.
- Merging territories into their owner no longer leaves scraps of border behind, such as the line through Ohio in 1801.
- From 1300 to 1573 the Aral Sea is drawn at its medieval low, about 30 m above the sea, instead of with today’s outline of the South Aral Sea.
- Thin gaps between neighbouring states, such as along the United States and Mexican line in the 1830s, are filled.
- The globe no longer shows a pale fringe where two states meet.
- Crimea is shown as part of Ukraine in 2024 through 2026. The source for historical borders gives it to Russia in its last year. The Kerch cape and the eastern Syvash shore, which the source also misses, are Ukraine's from 1991.
- Russia no longer stops at 180°. The Chukotka peninsula beyond it is Russian from 1778, and Wrangel Island is Soviet, then Russian, from 1926.
- Cape Dezhnev, the tip of Chukotka, is no longer drawn as part of Alaska.
- Land on the shores of large lakes, such as Great Bear, Ladoga, Onega and Baikal, and land the Aral and Caspian Seas have left dry, is no longer blank, and stray border lines no longer cross their water.
- The map and globe zoom, drag and pinch when the pointer is over a state's name. Clicking a name selects its state.
- Pinching on a Mac trackpad zooms the map in Safari, not the page. On the globe, trackpad zoom is as quick as on the 2D map and goes to the pointer.
- In animations, the outline of a state in focus follows its borders from year to year. It stayed at the borders of the year on screen before.
- The Support page no longer runs off the side of the screen on phones.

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
