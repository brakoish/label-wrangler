import { officeSql } from '../office/db';
import type { PrintHistory } from './packaging';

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
