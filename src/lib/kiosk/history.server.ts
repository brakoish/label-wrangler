import { officeSql } from '../office/db';
import { brandProducts } from './brands.server';
import { plainCategory } from './plan';
import type { PrintHistory } from './packaging';

// Design hints only. Never reuse another product's packaging or Retail IDs.
export async function brandHistory(name: string) {
  const brand = name.trim().toLowerCase();
  const byCategory: NonNullable<PrintHistory['byCategory']> = {};
  if (!brand) return byCategory;
  const sql = officeSql();
  const products = await brandProducts(brand).catch(() => null);
  const rows = await sql`WITH sends AS (
      SELECT run_id, created_at::timestamptz AS sent_at, range_from FROM run_print_events
        WHERE event_type IN ('sent','confirmed')
      UNION ALL
      SELECT o.run_id, j.updated_at, j.range_from FROM office_jobs j
        JOIN office_requests o ON o.id=j.request_id WHERE j.state='sent_to_printer'
    ), latest AS (
      SELECT DISTINCT ON (run_id) * FROM sends ORDER BY run_id, sent_at DESC
    ), printed AS (
      SELECT r.template_id, t.name AS design,
        coalesce(nullif(k.product_name,''), unit->>'productName', r.static_values->>'productName') AS product,
        lower(trim(coalesce(r.design_snapshot->'kiosk'->>'brand', unit->>'brandName',''))) AS brand,
        coalesce(nullif(k.category,''),unit->>'category') AS category,
        coalesce(s.sent_at,r.completed_at::timestamptz,r.created_at::timestamptz) AS printed_at
      FROM runs r JOIN templates t ON t.id=r.template_id
      LEFT JOIN latest s ON s.run_id=r.id LEFT JOIN kiosk_runs k ON k.run_id=r.id
      CROSS JOIN LATERAL (SELECT r.source_data->(coalesce(s.range_from,1)-1) AS unit) u
      WHERE r.data_source='manifest' AND (s.run_id IS NOT NULL OR r.printed_count>0)
        AND k.stage IS DISTINCT FROM 'stopped'
    )
    SELECT template_id, design, product, brand, category FROM printed
    WHERE brand=${brand} OR (brand='' AND lower(trim(product))=ANY(${products ? [...products.keys()] : []}::text[]))
    ORDER BY printed_at DESC`;
  for (const row of rows) {
    const product = row.product?.trim();
    if (!product || (row.brand && row.brand !== brand)) continue;
    const known = products?.get(product.toLowerCase());
    if (!row.brand && !known) continue;
    const type = row.category ? plainCategory(row.category) : known;
    if (!type || type === 'Other') continue;
    byCategory[type] ??= { templateId: row.template_id, design: row.design, product };
  }
  return byCategory;
}

// Legacy Manifest runs often retain only the mapped columns, with no package tag.
// Match the actual Retail IDs and sent ranges, never a name or a planned quantity.
export async function retailHistory(ids: string[]): Promise<Pick<PrintHistory, 'used' | 'pending' | 'previous'>> {
  const sql = officeSql();
  const rows = await sql`WITH wanted AS (SELECT DISTINCT unnest(${ids}::text[]) AS id),
    spans AS (
      SELECT run_id, range_from AS lo, range_to AS hi, true AS sent
        FROM run_print_events WHERE event_type IN ('sent','confirmed')
      UNION ALL
      SELECT r.run_id, j.range_from, j.range_to, j.state='sent_to_printer'
        FROM office_requests r JOIN office_jobs j ON j.request_id=r.id
        WHERE j.state IN ('queued','claimed','submitted','needs_review','sent_to_printer')
    ), matched AS (
      SELECT w.id, r.id AS run_id, u.n, r.printed_count
      FROM runs r CROSS JOIN LATERAL jsonb_array_elements(r.source_data) WITH ORDINALITY u(row_data,n)
      JOIN wanted w ON w.id=u.row_data->>'retailId'
      WHERE r.data_source='manifest'
    ), activity AS (
      SELECT m.id, m.run_id, m.n <= m.printed_count OR coalesce(s.sent,false) AS sent, s.sent=false AS pending
      FROM matched m LEFT JOIN spans s ON s.run_id=m.run_id AND m.n BETWEEN s.lo AND s.hi
      WHERE m.n <= m.printed_count OR s.run_id IS NOT NULL
    ), recent AS (
      SELECT r.template_id, r.design_snapshot->'format'->>'id' AS format_id
      FROM runs r WHERE r.id IN (SELECT run_id FROM activity WHERE sent)
      ORDER BY r.created_at DESC LIMIT 1
    )
    SELECT a.id, bool_or(a.sent) AS sent, bool_or(a.pending) AS pending, recent.template_id, recent.format_id
    FROM activity a LEFT JOIN recent ON true GROUP BY a.id, recent.template_id, recent.format_id`;
  return {
    previous: rows[0]?.template_id ? { templateId: rows[0].template_id, formatId: rows[0].format_id } : null,
    used: rows.filter(r => r.sent).map(r => String(r.id)),
    pending: rows.filter(r => r.pending).map(r => String(r.id)),
  };
}
