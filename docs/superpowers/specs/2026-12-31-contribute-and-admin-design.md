# Contribute mode and hosted admin

**Why:** borders in the atlas are sometimes wrong. A report should carry enough evidence (which border, what is wrong, a better map) to become an entry in `data/atlas/`, including when a smaller model does the first pass.

**Status:** approved by the owner on 2026-12-31, with capture of the exact border and a reference map as requirements.

## Contribute

- `/contribute` is the history map with the whole timeline, search, globe and 2D map, projections and coloring. No fact panels, Wikipedia links, Explore, Create, projects or export. The Cliopatria credit stays: its license requires it.
- Click a polity, press **Capture map**, and draw on the picture to circle the border meant. The marks' longitude and latitude are recorded too.
- The form: polity and years (filled in from the capture), what is wrong, a reference map (PNG, JPEG, PDF or GeoJSON) and its source, and an optional name and email. A report needs a capture, an explanation, and a reference map or a source.
- **Send report** stores it for the owner. **Download document** makes a Word file on the visitor's computer and sends nothing.
- The draft survives closing the panel and leaving the page within the app, not a reload.

## Admin

- `/admin` on the hosted site is behind Cloudflare Access, with the same policy as magnaopera.cc/admin. The Worker also checks Access's signed token for this application and refuses everything if it is not configured.
- Tabs: **Reports** (pictures, answers, status new/fixed/dismissed, downloads, delete) and **Feature flags**.
- The `contribute` flag is off by default. Off, visitors see nothing and cannot send. The owner's own way in, `/admin/contribute`, always works.

## Approaches

1. **Chosen:** one Durable Object with SQLite for reports, files and flags. Exact daily limits, no new product to enable.
2. R2 for files: not enabled on the account.
3. KV beside the shared maps: eventually consistent, so a flag could take a minute to apply and limits would not be exact.

## Limits

Picture 4 MB, reference map 8 MB. 10 reports per address and 100 in all per day; 2 GB stored. Addresses are deleted the next day.

## Not doing

Drawing a corrected border, accounts, email notices, automatic changes to the atlas, moving the self-hosted Node server's password admin or its releases.
