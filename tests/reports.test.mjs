// Sending border reports, and reading them behind Cloudflare Access.
import assert from 'node:assert/strict';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { reportsBinding } from './cloudflare.mjs';
const { REPORT_LIMITS } = await import('../worker/reportStore.js');
const { admin } = await import('../worker/reports.js');
const { default: worker } = await import('../worker/index.js');
console.warn = () => {};

const ORIGIN = 'https://maps.test', TEAM = 'https://team.test', AUD = 'this-app';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), alg: 'RS256', kid: 'a' }] });
const token = (claims = {}, key = privateKey) => new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'a' }).setIssuer(claims.issuer || TEAM).setAudience(claims.audience || AUD).setExpirationTime(claims.expires || '1h').sign(key);
const env = { REPORTS: await reportsBinding(), ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ASSETS: { fetch: async (asked) => new Response(new URL(asked.url).pathname, { headers: { 'content-type': 'text/html' } }) } };

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const report = { polity: { id: 'o', name: 'Ottoman Empire' }, year: 1400, from: 1390, to: 1402, problem: 'Too far east', source: 'Atlas', contributor: { email: 'ana@example.org' } };
const form = (change = {}, files = {}) => {
  const body = new FormData();
  body.set('report', JSON.stringify({ ...report, ...change }));
  for (const [name, value] of Object.entries({ picture: new File([png], 'map.png'), ...files })) if (value) body.set(name, value);
  return body;
};
const send = (body, { ip = '203.0.113.9', origin = ORIGIN, to = env } = {}) => worker.fetch(new Request(`${ORIGIN}/api/reports`, { method: 'POST', body, headers: { origin, 'cf-connecting-ip': ip } }), to, {});
const own = async (path, init = {}, jwt) => admin(new Request(`${ORIGIN}/admin${path}`, { ...init, headers: { origin: ORIGIN, 'cf-access-jwt-assertion': jwt ?? await token(), ...init.headers } }), env, keys);
const flags = async () => (await worker.fetch(new Request(`${ORIGIN}/api/features`), env, {})).json();

{
  const paths = ['', '/', '/contribute', '/api/flags', '/api/reports'];
  for (const path of paths) assert.equal((await worker.fetch(new Request(`${ORIGIN}/admin${path}`), env, {})).status, 403, `no token: /admin${path}`);
  const other = await generateKeyPair('RS256');
  for (const bad of ['nonsense', await token({ audience: 'another-app' }), await token({ issuer: 'https://evil.test' }), await token({ expires: '-1h' }), await token({}, other.privateKey)]) assert.equal((await own('/api/reports', {}, bad)).status, 403);
  for (const missing of ['ACCESS_AUD', 'ACCESS_TEAM_DOMAIN']) assert.equal((await admin(new Request(`${ORIGIN}/admin`, { headers: { 'cf-access-jwt-assertion': await token() } }), { ...env, [missing]: undefined }, keys)).status, 403, `closed without ${missing}`);
  const page = await own(''); assert.equal(page.status, 200); assert.equal(await page.text(), '/app', 'the app, not the home page written for search engines'); assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal((await own('/api/flags', { method: 'POST', body: '{"contribute":true}', headers: { origin: 'https://evil.test' } })).status, 403, 'another site cannot flip a switch');
  console.log('PASS only the owner gets in');
}
{
  assert.equal((await flags()).contribute, false, 'off until the owner turns it on');
  assert.equal((await send(form())).status, 403);
  const mine = await own('/api/reports', { method: 'POST', body: form() }); assert.equal(mine.status, 201, 'the owner needs no flag');
  assert.equal((await own('/api/flags', { method: 'POST', body: '{"nonsense":true}' })).status, 400);
  assert.equal((await (await own('/api/flags', { method: 'POST', body: '{"contribute":true}' })).json()).contribute, true);
  assert.equal((await flags()).contribute, true, 'applies at once');
  assert.deepEqual(await (await worker.fetch(new Request(`${ORIGIN}/api/features`), {}, {})).json(), { timeline: true, export_to_url: true, contribute: false }, 'a copy without storage uses the defaults');
  console.log('PASS the switch');
}
{
  assert.equal((await send(form(), { origin: 'https://evil.test' })).status, 403);
  assert.equal((await send(form(), { to: {} })).status, 503);
  const refused = async (body, pattern) => { const response = await send(body); assert.equal(response.status, 400); assert.match((await response.json()).error, pattern); };
  await refused(form({ problem: '' }), /what is wrong/); await refused(form({}, { picture: null }), /Capture/);
  await refused(form({ source: '' }), /reference map/);
  await refused(form({}, { reference: new File(['<script>'], 'map.png') }), /not a PNG/);
  await refused(form({}, { reference: new File([new Uint8Array(9 * 1024 * 1024)], 'big.png') }), /larger than 8 MB/);
  await refused('nonsense', /could not be read/);
  assert.equal((await send(form({}, { reference: new File([new Uint8Array(14 * 1024 * 1024)], 'huge.png') }))).status, 413);
  console.log('PASS bad reports are refused, and say why');
}
{
  const big = Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(2.5 * 1024 * 1024, 7)]);
  const { id } = await (await send(form({}, { reference: new File([big], '../old map.pdf') }))).json();
  const list = await (await own('/api/reports')).json(); assert.equal(list.length, 2); assert.equal(list[0].id, id, 'newest first'); assert.equal(list[0].own, false); assert.equal(list[1].own, true);
  assert.equal(list[0].report.contributor.email, 'ana@example.org');
  const reference = await own(`/api/reports/${id}/reference`);
  assert(Buffer.from(await reference.arrayBuffer()).equals(big), 'a file longer than one part comes back whole');
  assert.match(reference.headers.get('content-disposition'), /^attachment; .*border-report-ottoman-empire-1400-reference\.pdf$/); assert.match(reference.headers.get('content-security-policy'), /sandbox/);
  const document = await own(`/api/reports/${id}/document`); assert.equal(Buffer.from(await document.arrayBuffer()).readUInt32LE(0), 0x04034b50);
  assert.equal((await (await own(`/api/reports/${id}`, { method: 'POST', body: '{"status":"fixed"}' })).json()).status, 'fixed');
  assert.equal((await own(`/api/reports/${id}`, { method: 'POST', body: '{"status":"x"}' })).status, 400);
  assert.equal((await own(`/api/reports/${id}`, { method: 'DELETE' })).status, 200); assert.equal((await own(`/api/reports/${id}/reference`)).status, 404);
  assert.equal(env.REPORTS.object.sql.exec('SELECT * FROM parts WHERE report = ?', id).toArray().length, 0, 'its files are gone too');
  console.log('PASS the owner reads, settles and deletes reports');
}
{
  const { object, storage } = env.REPORTS, realNow = Date.now;
  const add = (address, extra = {}) => object.add({ report, files: { picture: { name: 'a', type: 'png', bytes: new Uint8Array(1) } }, address, ...extra });
  for (let i = 0; i < REPORT_LIMITS.address; i++) assert((await add('a')).id);
  assert.equal((await add('a')).refused, 'address');
  let n = 0; while ((await add(`x${n}`)).id) n++;
  assert.equal((await add('new')).refused, 'day'); assert((await add('a', { own: true })).id, 'the owner is not counted');
  assert(storage.alarm > realNow()); Date.now = () => realNow() + 86400000; await object.alarm();
  assert.equal(object.sql.exec('SELECT * FROM counts').toArray().length, 0, 'addresses are forgotten the next day'); assert((await add('a')).id); Date.now = realNow;
  object.sql.exec('UPDATE reports SET bytes = ? WHERE id = ?', REPORT_LIMITS.total, object.list()[0].id);
  assert.equal((await add('b', { own: true })).refused, 'total');
  console.log('PASS reports have limits');
}
