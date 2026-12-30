// Stands in for what Cloudflare provides, so tests can run the Worker's own code
// in Node. Import it before the Worker, which must then be imported with `await import`.
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const module = 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } } export class WorkerEntrypoint extends DurableObject {}';
registerHooks({ resolve: (name, context, next) => name === 'cloudflare:workers' ? { url: module, shortCircuit: true } : next(name, context) });

/** The BUDGET binding, backed by a real SQLite database in memory. */
export async function budgetBinding() {
  const { SaveBudget } = await import('../worker/budget.js');
  const db = new DatabaseSync(':memory:');
  const storage = {
    alarm: null,
    getAlarm: async () => storage.alarm,
    setAlarm: async (time) => { storage.alarm = time; },
    sql: { exec(query, ...values) {
      const rows = db.prepare(query).all(...values);
      return { toArray: () => rows, one: () => rows[0] };
    } }
  };
  const object = new SaveBudget({ storage }, {});
  return { object, storage, getByName: () => object };
}
