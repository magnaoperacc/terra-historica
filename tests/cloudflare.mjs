// Stands in for what Cloudflare provides, so tests can run the Worker's own code
// in Node. Import it before the Worker, which must then be imported with `await import`.
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const module = 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } } export class WorkerEntrypoint extends DurableObject {}';
registerHooks({ resolve: (name, context, next) => name === 'cloudflare:workers' ? { url: module, shortCircuit: true } : next(name, context) });

/** What a Durable Object is given, backed by a real SQLite database in memory. */
function sqliteStorage() {
  const db = new DatabaseSync(':memory:');
  const storage = {
    alarm: null,
    getAlarm: async () => storage.alarm,
    setAlarm: async (time) => { storage.alarm = time; },
    sql: { exec(query, ...values) {
      const rows = db.prepare(query).all(...values.map((value) => (value instanceof ArrayBuffer ? new Uint8Array(value) : value)));
      return { toArray: () => rows, one: () => rows[0] };
    } }
  };
  return storage;
}

function binding(Class) {
  const storage = sqliteStorage(), object = new Class({ storage }, {});
  return { object, storage, getByName: () => object };
}

/** The BUDGET binding. */
export const budgetBinding = async () => binding((await import('../worker/budget.js')).SaveBudget);
/** The REPORTS binding. */
export const reportsBinding = async () => binding((await import('../worker/reportStore.js')).ReportStore);
