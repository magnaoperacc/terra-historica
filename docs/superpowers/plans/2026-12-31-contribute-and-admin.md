# Contribute and admin: implementation plan

**Spec:** `docs/superpowers/specs/2026-12-31-contribute-and-admin-design.md`. Executed inline, test first where there is logic.

**Constraints:** no contact details in this public repository; nothing under `/admin` answers without a valid Access token; public writes need the flag, the site's own Origin, and room in the budget.

1. **Report rules and document** (`src/contribute/report.js`, `docx.js`; `tests/contribute.test.mjs`). `normalizeReport(input)` returns a clean report or throws; `sniffFile(bytes)` returns the real type or null; `reportDocument(report, files)` returns a .docx whose last section is the report as JSON. Shared by browser and Worker.
2. **Storage** (`worker/reportStore.js`; `tests/reports.test.mjs`). `ReportStore`: `flags`, `setFlags`, `add`, `list`, `get`, `file`, `setStatus`, `remove`.
3. **Access and API** (`worker/access.js`, `worker/reports.js`, `worker/index.js`, `wrangler.jsonc`). Public `GET /api/features`, `POST /api/reports`; the rest under `/admin/api/`.
4. **Capture** (`unprojector()` in both views; `src/contribute/draft.js`, `ContributePanel.jsx`, `MarkUp.jsx`; `contribute` prop on App; routes).
5. **Admin page** (`src/admin/AdminPage.jsx`).
6. **Cloudflare Access application, docs, browser check** of desktop, phone, flag off, and the owner's path.

**Review focus:** a mislabelled upload; a polity name in any script; a border across 180°; an expired sign-in while the admin page is open; the flag turned off while someone is writing.
