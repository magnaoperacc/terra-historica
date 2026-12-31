# Admin portal

There are two, because the site can run in two ways. They share the list of flags in `src/featureFlagDefinitions.js` and nothing else.

## Hosted site (Cloudflare)

Open `https://terrahistorica.magnaopera.cc/admin`. Cloudflare Access asks for the sign-in, with the same policy as magnaopera.cc/admin, and `worker/access.js` checks Access's signed token again on every request.

- **Reports** lists border reports with their pictures, a status, and downloads: the report as a Word document, the captured map and the reference map. Deleting one deletes its files.
- **Feature flags** switches Timeline, Export to URL and Contribute. Contribute is off until switched on. Off, visitors do not see it and new reports are refused at once.
- **Report a border** opens the form at `/admin/contribute`, which works whether or not the flag is on.

Reports and flags are in the `ReportStore` Durable Object (`worker/reportStore.js`). To change who may sign in, edit the policy in Cloudflare Zero Trust under **Access → Applications → Terra Historica admin**. If that application is ever made again, put its new Audience tag in `ACCESS_AUD` in `wrangler.jsonc`; until then `/admin` is closed.

To correct the atlas from a report, see [Working from a border report](../scripts/atlas/README.md#working-from-a-border-report).

## Self-hosted Node server

Requires Node.js 22.6+ and a writable persistent disk. Copy `.env.example` to `.env`, set a strong `ADMIN_PASSWORD`, and start with `npm run dev`. Open `/admin` to sign in; it then opens the Admin view inside the app. The app itself shows no link to it. Choose Explore or Create to leave. The portal also works in `npm run preview`.

For production, run `npm run build` then `npm start`. Serve this Node process behind HTTPS and set `ADMIN_ORIGIN` to the exact public origin (for example `https://terrahistorica.example`, with no trailing slash). The default listener is `127.0.0.1:3000`; `HOST` and `PORT` override it. Keep one server process per data directory. A static-only host or the offline HTML artifact cannot provide this portal or its authorization. Deploy `package.json`, `server/`, `src/featureFlagDefinitions.js`, and the whole of `dist/`, not just `dist/`. `dist/viewer-shell.html` must be included, or **Download interactive map** fails.

The `Secure`, `HttpOnly`, `SameSite=Lax`, `__Host-` cookie expires after eight hours. HTTPS is required outside browsers' trusted localhost development exception; the cookie is never downgraded to insecure. Sessions live in server memory; restart logs everyone out, including when changing the password. The server refuses login if `ADMIN_PASSWORD` is empty. Ten failed attempts per peer IP are allowed per 15 minutes. Behind a proxy that limit is shared by requests from that proxy, so failed guesses by anyone can lock out the administrator. Forwarded headers are not trusted by default; behind exactly one reverse proxy that appends `X-Forwarded-For`, set `ADMIN_TRUST_PROXY=1` to count the address that proxy appended instead. Do not set it when clients can reach the Node server directly. All POST requests require an exact matching Origin and JSON content type. Set `ADMIN_ORIGIN` behind a TLS proxy so the origin check uses the browser's HTTPS origin.

Unauthenticated `/admin` returns the login page with HTTP 401. `/api/admin/login` and the login page's script/styles are the public exceptions. All other admin routes require a valid session and return 401 without it. The Admin view combines Feature flags and Application configuration releases.

## Server helpers

Import these **only on the server**, never into the Vite browser bundle:

```js
import { getFeatureFlag, getProductionConfig, getProductionFile } from './server/admin/store.mjs';

if (await getFeatureFlag('timeline')) {
  // Include the feature in a server response or allow its server-side operation.
}
const settings = await getProductionConfig('settings');
const bytes = await getProductionFile('dataset.json');
```

The supported flags are `timeline` (default on), `export_to_url` (default on) and `contribute` (default off). This server cannot receive border reports, so with `contribute` on its visitors can only download the document. Existing stores receive any missing defaults. The UI offers only these switches. Timeline hides the timeline dock and stops its playback; export to URL hides link-export controls and guards link creation while retaining image/data downloads and existing incoming links. Turning flags off retains feature code and project data.

`GET /api/features` exposes only these public boolean states. The app loads them before mounting, refreshes on window focus and every minute, and updates immediately after changes in the Admin view. Static/offline copies use built-in defaults, since they have no live backend. These are product availability controls; client-side code is not an access-control boundary for data already downloaded.

## API

Authenticated requests use the session cookie; writes also include the configured Origin and `Content-Type: application/json`.

- `POST /api/admin/login`: `{ "password": "..." }`
- `POST /api/admin/logout`: `{}`
- `GET /api/admin/flags`: returns the flag object.
- `POST /api/admin/flags`: merges boolean pairs, e.g. `{ "timeline": true }`. Changes apply immediately, outside the staging pipeline.
- `GET /api/admin/stage`: returns `items`, `active`, and `pushes`.
- `POST /api/admin/stage`: `{ "kind": "config", "key": "settings", "value": { "example": true } }`, or `{ "kind": "file", "key": "dataset.json", "content": "base64 bytes" }`. Files are limited to 10 MiB. Keys allow letters, numbers, dots, underscores, and hyphens, start with a letter or number, and have a maximum length of 100.
- `POST /api/admin/push`: `{ "ids": ["staged-item-id"] }`. Multiple unique IDs may be pushed atomically, but not competing drafts for the same kind/key. A stale or missing draft returns 409.

## Storage and release behavior

`ADMIN_DATA_DIR` defaults to private `admin-data/`, excluded from Git and Vite file serving. For production, use a persistent directory outside `dist/` and `public/`. Do not place private storage in a publicly served directory. Back up the entire data directory.

Uploads first go into `staging/` with server-generated IDs. A push copies blobs into `production/` and atomically replaces `state.json`, activating every selected item together and appending a UTC push timestamp and item IDs. Config values are committed in that same manifest. Application server helpers read only active entries. Files remain opaque stored bytes; they are not executed, automatically exposed at public URLs, or installed into existing map datasets. Integrating a dataset requires its own schema validation and consumer.

Writers are serialized within one process. Failed copies or manifest writes leave the previous active state intact; copied but unreferenced blobs may remain after a failure. Staging blobs and prior production versions are retained for recovery; automatic garbage collection and a rollback UI are not included. This is application content promotion, not a Git deployment pipeline. Generic staged releases are available in both dev and production.

Run `npm run test:admin` for authentication, CSRF, persistence, validation, staging isolation, concurrent flag writes, and atomic push failure coverage.
