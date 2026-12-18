import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET as searchPackages } from '@/app/api/nabis/search/route';
import { asAgentRequest } from './office/guard';
import { officeSql } from './office/db';
import { OfficeError } from './office/http';
import { agentFromKey, type AgentPrincipal } from './agentKeys.server';
import { agentRunPlan } from './agentRun';
import { packageKey, kioskLabelValues } from './kiosk/plan';
import { retailHistory } from './kiosk/history.server';
import { dynamicFieldNames } from './runDataCheck';
import { captureDesign } from './runDesign.server';
import { validate } from './validation';
import { db } from './db';
import { runs } from './db/schema';

/**
 * Label Wrangler's connector for agents (MCP over stateless Streamable HTTP,
 * JSON responses only). An agent key may look up Manifest products, designs
 * and runs, and make runs (queued or draft). It can't print, change or delete
 * anything, or reach any other route: printing stays with a signed-in person.
 */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const ORIGIN = () => process.env.OFFICE_APP_ORIGIN || 'https://label-wrangler.vercel.app';
type Args = Record<string, unknown>;
type Row = Record<string, string>;

const TOOLS = [
  { name: 'search_products', description: 'Search Manifest packages by product name, brand or package tag. Returns one line per package with its tag, product, brand and unit count. Use the tag with preview_run and create_run.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'At least 2 characters.' } }, required: ['query'], additionalProperties: false } },
  { name: 'list_designs', description: 'Label designs (not archived), newest first, with the label size and the parts each label fills in.',
    inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Part of the design name.' } }, additionalProperties: false } },
  { name: 'list_runs', description: 'Recent runs, newest first, with status and how many labels have printed.',
    inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Part of the run name.' } }, additionalProperties: false } },
  { name: 'preview_run', description: 'Check a run before making it: how the design matches the product, what the first label says, and whether Retail IDs were printed before. Changes nothing.',
    inputSchema: runSchema() },
  { name: 'create_run', description: 'Make a run from a Manifest package and a design, like New run does. It is queued (or saved as a draft) and nothing prints: a person prints it from Label Wrangler. Preview first.',
    inputSchema: runSchema() },
];
function runSchema() {
  return { type: 'object', additionalProperties: false, required: ['templateId', 'packageTag', 'quantity'], properties: {
    templateId: { type: 'string', description: 'Design id from list_designs.' },
    packageTag: { type: 'string', description: 'Package tag from search_products.' },
    quantity: { type: 'integer', minimum: 1, description: 'Labels to make.' },
    values: { type: 'object', additionalProperties: { type: 'string' }, description: 'Typed text for parts of the design, the same on every label (part names from list_designs).' },
    name: { type: 'string', description: 'Run name. Default: product - M/D/YY.' },
    status: { type: 'string', enum: ['queued', 'draft'], description: 'Default queued.' },
    notes: { type: 'string' },
    allowReprints: { type: 'boolean', description: 'For designs with a code per unit: reuse Retail IDs printed before once unprinted ones run out. Default false.' },
  } };
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function asRow(input: unknown): Row {
  const out: Row = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v; else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

async function search(agent: AgentPrincipal, query: string) {
  const url = new URL('/api/nabis/search', ORIGIN());
  url.searchParams.set('q', query);
  const res = await searchPackages(asAgentRequest(new NextRequest(url), agent.user));
  const data = await res.json() as { packages?: unknown[]; detailsIncomplete?: boolean; error?: string };
  if (!res.ok) throw new OfficeError(data.error || 'Manifest search failed. Try again.', res.status);
  const raw = Array.isArray(data.packages) ? data.packages : [];
  return { rows: raw.map(asRow), missing: raw.map(r => !!r && typeof r === 'object' && 'detailsMissing' in r), incomplete: !!data.detailsIncomplete, error: data.error };
}

async function searchProducts(agent: AgentPrincipal, args: Args) {
  const query = text(args.query, 200);
  if (query.length < 2) throw new OfficeError('query needs at least 2 characters.');
  const found = await search(agent, query);
  const groups = new Map<string, { packageTag: string; product: string; brand: string; units: number; detailsMissing: boolean }>();
  found.rows.forEach((row, i) => {
    const key = packageKey(row);
    const g = groups.get(key) ?? { packageTag: key, product: row.itemName || row.productName || '', brand: row.brandName || '', units: 0, detailsMissing: false };
    g.units += 1; g.detailsMissing ||= found.missing[i];
    groups.set(key, g);
  });
  const packages = [...groups.values()];
  return { packages: packages.slice(0, 25), more: Math.max(0, packages.length - 25), detailsIncomplete: found.incomplete, ...(found.error ? { error: found.error } : {}) };
}

async function listDesigns(args: Args) {
  const q = text(args.search, 100);
  const like = '%' + q.replace(/[\\%_]/g, c => '\\' + c) + '%';
  const rows = await officeSql()`SELECT t.id, t.name, t.elements, f.name AS size, f.type, f.width, f.height, f.labels_across
    FROM templates t JOIN formats f ON f.id=t.format_id WHERE t.archived_at IS NULL AND t.name ILIKE ${like}
    ORDER BY t.updated_at DESC LIMIT 50`;
  return { designs: rows.map(r => ({ id: r.id, name: r.name, size: r.size, printer: r.type, width: r.width, height: r.height, across: r.labels_across ?? 1,
    parts: dynamicFieldNames({ elements: Array.isArray(r.elements) ? r.elements : [] }) })) };
}

async function listRuns(args: Args) {
  const q = text(args.search, 100);
  const like = '%' + q.replace(/[\\%_]/g, c => '\\' + c) + '%';
  const rows = await officeSql()`SELECT id, name, status, total_labels, printed_count, created_at FROM runs
    WHERE name ILIKE ${like} ORDER BY created_at DESC LIMIT 20`;
  return { runs: rows.map(r => ({ id: r.id, name: r.name, status: r.status, totalLabels: r.total_labels, printed: r.printed_count, createdAt: r.created_at, link: `${ORIGIN()}/runs/${r.id}` })) };
}

function shortDate(date = new Date()) {
  return date.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', year: '2-digit' });
}

async function run(agent: AgentPrincipal, args: Args, make: boolean) {
  const templateId = text(args.templateId, 200), tag = text(args.packageTag, 300);
  if (!templateId) throw new OfficeError('templateId is required (from list_designs).');
  if (!tag) throw new OfficeError('packageTag is required (from search_products).');
  const status = args.status === undefined ? 'queued' : args.status;
  if (status !== 'queued' && status !== 'draft') throw new OfficeError('status must be queued or draft.');
  if (args.values !== undefined && (!args.values || typeof args.values !== 'object' || Array.isArray(args.values))) throw new OfficeError('values must be an object of part name to text.');
  const design = await captureDesign(templateId);
  if (design.template.archivedAt) throw new OfficeError('That design is archived.', 409);
  const found = await search(agent, tag);
  const rows = found.rows.filter(r => packageKey(r) === tag);
  if (!rows.length) throw new OfficeError('Manifest has no package with that tag right now. Use search_products first.', 404);
  const { used, pending } = await retailHistory(rows.map(r => r.retailId).filter(Boolean));
  const plan = agentRunPlan({ template: design.template, format: design.format, rows, quantity: Number(args.quantity), values: args.values as Row | undefined, used, pending, allowReprints: args.allowReprints === true });
  if (!plan.ok) throw new OfficeError(plan.message + (plan.fields ? ` Parts on this design: ${plan.fields.join(', ')}.` : ''));
  const product = rows[0].itemName || rows[0].productName || tag;
  const name = text(args.name, 200) || `${product} - ${shortDate()}`;
  const summary = {
    name, design: design.template.name, product, packageTag: tag, labels: plan.sourceData.length, status,
    codePerUnit: plan.perUnit, unprintedUnits: plan.perUnit ? plan.freshUnits : undefined, reprints: plan.reprints,
    matched: plan.matched, leftBlank: plan.leftBlank, firstLabel: kioskLabelValues(plan.fieldMappings, plan.staticValues, plan.sourceData[0]),
    detailsMissing: found.missing.some(Boolean) || found.incomplete,
  };
  if (!make) return { preview: summary, note: 'Nothing was made. Call create_run with the same arguments to make it.' };
  const notes = [`Made by agent key “${agent.keyName}”.`, text(args.notes, 2000)].filter(Boolean).join('\n');
  validate({ name, templateId, staticValues: plan.staticValues, fieldMappings: plan.fieldMappings, dataSource: 'manifest', sourceData: plan.sourceData, mappedField: null, status, notes }, 'run', true);
  const now = new Date().toISOString();
  const id = `run-${randomUUID()}`;
  await db.insert(runs).values({
    id, designSnapshot: design, name, templateId, presetId: null, staticValues: plan.staticValues, fieldMappings: plan.fieldMappings,
    dataSource: 'manifest', sourceData: plan.sourceData, mappedField: null, status, totalLabels: plan.sourceData.length,
    printedCount: 0, notes, pinnedAt: null, createdAt: now, updatedAt: now, completedAt: null,
  });
  return { run: { id, ...summary, link: `${ORIGIN()}/runs/${id}` }, note: 'Nothing printed. Print it from Label Wrangler.' };
}

async function callTool(agent: AgentPrincipal, name: string, args: Args) {
  switch (name) {
    case 'search_products': return searchProducts(agent, args);
    case 'list_designs': return listDesigns(args);
    case 'list_runs': return listRuns(args);
    case 'preview_run': return run(agent, args, false);
    case 'create_run': return run(agent, args, true);
    default: throw new OfficeError(`Unknown tool ${name}`);
  }
}

const rpc = (id: unknown, result: unknown) => Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'Cache-Control': 'no-store' } });
const rpcError = (id: unknown, code: number, message: string, status = 200) =>
  Response.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, { status, headers: { 'Cache-Control': 'no-store' } });

/** POST /api/mcp (key in Authorization: Bearer) and /api/mcp/KEY (key in the address). */
export async function handleMcp(req: Request, key: string | null): Promise<Response> {
  const agent = await agentFromKey(key);
  if (!agent) return rpcError(null, -32001, 'Invalid or revoked Label Wrangler agent key.', 401);
  let msg: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Args };
  try {
    const raw = await req.text();
    if (raw.length > 200_000) return rpcError(null, -32600, 'Request too large', 413);
    msg = JSON.parse(raw);
  } catch { return rpcError(null, -32700, 'Parse error', 400); }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(null, -32600, 'Invalid request', 400);
  if (msg.id === undefined) return new Response(null, { status: 202 });
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Args;
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return rpc(msg.id, { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: {} },
        serverInfo: { name: 'label-wrangler', version: '1.0.0' },
        instructions: 'Label Wrangler makes label runs from Manifest packages. Find the package (search_products) and design (list_designs), check with preview_run, then create_run. Runs are queued, never printed: a person prints them in Label Wrangler.' });
    }
    case 'ping': return rpc(msg.id, {});
    case 'tools/list': return rpc(msg.id, { tools: TOOLS });
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {}) as Args;
      try {
        const result = await callTool(agent, name, args);
        return rpc(msg.id, { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result });
      } catch (error) {
        const message = error instanceof OfficeError ? error.message : 'Label Wrangler couldn’t do that just now. Try again.';
        if (!(error instanceof OfficeError)) console.error('Agent tool failed:', name, error instanceof Error ? error.message : 'Unknown error');
        return rpc(msg.id, { content: [{ type: 'text', text: message }], isError: true });
      }
    }
    default: return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export function mcpMethodNotAllowed() {
  return rpcError(null, -32000, 'Method not allowed. Use POST.', 405);
}
