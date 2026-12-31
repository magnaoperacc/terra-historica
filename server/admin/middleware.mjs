import { FEATURE_FLAGS } from '../../src/featureFlagDefinitions.js';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { adminStore } from './store.mjs';

const ttl = 8 * 60 * 60 * 1000;
const cookieName = '__Host-terra_admin';
const keyPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const digest = value => createHash('sha256').update(value).digest();
const cookie = (token, age) => `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

async function body(req, limit = 15 * 1024 * 1024) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw fail(415, 'Use application/json.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw fail(413, limit > 1024 * 1024 ? 'Upload exceeds the 10 MiB file limit.' : 'The request is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw fail(400, 'Invalid JSON.'); }
}

// Behind one trusted reverse proxy, the client is the last address it appended.
function clientAddress(req, trustProxy) {
  const forwarded = trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').map(part => part.trim()).filter(Boolean).at(-1);
  return forwarded || req.socket.remoteAddress;
}

export function adminMiddleware({ store = adminStore, password = process.env.ADMIN_PASSWORD, origin = process.env.ADMIN_ORIGIN, trustProxy = process.env.ADMIN_TRUST_PROXY === '1' } = {}) {
  const sessions = new Map();
  const attempts = new Map();
  return async function admin(req, res, next) {
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { res.writeHead(400).end(); return; }
    const protectedPath = path === '/admin' || path.startsWith('/admin/') || path === '/api/admin' || path.startsWith('/api/admin/');
    if (!protectedPath && path !== '/api/features') return next();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    const asset = async (name, status = 200) => {
      const types = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
      const content = await readFile(new URL(name, import.meta.url));
      res.writeHead(status, { 'Content-Type': `${types[name.split('.').pop()]}; charset=utf-8` }); res.end(content);
    };
    try {
      if (path === '/api/features') {
        if (req.method !== 'GET') throw fail(405, 'Method not allowed.');
        return json(200, (await store.read()).flags);
      }
      const now = Date.now();
      for (const [token, expires] of sessions) if (expires <= now) sessions.delete(token);
      for (const [ip, entry] of attempts) if (entry.until <= now) attempts.delete(ip);
      const token = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      const authorized = sessions.has(token);
      // Resolve authorization before method/origin validation on protected routes.
      if (req.method === 'GET' && path === '/admin/login.js') return await asset('login.js');
      if (req.method === 'GET' && path === '/admin/style.css') return await asset('style.css');
      if (!authorized && !(path === '/api/admin/login' && req.method === 'POST')) {
        if (req.method === 'GET' && (path === '/admin' || path === '/admin/')) return await asset('login.html', 401);
        throw fail(401, 'Authentication required.');
      }
      if (!['GET', 'POST'].includes(req.method)) throw fail(405, 'Method not allowed.');
      if (req.method === 'POST') {
        // Exact origin check also covers login CSRF. Do not trust forwarded headers.
        const expected = origin || `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
        if (req.headers.origin !== expected || req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, 'Request origin is not allowed.');
      }
      if (path === '/api/admin/login' && req.method === 'POST') {
        if (!password) throw fail(503, 'Admin access is disabled. Set ADMIN_PASSWORD on the server.');
        const ip = clientAddress(req, trustProxy);
        const entry = attempts.get(ip) || { count: 0, until: now + 15 * 60 * 1000 };
        if (entry.count >= 10) { res.setHeader('Retry-After', Math.ceil((entry.until - now) / 1000)); throw fail(429, 'Too many login attempts. Try again later.'); }
        entry.count++; attempts.set(ip, entry);
        // Nobody has signed in yet, so read no more than a password needs.
        const input = await body(req, 4096);
        if (typeof input?.password !== 'string' || !timingSafeEqual(digest(input.password), digest(password))) throw fail(401, 'Incorrect password.');
        attempts.delete(ip);
        sessions.delete(token);
        const session = randomBytes(32).toString('hex');
        sessions.set(session, now + ttl);
        res.setHeader('Set-Cookie', cookie(session, ttl / 1000));
        return json(200, { ok: true });
      }
      if (req.method === 'GET' && (path === '/admin' || path === '/admin/')) {
        res.writeHead(302, { Location: '/app?admin=1' }); return res.end();
      }
      if (req.method === 'POST' && path === '/api/admin/logout') {
        sessions.delete(token); res.setHeader('Set-Cookie', cookie('', 0)); return json(200, { ok: true });
      }
      if (path === '/api/admin/flags') {
        if (req.method === 'GET') return json(200, (await store.read()).flags);
        const flags = await body(req);
        if (!object(flags) || Object.entries(flags).some(([key, value]) => !Object.hasOwn(FEATURE_FLAGS, key) || typeof value !== 'boolean')) throw fail(400, `Use boolean values for ${Object.keys(FEATURE_FLAGS).join(', ')}.`);
        return json(200, await store.setFlags(flags));
      }
      if (path === '/api/admin/stage') {
        if (req.method === 'GET') {
          const state = await store.read();
          return json(200, { items: state.staged, active: Object.values(state.active), pushes: state.pushes });
        }
        const input = await body(req);
        if (!object(input) || typeof input.key !== 'string' || !keyPattern.test(input.key) || !['file', 'config'].includes(input.kind)) throw fail(400, 'Provide a valid key and kind (file or config).');
        if (input.kind === 'file') {
          if (typeof input.content !== 'string') throw fail(400, 'File content must be base64.');
          if (input.content.length > Math.ceil(10 * 1024 * 1024 / 3) * 4) throw fail(413, 'Files must be 10 MiB or smaller.');
          const bytes = Buffer.from(input.content, 'base64');
          if (bytes.toString('base64') !== input.content) throw fail(400, 'File content must be canonical base64.');
          input.content = bytes;
          if (input.content.length > 10 * 1024 * 1024) throw fail(413, 'Files must be 10 MiB or smaller.');
        } else if (!Object.hasOwn(input, 'value')) throw fail(400, 'Configuration value is required.');
        return json(201, await store.stage(input));
      }
      if (path === '/api/admin/push' && req.method === 'POST') {
        const input = await body(req);
        if (!Array.isArray(input?.ids) || !input.ids.length || input.ids.some(id => typeof id !== 'string') || new Set(input.ids).size !== input.ids.length) throw fail(400, 'Select unique staged item IDs.');
        return json(200, await store.push(input.ids));
      }
      throw fail(404, 'Not found.');
    } catch (error) {
      if (!error.status) console.error('Admin request failed:', error);
      json(error.status || 500, error.status ? { error: error.message } : { error: 'Server operation failed. No production state was committed.' });
    }
  };
}
