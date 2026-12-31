import { DEFAULT_FEATURE_FLAGS, FEATURE_FLAGS } from '../src/featureFlagDefinitions.js';
import { DOCX_MIME, reportDocument } from '../src/contribute/docx.js';
import { FILE_TYPES, MAX_PICTURE, MAX_REFERENCE, REPORT_STATUSES, ReportError, fileType, isImage, needsEvidence, normalizeReport, reportFileName } from '../src/contribute/report.js';
import { signedIn } from './access.js';
import { callerKey, within } from './caller.js';

// Border reports: anyone may send one while the `contribute` flag is on, and only
// the owner, signed in through Cloudflare Access, may read them.

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const storeOf = env => env.REPORTS?.getByName('reports');
const MAX_BODY = MAX_PICTURE + MAX_REFERENCE + 256 * 1024;

const REFUSALS = {
  closed: [403, 'Reports are closed at the moment. Download the document to keep what you wrote.'],
  total: [507, 'There is no room for more reports at the moment. Download the document to keep what you wrote.'],
  day: [429, 'No more reports can be sent today. Download the document, or try again tomorrow.'],
  address: [429, 'You have sent as many reports as one person can today. Download the document, or try again tomorrow.']
};

/** Every open tab asks for these, so an instance of the Worker reads them at most once in 15 seconds. */
let known = null;
export async function features(env) {
  const store = storeOf(env);
  if (!store) return json(DEFAULT_FEATURE_FLAGS);
  if (known?.from !== env.REPORTS || Date.now() - known.at > 15000) known = { from: env.REPORTS, at: Date.now(), flags: await store.flags() };
  return json(known.flags);
}

/** The form's fields, or null once the body passes the limit, whatever its headers claimed. */
async function readForm(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body || []) { size += chunk.length; if (size > MAX_BODY) return null; chunks.push(chunk); }
  try { return await new Response(new Blob(chunks), { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData(); }
  catch { throw new ReportError('The report could not be read.'); }
}

async function readFile(form, field, limit, label) {
  const file = form.get(field);
  if (!file || typeof file === 'string' || !file.size) return null;
  if (file.size > limit) throw new ReportError(`The ${label} is larger than ${limit / 1024 / 1024} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer()), type = fileType(bytes);
  if (!type) throw new ReportError(`The ${label} is not a PNG, JPEG, PDF or GeoJSON file.`);
  return { name: String(file.name || field).replace(/[\u0000-\u001f\u007f/\\]/g, ' ').slice(-120), type, bytes };
}

async function addReport(request, env, own) {
  const store = storeOf(env);
  if (!store) return json({ error: 'This copy of the site cannot keep reports. Download the document instead.' }, 503);
  const address = callerKey(request);
  if (!own) {
    if (!await within(env.SHARE_LIMIT, `report ${address}`)) return json({ error: 'Too many reports at once. Wait a minute.' }, 429);
    // Checked again as it is stored; this keeps a closed site from reading 12 MB first.
    if (!(await store.flags()).contribute) return json({ error: REFUSALS.closed[1] }, REFUSALS.closed[0]);
  }
  try {
    const form = await readForm(request);
    if (!form) return json({ error: 'The report is too large.' }, 413);
    let input;
    try { input = JSON.parse(form.get('report')); } catch { throw new ReportError('The report could not be read.'); }
    const report = normalizeReport(input), picture = await readFile(form, 'picture', MAX_PICTURE, 'captured map'), reference = await readFile(form, 'reference', MAX_REFERENCE, 'reference map');
    if (!picture || !isImage(picture.type)) throw new ReportError('Capture the map first.');
    needsEvidence(report, !!reference);
    const saved = await store.add({ report, files: { picture, reference }, own, address });
    return saved.id ? json({ id: saved.id }, 201) : json({ error: REFUSALS[saved.refused][1] }, REFUSALS[saved.refused][0]);
  } catch (error) {
    if (error instanceof ReportError) return json({ error: error.message }, 400);
    throw error;
  }
}

const sameOrigin = request => request.headers.get('origin') === new URL(request.url).origin;

/** `POST /api/reports`, from the public form. */
export async function reportsApi(request, env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(request)) return json({ error: 'Not allowed from here' }, 403);
  return addReport(request, env, false);
}

const attachment = (bytes, name, type) => new Response(bytes, { headers: {
  'Content-Type': type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
  // Files come from strangers. Whatever is inside one, a browser must not run it.
  'Content-Security-Policy': "sandbox; default-src 'none'", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store'
} });

/** Everything under `/admin`: the app's page, and its data under `/admin/api/`. */
export async function admin(request, env, keys) {
  if (!await signedIn(request, env, keys)) return json({ error: 'Sign in required' }, 403);
  const { pathname, origin } = new URL(request.url), path = pathname.match(/^\/admin\/api\/(.*)$/)?.[1];
  const write = !['GET', 'HEAD'].includes(request.method);
  if (path === undefined) {
    if (write) return json({ error: 'Method not allowed' }, 405);
    const page = await env.ASSETS.fetch(new Request(`${origin}/app`)), response = new Response(page.body, page);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
  // Another website must not act through the owner's sign-in.
  if (write && !sameOrigin(request)) return json({ error: 'Not allowed from here' }, 403);
  const store = storeOf(env);
  if (!store) return json({ error: 'This copy of the site keeps no reports' }, 503);

  if (path === 'flags') {
    if (request.method === 'GET') return json(await store.flags());
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const changes = await request.json().catch(() => null);
    if (!changes || typeof changes !== 'object' || Array.isArray(changes) || Object.entries(changes).some(([name, value]) => !Object.hasOwn(FEATURE_FLAGS, name) || typeof value !== 'boolean')) return json({ error: 'Unknown setting' }, 400);
    known = null;
    return json(await store.setFlags(changes));
  }
  if (path === 'reports') {
    if (request.method === 'GET') return json(await store.list());
    return request.method === 'POST' ? addReport(request, env, true) : json({ error: 'Method not allowed' }, 405);
  }
  const [, id, file] = path.match(/^reports\/([0-9a-f-]{36})(?:\/(document|picture|reference))?$/) || [];
  const entry = id && await store.get(id);
  if (!entry) return json({ error: 'Not found' }, 404);
  if (file) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    const name = reportFileName(entry.report);
    if (file === 'document') return attachment(reportDocument(entry.report, { picture: await store.file(id, 'picture'), reference: await store.file(id, 'reference') }), `${name}.docx`, DOCX_MIME);
    const found = await store.file(id, file);
    return found ? attachment(found.bytes, `${name}-${file === 'picture' ? 'map' : 'reference'}.${found.type}`, FILE_TYPES[found.type].mime) : json({ error: 'Not found' }, 404);
  }
  if (request.method === 'DELETE') { await store.remove(id); return json({ ok: true }); }
  if (request.method === 'POST') {
    const status = (await request.json().catch(() => null))?.status;
    return REPORT_STATUSES.includes(status) ? json(await store.setStatus(id, status)) : json({ error: 'Unknown status' }, 400);
  }
  return request.method === 'GET' ? json(entry) : json({ error: 'Method not allowed' }, 405);
}
