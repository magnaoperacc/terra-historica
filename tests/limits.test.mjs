// The limits that keep a bad actor from running up the hosting bill.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetBinding } from './cloudflare.mjs';
import { securityHeaders } from '../scripts/security-headers.mjs';
import { encodeState } from '../src/share.js';
import { callerKey } from '../worker/caller.js';
const { BUDGET } = await import('../worker/budget.js');
const { default: worker, SaveBudget } = await import('../worker/index.js');
console.warn = () => {};

const from = (ip) => new Request('https://maps.test/', { headers: ip ? { 'cf-connecting-ip': ip } : {} });
const realNow = Date.now, DAY = 86400000;
const at = (days) => { Date.now = () => realNow() + days * DAY; };

{
  assert.equal(callerKey(from('203.0.113.9')), '203.0.113.9');
  const same = ['2001:db8:1:2::1', '2001:0db8:0001:0002:ffff:0:0:9', '2001:DB8:1:2:3:4:5:6'].map((ip) => callerKey(from(ip)));
  assert.equal(new Set(same).size, 1, 'one IPv6 connection is one caller'); assert.equal(same[0], '2001:db8:1:2::/64');
  assert.notEqual(callerKey(from('2001:db8:1:3::1')), same[0]);
  assert.equal(callerKey(from('2001:db8::1')), '2001:db8:0:0::/64');
  assert.equal(callerKey(from()), 'unknown');
  console.log('PASS callers are told apart by connection');
}
{
  const { object, storage } = await budgetBinding();
  const save = (address, bytes = 1, pool = 'web') => object.reserve({ pool, address, bytes });
  for (let i = 0; i < BUDGET.address.maps; i++) assert(await save('a'));
  assert.equal(await save('a'), false, 'one address runs out of maps'); assert(await save('b'), 'and others do not');
  assert(await save('c', BUDGET.address.bytes)); assert.equal(await save('c'), false, 'or of bytes');
  assert.equal(await save('d', BUDGET.address.bytes + 1), false); assert(await save('d'), 'a refused save is not counted');

  let saved = 0; while (await save(`x${saved}`, BUDGET.address.bytes)) saved++;
  assert(saved < BUDGET.pool.bytes / BUDGET.address.bytes, 'many addresses together run out too');
  assert(await save(null, 1, 'claude'), 'the other pool still works');

  assert(storage.alarm > realNow()); at(1); await object.alarm();
  assert.equal(object.sql.exec('SELECT * FROM addresses').toArray().length, 0, 'addresses are forgotten the next day');
  assert(await save('a'), 'a new day, a new budget');
  Date.now = realNow;
  console.log('PASS each address and each pool has a daily budget');
}
{
  const { object } = await budgetBinding();
  let day = 0, total = 0;
  for (; ; day++) { at(day); if (!await object.reserve({ pool: 'claude', bytes: BUDGET.pool.bytes })) break; total += BUDGET.pool.bytes; }
  assert(total <= BUDGET.total && total > BUDGET.total - BUDGET.pool.bytes, 'storage stops growing at the total');
  assert.equal(await object.reserve({ pool: 'web', address: 'z', bytes: BUDGET.pool.bytes }), false, 'for every pool');
  at(BUDGET.keepDays); assert(await object.reserve({ pool: 'claude', bytes: BUDGET.pool.bytes }), 'and resumes when the oldest maps expire');
  Date.now = realNow;
  console.log('PASS everything stored has a ceiling');
}
{
  const kv = new Map(), seen = [];
  const MAPS = { put: async (id, value) => { kv.set(id, value); }, getWithMetadata: async (id) => ({ value: kv.get(id) ?? null, metadata: { renewed: 9e9 } }) };
  const limiter = (name, success = true) => ({ limit: async (options) => { seen.push({ name, ...options }); return { success }; } });
  const state = await encodeState({ data: {} });
  const call = (path, env, init = {}) => worker.fetch(new Request(`https://maps.test${path}`, { ...init, headers: { origin: 'https://maps.test', 'cf-connecting-ip': '203.0.113.9', ...init.headers } }), env, { waitUntil() {} });
  const save = (env) => call('/api/maps', env, { method: 'POST', body: state });

  const BUDGET_BINDING = await budgetBinding();
  assert.equal((await save({ MAPS })).status, 503, 'without its budget nothing is saved'); assert.equal(kv.size, 0);
  const env = { MAPS, BUDGET: BUDGET_BINDING };
  const response = await save(env), { id } = await response.json(); assert.equal(response.status, 201);
  for (let i = 1; i < BUDGET.address.maps; i++) assert.equal((await save(env)).status, 201);
  assert.equal((await save(env)).status, 507); assert.equal(kv.size, BUDGET.address.maps, 'a refused map is not stored');
  assert.equal((await call(`/api/maps/${id}`, env)).status, 200, 'saved maps still open');

  let reads = 0; const counted = { getWithMetadata: async () => { reads++; return { value: null }; } };
  assert.equal((await call(`/api/maps/${id}`, { MAPS: counted, READ_LIMIT: limiter('read', false) })).status, 429); assert.equal(reads, 0, 'a limited read never reaches storage');
  assert.deepEqual(seen.at(-1).key, '203.0.113.9');
  assert(SaveBudget);
  console.log('PASS the API applies them');
}
{
  const inline = [...securityHeaders('<script>one()</script><script type="module" src="/a.js"></script><script>two()</script>').matchAll(/'sha256-[^']+'/g)];
  assert.equal(inline.length, 2, 'each inline script is named, and files are not');
  assert.match(securityHeaders(''), /script-src 'self' https:\/\/static\.cloudflareinsights\.com/, 'Cloudflare Web Analytics may load');
  const lines = securityHeaders('').split('\n'); assert(lines.every((line) => line.length < 2000));
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(config.workers_dev, false); assert(config.limits.cpu_ms <= 5000);
  assert.deepEqual(config.migrations.flatMap((entry) => entry.new_sqlite_classes), ['SaveBudget', 'ReportStore']);
  assert.equal(new Set(config.ratelimits.map((entry) => entry.namespace_id)).size, config.ratelimits.length);
  for (const path of ['/admin', '/admin/*', '/api/reports', '/api/features']) assert(config.assets.run_worker_first.includes(path), `${path} must reach the Worker`);
  assert(config.vars.ACCESS_AUD && config.vars.ACCESS_TEAM_DOMAIN.startsWith('https://'));
  console.log('PASS the headers and hosting settings are in place');
}
