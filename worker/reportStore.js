import { DurableObject } from 'cloudflare:workers';
import { normalizeFeatureFlags } from '../src/featureFlagDefinitions.js';

// Border reports with their files, and the feature flags. One instance holds
// everything, so a switch applies at once and the daily limits are exact.

const MB = 1024 * 1024, DAY = 24 * 60 * 60 * 1000;
const PART = MB; // SQLite here takes at most 2 MB in one value.

export const REPORT_LIMITS = { address: 10, day: 100, total: 2 * 1024 * MB };

const buffer = bytes => (bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer);

export class ReportStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS flags (name TEXT PRIMARY KEY, enabled INTEGER) WITHOUT ROWID');
    this.sql.exec('CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, created INTEGER, status TEXT, own INTEGER, bytes INTEGER, report TEXT, files TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS parts (report TEXT, kind TEXT, part INTEGER, data BLOB, PRIMARY KEY (report, kind, part))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS counts (day INTEGER, address TEXT, reports INTEGER, PRIMARY KEY (day, address)) WITHOUT ROWID');
  }

  flags() {
    return normalizeFeatureFlags(Object.fromEntries(this.sql.exec('SELECT name, enabled FROM flags').toArray().map(row => [row.name, !!row.enabled])));
  }

  setFlags(changes) {
    for (const [name, enabled] of Object.entries(changes)) this.sql.exec('INSERT INTO flags (name, enabled) VALUES (?, ?) ON CONFLICT DO UPDATE SET enabled = excluded.enabled', name, enabled ? 1 : 0);
    return this.flags();
  }

  /**
   * Keeps a report, with `files` as `{ picture, reference }`, each `{ name, type, bytes }`.
   * Answers `{ id }`, or `{ refused }` with `closed`, `total`, `day` or `address`.
   * The owner's reports (`own`) need no flag and are not counted by the day.
   */
  async add({ report, files, own = false, address = 'unknown' }) {
    const kept = Object.entries(files).filter(([, file]) => file), bytes = kept.reduce((sum, [, file]) => sum + file.bytes.byteLength, 0);
    const day = Math.floor(Date.now() / DAY), count = (query, ...values) => this.sql.exec(query, ...values).toArray()[0]?.n || 0;
    const refused = !own && !this.flags().contribute ? 'closed'
      : count('SELECT SUM(bytes) AS n FROM reports') + bytes > REPORT_LIMITS.total ? 'total'
        : own ? null
          : count('SELECT SUM(reports) AS n FROM counts WHERE day = ?', day) >= REPORT_LIMITS.day ? 'day'
            : count('SELECT reports AS n FROM counts WHERE day = ? AND address = ?', day, address) >= REPORT_LIMITS.address ? 'address' : null;
    if (refused) { if (refused !== 'closed') console.warn(`Report refused: ${refused} limit reached`); return { refused }; }

    const id = crypto.randomUUID();
    this.sql.exec('INSERT INTO reports (id, created, status, own, bytes, report, files) VALUES (?, ?, ?, ?, ?, ?, ?)', id, Date.now(), 'new', own ? 1 : 0, bytes, JSON.stringify(report),
      JSON.stringify(Object.fromEntries(kept.map(([kind, file]) => [kind, { name: file.name, type: file.type, size: file.bytes.byteLength }]))));
    for (const [kind, file] of kept) for (let at = 0, part = 0; at < file.bytes.byteLength; at += PART, part++) {
      this.sql.exec('INSERT INTO parts (report, kind, part, data) VALUES (?, ?, ?, ?)', id, kind, part, buffer(file.bytes.subarray(at, at + PART)));
    }
    if (!own) {
      this.sql.exec('INSERT INTO counts (day, address, reports) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET reports = reports + 1', day, address);
      // Addresses are personal data and only today's are needed.
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm((day + 1) * DAY);
    }
    return { id };
  }

  #row(row) { return { id: row.id, created: row.created, status: row.status, own: !!row.own, report: JSON.parse(row.report), files: JSON.parse(row.files) }; }

  /** Every report, newest first, without the contents of its files. */
  list() { return this.sql.exec('SELECT * FROM reports ORDER BY created DESC, rowid DESC').toArray().map(row => this.#row(row)); }

  get(id) { const row = this.sql.exec('SELECT * FROM reports WHERE id = ?', id).toArray()[0]; return row ? this.#row(row) : null; }

  /** One file of a report as `{ name, type, bytes }`, or null. */
  file(id, kind) {
    const file = this.get(id)?.files[kind];
    if (!file) return null;
    const bytes = new Uint8Array(file.size);
    let at = 0;
    for (const { data } of this.sql.exec('SELECT data FROM parts WHERE report = ? AND kind = ? ORDER BY part', id, kind).toArray()) { const part = new Uint8Array(data); bytes.set(part, at); at += part.length; }
    return { name: file.name, type: file.type, bytes };
  }

  setStatus(id, status) { this.sql.exec('UPDATE reports SET status = ? WHERE id = ?', status, id); return this.get(id); }

  remove(id) {
    this.sql.exec('DELETE FROM parts WHERE report = ?', id);
    this.sql.exec('DELETE FROM reports WHERE id = ?', id);
  }

  async alarm() {
    const day = Math.floor(Date.now() / DAY);
    this.sql.exec('DELETE FROM counts WHERE day < ?', day);
    if (this.sql.exec('SELECT 1 FROM counts LIMIT 1').toArray().length) await this.ctx.storage.setAlarm((day + 1) * DAY);
  }
}
