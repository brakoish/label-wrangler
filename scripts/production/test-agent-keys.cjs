/* eslint-disable @typescript-eslint/no-require-imports -- Node regression harness */
// Agent access keys and the agent connector (MCP): a key reads and makes runs
// only, never prints or edits; the guard's agent path can't be reached over
// HTTP; runs use Retail IDs never printed first. Offline: the database,
// Manifest search and the design are in-memory fakes.
require('../thermal/register.cjs');
const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
function mock(rel, exports) { const file = path.resolve(rel); require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [] }; }

// next/server: only NextRequest (a Request with nextUrl) is used here.
const fakeNext = path.resolve('scripts/production/.fake-next-server.js');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) { return name === 'next/server' ? fakeNext : resolve.call(this, name, ...args); };
class NextRequest extends Request { constructor(input, init) { super(input, init); this.nextUrl = new URL(typeof input === 'string' ? input : input.toString()); } }
require.cache[fakeNext] = { id: fakeNext, filename: fakeNext, loaded: true, exports: { NextRequest, NextResponse: { json: (v, i) => Response.json(v, i) } }, children: [], paths: [] };

const hash = (v) => createHash('sha256').update(v).digest('hex');
const { OfficeError } = require('../../src/lib/office/http.ts');
let signedIn = null;
mock('src/lib/office/auth.ts', { hash, requireUser: async (req, permission = 'read') => {
  if (!signedIn) throw new OfficeError('Sign in to Label Wrangler', 401);
  if (permission === 'admin' && !signedIn.is_admin) throw new OfficeError('Your account does not have permission', 403);
  return signedIn;
} });

// officeSql: answers by query text.
const queries = []; let answer = () => [];
mock('src/lib/office/db.ts', { officeSql: () => (strings, ...values) => {
  const text = strings.join('?').replace(/\s+/g, ' ');
  queries.push({ text, values });
  try { const out = answer(text, values); return out instanceof Error ? Promise.reject(out) : Promise.resolve(out); } catch (e) { return Promise.reject(e); }
} });
const inserted = [];
mock('src/lib/db/index.ts', { db: { insert: () => ({ values: async (v) => { inserted.push(v); } }) } });
const text = (fieldName) => ({ id: 'txt-' + fieldName, type: 'text', isStatic: false, fieldName });
const design = { template: { id: 'tpl', name: 'Roll', elements: [text('productName'), { id: 'qr', type: 'qrcode', isStatic: false, fieldName: 'retailId' }] }, format: { id: 'f', type: 'thermal', width: 2, height: 1 } };
mock('src/lib/runDesign.server.ts', { captureDesign: async (id) => { if (id !== 'tpl') throw new OfficeError('Template or format not found', 404); return structuredClone(design); } });
let history = { used: [], pending: [] };
mock('src/lib/kiosk/history.server.ts', { retailHistory: async () => history });
const units = Array.from({ length: 5 }, (_, i) => ({ itemName: 'Blue Dream 3.5g', productName: 'Blue Dream', brandName: 'North', packageTag: 'TAG1', retailId: `RID-${i + 1}`, unitIndex: i + 1 }));
const searches = [];
const { withOfficeAuth, asAgentRequest } = require('../../src/lib/office/guard.ts');
mock('src/app/api/nabis/search/route.ts', { GET: withOfficeAuth(async (req) => { searches.push(req.nextUrl.searchParams.get('q')); return Response.json({ packages: units }); }) });

const { agentRunPlan } = require('../../src/lib/agentRun.ts');
const keys = require('../../src/lib/agentKeys.server.ts');
const { handleMcp } = require('../../src/lib/agentMcp.server.ts');
const collection = require('../../src/app/api/agent-keys/route.ts');
const one = require('../../src/app/api/agent-keys/[id]/route.ts');

const owner = { id: '22222222-2222-4222-8222-222222222222', username: 'manifest', can_print: true, can_edit: true, is_admin: true };
const KEY = keys.newAgentKey();
const keyRow = { id: 'k1', name: 'Claude', last_used_at: new Date().toISOString(), user_id: owner.id, username: 'manifest' };
const rpc = (key, method, params, id = 1) => handleMcp(new Request('https://lw.test/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }), key);
const call = async (name, args) => (await (await rpc(KEY, 'tools/call', { name, arguments: args })).json()).result;

(async () => {
  // --- The run plan -----------------------------------------------------------------
  const base = { template: design.template, format: design.format, rows: units, used: [], pending: [] };
  let plan = agentRunPlan({ ...base, quantity: 5 });
  assert.equal(plan.ok, true); assert.equal(plan.perUnit, true);
  assert.deepEqual(plan.sourceData.map(r => r.retailId), ['RID-1', 'RID-2', 'RID-3', 'RID-4', 'RID-5']);
  plan = agentRunPlan({ ...base, quantity: 3, used: ['RID-1', 'RID-2'], pending: ['RID-3'] });

  assert.equal(plan.ok, false, 'only 2 never-printed units free: printed and waiting ones are not used by default');
  assert.match(plan.message, /Only 2 units have a Retail ID that was never printed/);
  plan = agentRunPlan({ ...base, quantity: 3, used: ['RID-1', 'RID-2'], pending: ['RID-3'], allowReprints: true });
  assert.deepEqual(plan.sourceData.map(r => r.retailId), ['RID-4', 'RID-5', 'RID-1'], 'never-printed first, a unit waiting at the printer never');
  assert.equal(plan.reprints, 1);
  assert.equal(agentRunPlan({ ...base, quantity: 5, values: { nope: 'x' } }).ok, false, 'a part the design doesn\u2019t have');
  plan = agentRunPlan({ ...base, quantity: 1, values: { productName: 'Typed' } });
  assert.deepEqual(plan.staticValues, { productName: 'Typed' }); assert.equal(plan.fieldMappings.productName.mode, 'static');
  const plain = { ...base, template: { elements: [text('productName')] } };
  plan = agentRunPlan({ ...plain, quantity: 40 });
  assert.equal(plan.sourceData.length, 40); assert.equal(plan.perUnit, false);
  assert.equal(agentRunPlan({ ...plain, quantity: 0 }).ok, false);

  // --- The guard: the agent path reads only, and plain HTTP never gets it ---------------
  let reached = 0;
  const readRoute = withOfficeAuth(async () => { reached++; return Response.json({ ok: true }); });
  const editRoute = withOfficeAuth(async () => { reached++; return Response.json({ ok: true }); }, 'edit');
  const agentUser = { id: owner.id, username: 'manifest (agent key)', can_print: false, can_edit: false, is_admin: false };
  signedIn = null;
  assert.equal((await readRoute(asAgentRequest(new Request('https://lw.test/x'), agentUser))).status, 200);
  assert.equal((await editRoute(asAgentRequest(new Request('https://lw.test/x', { method: 'POST' }), agentUser))).status, 403, 'agent edit refused');
  assert.equal((await readRoute(new Request('https://lw.test/x', { headers: { authorization: 'Bearer ' + KEY } }))).status, 401, 'a key sent to an ordinary route is not a sign-in');
  assert.equal(reached, 1);

  // --- Keys ---------------------------------------------------------------------------
  assert.match(KEY, /^lwk_[A-Za-z0-9_-]{43}$/);
  answer = (q, v) => (q.includes('FROM office_agent_keys k JOIN office_users') && v[0] === hash(KEY) ? [keyRow] : []);
  const principal = await keys.agentFromKey(KEY);
  assert.deepEqual({ ...principal.user, id: undefined }, { id: undefined, username: 'manifest (agent key \u201cClaude\u201d)', can_print: false, can_edit: false, is_admin: false }, 'every permission off');
  assert.equal(await keys.agentFromKey('lwk_short'), null);
  assert.equal(await keys.agentFromKey(keys.newAgentKey()), null, 'unknown or revoked key');
  assert.ok(queries.some(q => q.text.includes('revoked_at IS NULL AND NOT u.disabled')));
  answer = () => { throw Object.assign(new Error('relation "office_agent_keys" does not exist'), { code: '42P01' }); };
  assert.equal(await keys.agentFromKey(KEY), null, 'before the table exists: no key works');

  // Management: admins only, signed in; the key is returned once and only its hash stored.
  signedIn = { ...owner, is_admin: false };
  const post = () => new Request('https://lw.test/api/agent-keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Claude' }) });
  assert.equal((await collection.POST(post())).status, 403);
  signedIn = owner; queries.length = 0; answer = () => [];
  let res = await collection.POST(post());
  assert.equal(res.status, 201);
  const made = await res.json();
  assert.match(made.key, /^lwk_/);
  const insert = queries.find(q => q.text.startsWith('INSERT INTO office_agent_keys'));
  assert.ok(insert.values.includes(hash(made.key)) && !insert.values.includes(made.key), 'only the hash is stored');
  answer = () => [{ id: made.id }];
  assert.equal((await one.DELETE(new Request('https://lw.test/x', { method: 'DELETE' }), { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) })).status, 200);
  answer = () => { throw Object.assign(new Error('relation "office_agent_keys" does not exist'), { code: '42P01' }); };
  res = await collection.GET(new Request('https://lw.test/api/agent-keys'));
  assert.equal(res.status, 409); assert.match((await res.json()).error, /isn.t set up yet/);

  // --- The connector ------------------------------------------------------------------
  signedIn = null;
  answer = (q, v) => {
    if (q.includes('FROM office_agent_keys k JOIN office_users')) return v[0] === hash(KEY) ? [keyRow] : [];
    if (q.includes('FROM templates t JOIN formats f')) return [{ id: 'tpl', name: 'Roll', elements: design.template.elements, size: '2x1', type: 'thermal', width: 2, height: 1, labels_across: 1 }];
    return [];
  };
  res = await rpc('lwk_' + 'x'.repeat(43), 'initialize', {});
  assert.equal(res.status, 401, 'wrong key');
  res = await rpc(null, 'initialize', {});
  assert.equal(res.status, 401, 'no key');
  res = await rpc(KEY, 'initialize', { protocolVersion: '2025-03-26' });
  assert.equal((await res.json()).result.protocolVersion, '2025-03-26');
  res = await handleMcp(new Request('https://lw.test/api/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }), KEY);
  assert.equal(res.status, 202);
  const tools = (await (await rpc(KEY, 'tools/list')).json()).result.tools.map(t => t.name);
  assert.deepEqual(tools, ['search_products', 'list_designs', 'list_runs', 'preview_run', 'create_run'], 'no print, edit or delete tools');
  let out = await call('search_products', { query: 'blue dream' });
  assert.deepEqual(out.structuredContent.packages, [{ packageTag: 'TAG1', product: 'Blue Dream 3.5g', brand: 'North', units: 5, detailsMissing: false }]);
  out = await call('list_designs', {});
  assert.deepEqual(out.structuredContent.designs[0].parts, ['productName', 'retailId']);
  history = { used: ['RID-1'], pending: [] };
  out = await call('preview_run', { templateId: 'tpl', packageTag: 'TAG1', quantity: 2 });
  assert.equal(inserted.length, 0, 'a preview makes nothing');
  assert.equal(out.structuredContent.preview.firstLabel.retailId, 'RID-2');
  out = await call('create_run', { templateId: 'tpl', packageTag: 'TAG1', quantity: 9 });
  assert.equal(out.isError, true); assert.match(out.content[0].text, /Only 4 units/); assert.equal(inserted.length, 0);
  out = await call('create_run', { templateId: 'tpl', packageTag: 'TAG1', quantity: 2, name: 'Agent run' });
  assert.equal(inserted.length, 1);
  const run = inserted[0];
  assert.equal(run.status, 'queued'); assert.equal(run.printedCount, 0); assert.equal(run.dataSource, 'manifest');
  assert.deepEqual(run.sourceData.map(r => r.retailId), ['RID-2', 'RID-3']);
  assert.match(run.notes, /Made by agent key \u201cClaude\u201d/);
  assert.match(out.structuredContent.note, /Nothing printed/);
  out = await call('create_run', { templateId: 'tpl', packageTag: 'TAG1', quantity: 1, status: 'printing' });
  assert.equal(out.isError, true, 'only queued or draft');
  out = await call('print_run', { runId: run.id });
  assert.equal(out.isError, true);
  assert.equal(inserted.length, 1);
  assert.ok(searches.every(q => q === 'blue dream' || q === 'TAG1'));
  console.log('PASS agent keys: hash-only keys, admin-managed, read+make-runs only, unprinted Retail IDs first, nothing prints');
})().catch((e) => { console.error(e); process.exitCode = 1; });
