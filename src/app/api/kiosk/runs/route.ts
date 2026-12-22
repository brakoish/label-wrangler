import { printedSpans } from '@/lib/runProgress';
import { retailHistory } from '@/lib/kiosk/history.server';
import { manifestProduct } from '@/lib/kiosk/brands.server';
import { conditional, editable, gaps, inspectLabel, kioskLayout, kioskRoll, labelFieldError, matchesBrand, orderUnits, prepareRows, type Packaging } from '@/lib/kiosk/packaging';
import { cleanCategories, kioskLabelValues } from '@/lib/kiosk/plan';
import { kioskProof } from '@/lib/kiosk/proof.server';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { body, json, browserFailure, OfficeError } from '@/lib/office/http';
import { officeSql } from '@/lib/office/db';
import { db } from '@/lib/db';
import { runs } from '@/lib/db/schema';
import { captureDesign } from '@/lib/runDesign.server';
import { validate } from '@/lib/validation';
import { officeSummaryQuery } from '@/lib/runListQueries.server';
import { officeDeliverySummary, type OfficeJobLike } from '@/lib/officeRange';
import { requireKiosk } from '@/lib/kiosk/server';
import { KIOSK_RUN_LIMIT, isMissingTable, kioskRunData, kioskRunName, kioskTestCount } from '@/lib/kiosk/plan';

export const maxDuration = 60;

function rowsFrom(value: unknown): Record<string, string>[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > KIOSK_RUN_LIMIT) throw new OfficeError('Pick a product first.');
  return value.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new OfficeError('Invalid product details');
    const entries = Object.entries(row as Record<string, unknown>);
    if (entries.length > 500) throw new OfficeError('Invalid product details');
    const out: Record<string, string> = {};
    for (const [key, v] of entries) {
      if (key.length > 200) throw new OfficeError('Invalid product details');
      if (v === null || v === undefined) continue;
      if (typeof v !== 'string' || v.length > 20000) throw new OfficeError('Invalid product details');
      out[key] = v;
    }
    return out;
  });
}
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/**
 * POST: a kiosk print. Makes a normal run (so it's in Runs and its history)
 * from a kiosk design and the picked product, and records it as a kiosk run
 * with an optional test. Printing then goes through the office
 * printer's own endpoints, exactly like a run made in New run.
 */
export async function POST(req: Request) {
  try {
    const user = await requireKiosk(req);
    const data = await body(req, 4_000_000);
    if (typeof data.templateId !== 'string' || !data.templateId || data.templateId.length > 200) throw new OfficeError('Pick a label first.');
    if (!Number.isSafeInteger(data.quantity) || Number(data.quantity) < 1 || Number(data.quantity) > KIOSK_RUN_LIMIT) throw new OfficeError('Choose how many labels: a whole number of 1 or more.');
    const quantity = Number(data.quantity);
    const rows = rowsFrom(data.rows);
    const packageKey = text(data.packageKey, 300);
    if (!packageKey) throw new OfficeError('Pick a product first.');
    const productName = text(data.productName, 200);
    const category = text(data.category, 100);
    const sql = officeSql();
    const allowed = await sql`SELECT b.brands FROM kiosk_designs k JOIN templates t ON t.id=k.template_id LEFT JOIN kiosk_design_brands b ON b.template_id=k.template_id WHERE k.template_id=${data.templateId} AND t.archived_at IS NULL`;
    if (!allowed.length) throw new OfficeError('That label isn’t on the kiosk any more. Pick another one.', 409);
    const brand = rows[0].brandName ?? '';
    if (!matchesBrand(allowed[0].brands, brand)) {
      throw new OfficeError('That design is restricted to a different Manifest brand. Choose another design.', 409);
    }
    const design = await captureDesign(data.templateId);
    if (design.format.type !== 'thermal') throw new OfficeError('That label isn’t for the office label printer. Ask a manager.', 409);
    if (allowed[0].brands?.length || !kioskRoll(design.format, '')) {
      const product = await manifestProduct(packageKey);
      if (!product || !matchesBrand([brand], product.brand) || !kioskRoll(design.format, product.brand, product.name)) {
        throw new OfficeError('Choose a roll available for this Manifest product.', 409);
      }
    }
    const packaging = data.packaging as Packaging;
    if (!packaging || !cleanCategories([packaging.category]).length || typeof packaging.inhaled !== 'boolean' ||
      typeof packaging.tac !== 'boolean' || (packaging.mgG !== undefined && typeof packaging.mgG !== 'boolean') ||
      (packaging.marketed !== undefined && typeof packaging.marketed !== 'boolean') ||
      !Array.isArray(packaging.onPack) || packaging.onPack.some(k => typeof k !== 'string') ||
      (packaging.notApplicable !== undefined && (!Array.isArray(packaging.notApplicable) ||
        packaging.notApplicable.some(k => !conditional.includes(k) || packaging.onPack.includes(k))))) {
      throw new OfficeError('Check the packaging first.');
    }
    design.template = kioskLayout(design.template, packaging);
    const info = inspectLabel(design.template);
    const missing = gaps(info, packaging);
    if (missing.length) throw new OfficeError('This design is missing ' + missing.join(', ') + '.');
    const { used, pending } = await retailHistory(rows.map(row => row.retailId).filter(Boolean));
    const busy = new Set(pending);
    const units = orderUnits(rows.filter(row => !busy.has(row.retailId)), used);
    const chosen = units.slice(0, quantity);
    if (chosen.length < quantity || chosen.some((row, i) => row.retailId !== (data.selected as string[])?.[i])) {
      throw new OfficeError('Retail ID history changed. Select the product again to refresh the preview.', 409);
    }
    if (!(data.edits as Record<string,string>)?.productName?.trim() && !chosen[0].productName?.trim()) throw new OfficeError('Enter a product name.');
    const prepared = prepareRows(chosen, (data.edits ?? {}) as Record<string, string>);
    for (const row of prepared) {
      if (!row.brandName?.trim()) throw new OfficeError('Enter a brand.');
      for (const key of info.columns) {
        const issue = labelFieldError(key, row[key]);
        if (issue) throw new OfficeError((editable[key] || key) + ' · ' + issue);
      }
    }
    const filled = kioskRunData(design.template, prepared, quantity, design.format);
    if (!filled.ok) throw new OfficeError(filled.message, 400);
    if (design.template.thermalRenderMode === 'bitmap-v1') {
      const lanes = filled.sourceData.slice(0,design.format.labelsAcross || 1).map(row => kioskLabelValues(filled.fieldMappings, filled.staticValues, row));
      const proof = await kioskProof(design.template, design.format, lanes);
      if (!proof.bitmap.zpl || proof.bitmap.pixelDigest !== data.previewDigest) {
        throw new OfficeError('The label no longer matches its preview. Review it again before printing.',409);
      }
      design.template = proof.template;
    }
    const name = kioskRunName(productName || rows[0].itemName || rows[0].productName || '');
    // The same checks every new run passes (src/lib/validation.ts).
    validate({ name, templateId: data.templateId, staticValues: filled.staticValues, fieldMappings: filled.fieldMappings, dataSource: 'manifest', sourceData: filled.sourceData, mappedField: null, status: 'queued' }, 'run', true);
    const now = new Date().toISOString();
    const id = `run-${randomUUID()}`;
    const testCount = data.test === true ? kioskTestCount(quantity, design.format.labelsAcross ?? 1) : 0;
    const stage = testCount ? 'test' : 'approved';
    const snapshot = { ...design, kiosk: { brand, packaging, testCount } };
    await db.insert(runs).values({
      id, designSnapshot: snapshot, name, templateId: data.templateId, presetId: null,
      staticValues: filled.staticValues, fieldMappings: filled.fieldMappings, dataSource: 'manifest',
      sourceData: filled.sourceData, mappedField: null, status: 'queued', totalLabels: filled.sourceData.length,
      printedCount: 0, notes: null, pinnedAt: null, createdAt: now, updatedAt: now, completedAt: null,
    });
    // The original table requires a positive count. The snapshot records zero when skipping.
    try {
      await sql`INSERT INTO kiosk_runs(run_id,template_id,user_id,package_key,product_name,category,quantity,test_count,stage)
        VALUES(${id},${data.templateId},${user.id}::uuid,${packageKey},${productName},${category},${quantity},${testCount || quantity},${stage})`;
    } catch (error) {
      // Nothing was printed yet: take the run back out so no half-made print is left.
      await db.delete(runs).where(eq(runs.id, id)).catch(() => {});
      if (isMissingTable(error)) throw new OfficeError('Kiosk mode isn’t set up yet. Ask a manager.', 409);
      throw error;
    }
    return json({ run: { id, name, totalLabels: filled.sourceData.length }, testCount, stage }, 201);
  } catch (error) { return browserFailure(error); }
}

interface ListRow { id: string; name: string; template_name: string | null; format_type: string | null; total_labels: number; printed_count: number; status: string; created_at: string; stage: string | null; test_count: number | null; product_name: string | null; kiosk_at: string | null }

/**
 * GET ?product=KEY&name=ITEM: what's been run for a product (kiosk prints of
 * it, and runs made from its Manifest data in New run). Without a product: this
 * kiosk's prints since `since` (default the last day). Each with what the
 * office printer did, read-only.
 */
export async function GET(req: Request) {
  try {
    const user = await requireKiosk(req);
    const params = new URL(req.url).searchParams;
    const product = (params.get('product') ?? '').slice(0, 300);
    const item = (params.get('name') ?? '').trim().slice(0, 200);
    const sinceRaw = params.get('since');
    const since = sinceRaw && Number.isFinite(Date.parse(sinceRaw)) ? new Date(sinceRaw) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const sql = officeSql();
    const like = item ? `${item.replace(/[\\%_]/g, (c) => '\\' + c)} - %` : '';
    let rows: ListRow[];
    try {
      rows = (product
        ? await sql`SELECT r.id, r.name, coalesce(r.design_snapshot->'template'->>'name', t.name) AS template_name,
            r.design_snapshot->'format'->>'type' AS format_type, r.total_labels, r.printed_count, r.status, r.created_at,
            k.stage, coalesce((r.design_snapshot->'kiosk'->>'testCount')::int,k.test_count) AS test_count, k.product_name, k.created_at AS kiosk_at
          FROM runs r LEFT JOIN kiosk_runs k ON k.run_id=r.id LEFT JOIN templates t ON t.id=r.template_id
          WHERE r.id IN (
            SELECT run_id FROM kiosk_runs WHERE package_key=${product}
            UNION
            SELECT m.id FROM (SELECT id, name, source_data FROM runs WHERE data_source='manifest' ORDER BY created_at DESC LIMIT 300) m
            WHERE m.source_data->0->>'packageTag'=${product} OR m.source_data->0->>'tag'=${product} OR (${like}<>'' AND m.name ILIKE ${like})
          )
          ORDER BY r.created_at DESC LIMIT 20`
        : await sql`SELECT r.id, r.name, coalesce(r.design_snapshot->'template'->>'name', t.name) AS template_name,
            r.design_snapshot->'format'->>'type' AS format_type, r.total_labels, r.printed_count, r.status, r.created_at,
            k.stage, coalesce((r.design_snapshot->'kiosk'->>'testCount')::int,k.test_count) AS test_count, k.product_name, k.created_at AS kiosk_at
          FROM kiosk_runs k JOIN runs r ON r.id=k.run_id LEFT JOIN templates t ON t.id=r.template_id
          WHERE k.created_at > ${since.toISOString()}::timestamptz
          ORDER BY k.created_at DESC LIMIT 30`) as ListRow[];
    } catch (error) {
      if (isMissingTable(error)) throw new OfficeError('Kiosk mode isn’t set up yet. Ask a manager.', 409);
      throw error;
    }
    const rolls = new Map<string, {width:number; height:number; shape?:string; labelsAcross?:number}>();
    if (rows.length) {
      const eligible = await sql`SELECT r.id, r.design_snapshot->'format' AS format, r.design_snapshot->'kiosk'->>'brand' AS brand, k.product_name
        FROM runs r JOIN kiosk_designs d ON d.template_id=r.template_id
        LEFT JOIN kiosk_runs k ON k.run_id=r.id
        LEFT JOIN kiosk_design_brands b ON b.template_id=d.template_id
        WHERE r.id=ANY(${rows.map(row => row.id)}::text[])
          AND (${product}='' OR coalesce(k.package_key,r.source_data->0->>'packageTag',r.source_data->0->>'tag')=${product})
          AND (coalesce(cardinality(b.brands),0)=0 OR r.design_snapshot->'kiosk'->>'brand'=ANY(b.brands))`;
      for (const row of eligible) {
        if (!row.format || !kioskRoll(row.format, row.brand ?? '', row.product_name ?? '')) continue;
        const { width, height, shape, labelsAcross } = row.format;
        rolls.set(row.id, { width, height, shape, labelsAcross });
      }
    }
    const ids = rows.map((row) => row.id);
    const byRun = new Map<string, OfficeJobLike[]>();
    const sent = new Map<string, { from: number; to: number }[]>();
    if (ids.length) {
      const [jobs, events] = await Promise.all([
        officeSummaryQuery(sql, user.id, ids, [], []),
        sql`SELECT DISTINCT run_id, range_from, range_to FROM run_print_events
            WHERE run_id=ANY(${ids}::text[]) AND event_type IN ('sent','confirmed')`,
      ]);
      for (const event of events) {
        const spans = sent.get(event.run_id) ?? [];
        spans.push({ from: Number(event.range_from), to: Number(event.range_to) });
        sent.set(event.run_id, spans);
      }
      for (const job of jobs) {
        const list = byRun.get(String(job.run_id)) ?? [];
        list.push({ ...(job.id ? { id: String(job.id), requestId: String(job.request_id) } : {}), from: Number(job.range_from), to: Number(job.range_to), state: String(job.state), review: job.review === true, reason: typeof job.reason === 'string' ? job.reason : null });
        byRun.set(String(job.run_id), list);
      }
    }
    return json({
      runs: rows.map((row) => {
        const jobs = byRun.get(row.id) ?? [];
        const summary = officeDeliverySummary(jobs, Number(row.total_labels));
        // Older Manifest runs may only have progress and send events. Keep these out of the office resume plan.
        const ranges = [...(sent.get(row.id) ?? []), ...jobs.filter(j => j.state === 'sent_to_printer' && !j.review)];
        const sentCount = printedSpans(row.printed_count, ranges, row.total_labels).reduce((n, s) => n + s.to - s.from + 1, 0);
        return {
          id: row.id, name: row.name, designName: row.template_name ?? '', thermal: row.format_type === 'thermal' && rolls.has(row.id), roll: rolls.get(row.id),
          sentCount, totalLabels: Number(row.total_labels), status: row.status, createdAt: row.kiosk_at ? new Date(row.kiosk_at).toISOString() : row.created_at,
          kiosk: row.stage ? { stage: row.stage, testCount: Number(row.test_count), productName: row.product_name ?? '' } : null,
          office: { sent: summary.sent, onTheWay: summary.onTheWay, failedLabels: summary.failedLabels, anySent: (byRun.get(row.id) ?? []).length > 0 },
        };
      }),
    });
  } catch (error) { return browserFailure(error); }
}
