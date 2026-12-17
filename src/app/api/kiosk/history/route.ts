import { body, json, browserFailure, OfficeError } from '@/lib/office/http';
import { officeSql } from '@/lib/office/db';
import { requireKiosk } from '@/lib/kiosk/server';
import { brandHistory, retailHistory } from '@/lib/kiosk/history.server';

export async function POST(req: Request) {
  try {
    await requireKiosk(req);
    const { ids, product, brand } = await body(req, 4_000_000);
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string') || typeof product !== 'string' || typeof brand !== 'string') {
      throw new OfficeError('Pick a Manifest product first.');
    }
    const sql = officeSql();
    const [history, byCategory, [last]] = await Promise.all([
      retailHistory(ids),
      brandHistory(brand),
      sql`SELECT k.template_id AS "templateId", r.design_snapshot->'kiosk'->'packaging' AS packaging
        FROM kiosk_runs k JOIN runs r ON r.id=k.run_id
        WHERE k.stage <> 'stopped' AND k.product_name=${product}
          AND r.design_snapshot->'kiosk'->>'brand'=${brand}
          AND r.design_snapshot->'kiosk'->'packaging' IS NOT NULL
        ORDER BY k.created_at DESC LIMIT 1`,
    ]);
    return json({ ...history, byCategory, last: last ?? null });
  } catch (error) { return browserFailure(error); }
}
