import { DurableObject } from 'cloudflare:workers';

// What saving maps may cost. Anyone can save, every save is kept for more than a
// year, and Cloudflare bills for stored data without a ceiling of its own. The
// rate limits in wrangler.jsonc are approximate and count separately in each
// Cloudflare location, so only a single counter can hold a total.

const MB = 1024 * 1024, DAY = 24 * 60 * 60 * 1000;

export const BUDGET = {
  address: { maps: 100, bytes: 40 * MB }, // One address, each day.
  pool: { maps: 3000, bytes: 250 * MB }, // Everyone in a pool together, each day.
  total: 10 * 1024 * MB, // Everything saved in the last KEEP_DAYS.
  // How long a map lasts. One that is still being opened outlives this and is no longer counted.
  keepDays: 400
};

/** One instance counts every save. `reserve` is synchronous, so two saves can never both take the last of a budget. */
export class SaveBudget extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS pools (day INTEGER, pool TEXT, maps INTEGER, bytes INTEGER, PRIMARY KEY (day, pool)) WITHOUT ROWID');
    this.sql.exec('CREATE TABLE IF NOT EXISTS addresses (day INTEGER, address TEXT, maps INTEGER, bytes INTEGER, PRIMARY KEY (day, address)) WITHOUT ROWID');
  }

  /**
   * Counts a save and answers true, or answers false and counts nothing.
   * Claude's users and everyone else have a `pool` each, so that using up one
   * leaves the other working. `address` is null where many people share one.
   */
  async reserve({ pool, address = null, bytes }) {
    const day = Math.floor(Date.now() / DAY);
    const used = (table, column, name) => this.sql.exec(`SELECT maps, bytes FROM ${table} WHERE day = ? AND ${column} = ?`, day, name).toArray()[0] || { maps: 0, bytes: 0 };
    const full = (now, limit) => now.maps + 1 > limit.maps || now.bytes + bytes > limit.bytes;
    const stored = this.sql.exec('SELECT COALESCE(SUM(bytes), 0) AS bytes FROM pools WHERE day > ?', day - BUDGET.keepDays).one().bytes;
    const reason = stored + bytes > BUDGET.total ? 'total'
      : full(used('pools', 'pool', pool), BUDGET.pool) ? `pool ${pool}`
        : address !== null && full(used('addresses', 'address', address), BUDGET.address) ? 'address' : null;
    if (reason) { console.warn(`Save refused: ${reason} budget is used up`); return false; }

    const add = (table, column, name) => this.sql.exec(`INSERT INTO ${table} (day, ${column}, maps, bytes) VALUES (?, ?, 1, ?)
      ON CONFLICT DO UPDATE SET maps = maps + 1, bytes = bytes + excluded.bytes`, day, name, bytes);
    add('pools', 'pool', pool);
    if (address !== null) {
      add('addresses', 'address', address);
      // Addresses are personal data and only today's are needed.
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm((day + 1) * DAY);
    }
    return true;
  }

  async alarm() {
    const day = Math.floor(Date.now() / DAY);
    this.sql.exec('DELETE FROM addresses WHERE day < ?', day);
    this.sql.exec('DELETE FROM pools WHERE day <= ?', day - BUDGET.keepDays);
    if (this.sql.exec('SELECT 1 FROM addresses LIMIT 1').toArray().length) await this.ctx.storage.setAlarm((day + 1) * DAY);
  }
}
