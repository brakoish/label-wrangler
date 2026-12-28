import { body, json, browserFailure, OfficeError } from '@/lib/office/http';
import { officeSql } from '@/lib/office/db';
import { requireKiosk } from '@/lib/kiosk/server';
import { brandHistory, retailHistory } from '@/lib/kiosk/history.server';
import { requireUser } from '@/lib/office/auth';
import { cleanCategories } from '@/lib/kiosk/plan';

// New Run needs only the historical design, never another package's IDs or answers.
export async function GET(req: Request) {
  try {
    await requireUser(req, 'print');
    const params = new URL(req.url).searchParams;
    const brand = params.get('brand')?.trim(), product = params.get('product')?.trim();
    const [category] = cleanCategories([params.get('category')]);
    if (!brand || !product || !category) throw new OfficeError('Pick a Manifest product first.');
    const prior = (await brandHistory(brand,product))[category];
    return json(prior ? {templateId:prior.templateId, product:prior.product, design:prior.design, style:prior.style} : null);
  } catch (error) { return browserFailure(error); }
}

export async function POST(req: Request) {
  try {
    await requireKiosk(req);
    const { ids, product, brand, countsOnly } = await body(req, 4_000_000);
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new OfficeError('Check the Retail IDs.');
    if (countsOnly === true) {
      const {used,pending} = await retailHistory(ids);
      return json({used,pending});
    }
    if (typeof product !== 'string' || typeof brand !== 'string') {
      throw new OfficeError('Pick a Manifest product first.');
    }
    const sql = officeSql();
    const [history, byCategory, [last]] = await Promise.all([
      retailHistory(ids),
      brandHistory(brand, product),
      sql`SELECT k.template_id AS "templateId", r.design_snapshot->'kiosk'->'packaging' AS packaging
        FROM kiosk_runs k JOIN runs r ON r.id=k.run_id
        WHERE k.stage='approved' AND k.product_name=${product}
          AND (r.printed_count>0 OR EXISTS (SELECT 1 FROM run_print_events e WHERE e.run_id=r.id AND e.event_type IN ('sent','confirmed'))
            OR EXISTS (SELECT 1 FROM office_requests o JOIN office_jobs j ON j.request_id=o.id WHERE o.run_id=r.id AND j.state='sent_to_printer'))
          AND r.design_snapshot->'kiosk'->>'brand'=${brand}
          AND r.design_snapshot->'kiosk'->'packaging' IS NOT NULL
        ORDER BY k.created_at DESC LIMIT 1`,
    ]);
    return json({ ...history, byCategory, last: last ?? null });
  } catch (error) { return browserFailure(error); }
}
