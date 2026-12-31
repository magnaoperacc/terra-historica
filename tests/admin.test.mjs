import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AdminStore } from '../server/admin/store.mjs';
import { adminMiddleware } from '../server/admin/middleware.mjs';

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'terra-admin-'));
  const store = new AdminStore(directory);
  const middleware = adminMiddleware({ store, password: 'test-password', ...options });
  const server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  let cookie;
  const request = (path, data, headers = {}) => fetch(origin + path, {
    method: data === undefined ? 'GET' : 'POST', redirect: 'manual',
    headers: { ...(cookie ? { cookie } : {}), ...(data !== undefined ? { origin, 'Content-Type': 'application/json' } : {}), ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const login = async () => {
    const response = await request('/api/admin/login', { password: 'test-password' });
    assert.equal(response.status, 200); cookie = response.headers.get('set-cookie').split(';')[0]; return response;
  };
  return { store, directory, request, login, origin };
}

test('server guard, login, CSRF, session cookie and logout', async t => {
  const { request, login } = await fixture(t);
  const page = await request('/admin'); assert.equal(page.status, 401); assert.match(await page.text(), /Admin sign in/);
  for (const path of ['/admin/dashboard.js', '/admin/unknown', '/api/admin/flags', '/api/admin/stage', '/api/admin/push', '/api/admin/unknown']) assert.equal((await request(path)).status, 401);
  assert.equal((await request('/api/admin/flags', { flag: true })).status, 401);
  assert.equal((await request('/api/admin/login', { password: 'wrong' })).status, 401);
  assert.equal((await request('/api/admin/login', { password: 'test-password' }, { origin: 'https://evil.example' })).status, 403);
  const response = await login();
  assert.match(response.headers.get('set-cookie'), /__Host-terra_admin=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const redirect = await request('/admin'); assert.equal(redirect.status, 302); assert.equal(redirect.headers.get('location'), '/app?admin=1');
  assert.equal((await request('/api/admin/flags', { flag: true }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await request('/api/admin/logout', {})).status, 200);
  assert.equal((await request('/api/admin/flags')).status, 401);
});

test('missing password fails closed; brute force attempts are limited', async t => {
  const disabled = await fixture(t, { password: '' });
  assert.equal((await disabled.request('/api/admin/login', { password: '' })).status, 503);
  const { request } = await fixture(t);
  for (let i = 0; i < 10; i++) assert.equal((await request('/api/admin/login', { password: 'wrong' })).status, 401);
  assert.equal((await request('/api/admin/login', { password: 'test-password' })).status, 429);
});

test('trusted proxy mode limits login attempts per forwarded client', async t => {
  const { request } = await fixture(t, { trustProxy: true });
  for (let i = 0; i < 10; i++) assert.equal((await request('/api/admin/login', { password: 'wrong' }, { 'x-forwarded-for': '203.0.113.9' })).status, 401);
  assert.equal((await request('/api/admin/login', { password: 'test-password' }, { 'x-forwarded-for': '203.0.113.9' })).status, 429);
  assert.equal((await request('/api/admin/login', { password: 'test-password' }, { 'x-forwarded-for': '198.51.100.4' })).status, 200);
  const direct = await fixture(t);
  for (let i = 0; i < 10; i++) await direct.request('/api/admin/login', { password: 'wrong' }, { 'x-forwarded-for': `203.0.113.${i}` });
  assert.equal((await direct.request('/api/admin/login', { password: 'test-password' }, { 'x-forwarded-for': '198.51.100.4' })).status, 429, 'forwarded headers are ignored by default');
});

test('flags persist, validate types and expose server evaluation', async t => {
  const { request, login, store, directory } = await fixture(t); await login();
  assert.equal(await store.getFeatureFlag('missing'), false);
  assert.equal((await request('/api/admin/flags', { timeline: false, export_to_url: false })).status, 200);
  assert.equal(await new AdminStore(directory).getFeatureFlag('timeline'), false);
  assert.deepEqual(await (await request('/api/admin/flags')).json(), { timeline: false, export_to_url: false, contribute: false });
  for (const flags of [{ timeline: 'true' }, { '../bad': true }, JSON.parse('{"__proto__":true}'), null, []]) assert.equal((await request('/api/admin/flags', flags)).status, 400);
  await Promise.all([request('/api/admin/flags', { timeline: true }), request('/api/admin/flags', { export_to_url: true })]);
  assert.equal(await store.getFeatureFlag('timeline'), true); assert.equal(await store.getFeatureFlag('export_to_url'), true);
});

test('staging isolation, production activation, audit timestamps and stale push rejection', async t => {
  const { request, login, store, directory } = await fixture(t); await login();
  const config = await (await request('/api/admin/stage', { kind: 'config', key: 'settings', value: { enabled: true } })).json();
  const file = await (await request('/api/admin/stage', { kind: 'file', key: 'data.json', content: Buffer.from('{"ok":true}').toString('base64') })).json();
  assert.deepEqual((await store.read()).active, {});
  assert.equal(await readFile(join(directory, 'staging', file.id), 'utf8'), '{"ok":true}');
  for (const input of [{ kind: 'file', key: '../escape', content: '' }, { kind: 'file', key: 'bad', content: '!!' }, { kind: 'config', key: 'missing' }]) assert.equal((await request('/api/admin/stage', input)).status, 400);
  const push = await (await request('/api/admin/push', { ids: [config.id, file.id] })).json();
  assert.ok(Number.isFinite(Date.parse(push.pushedAt)));
  const state = await new AdminStore(directory).read();
  assert.equal(state.staged.length, 0); assert.equal(state.active['config:settings'].value.enabled, true);
  assert.equal(state.active['file:data.json'].status, 'active'); assert.equal(state.pushes.length, 1);
  assert.equal(await readFile(join(directory, 'production', file.id), 'utf8'), '{"ok":true}');
  assert.equal((await request('/api/admin/push', { ids: [file.id] })).status, 409);
  assert.equal((await request('/api/admin/push', { ids: [] })).status, 400);
});

test('failed push preserves all previous production state and pending drafts', async t => {
  const { store, directory } = await fixture(t);
  const existing = await store.stage({ kind: 'config', key: 'settings', value: 'old' }); await store.push([existing.id]);
  const draft = await store.stage({ kind: 'config', key: 'settings', value: 'new' });
  const file = await store.stage({ kind: 'file', key: 'data', content: Buffer.from('test') });
  await rm(join(directory, 'staging', file.id));
  await assert.rejects(store.push([draft.id, file.id]));
  const state = await store.read(); assert.equal(state.active['config:settings'].value, 'old');
  assert.equal(state.staged.length, 2); assert.equal(state.pushes.length, 1);
});


test('large uploads accept the exact size limit and reject excess bytes', async t => {
  const { request, login } = await fixture(t); await login();
  const maximum = Buffer.alloc(10 * 1024 * 1024, 65);
  const accepted = await request('/api/admin/stage', { kind: 'file', key: 'large.bin', content: maximum.toString('base64') });
  assert.equal(accepted.status, 201); assert.equal((await accepted.json()).size, maximum.length);
  const rejected = await request('/api/admin/stage', { kind: 'file', key: 'excess.bin', content: Buffer.concat([maximum, Buffer.from('x')]).toString('base64') });
  assert.equal(rejected.status, 413);
});


test('public flags expose only supported defaults and reflect authenticated changes', async t => {
  const { request, login } = await fixture(t);
  assert.deepEqual(await (await request('/api/features')).json(), { timeline: true, export_to_url: true, contribute: false });
  assert.equal((await request('/api/features', { timeline: false })).status, 405);
  await login();
  assert.equal((await request('/api/admin/flags', { unknown: true })).status, 400);
  await request('/api/admin/flags', { timeline: false, export_to_url: false });
  assert.deepEqual(await (await request('/api/features')).json(), { timeline: false, export_to_url: false, contribute: false });
});


test('a store saved with the removed History flag still loads and accepts changes', async t => {
  const { request, login, directory } = await fixture(t); await login();
  await writeFile(join(directory, 'state.json'), JSON.stringify({ flags: { timeline: false, retired_flag: true, export_to_url: true }, staged: [], active: {}, pushes: [] }));
  assert.deepEqual(await (await request('/api/features')).json(), { timeline: false, export_to_url: true, contribute: false });
  assert.equal((await request('/api/admin/flags', { timeline: true })).status, 200);
  assert.deepEqual(await (await request('/api/admin/flags')).json(), { timeline: true, export_to_url: true, contribute: false });
  assert.equal((await request('/api/retired/jobs')).status, 404);
});
