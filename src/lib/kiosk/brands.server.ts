import { neon } from '@neondatabase/serverless';

export async function manifestBrands(packageTag?: string): Promise<string[]> {
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  if (!process.env.MANIFEST_DATABASE_URL || !license) return [];
  const sql = neon(process.env.MANIFEST_DATABASE_URL);
  const rows = await sql`SELECT DISTINCT trim(b.name) AS name
    FROM metrc_items mi JOIN brands b ON b.id=mi.brand_id
    WHERE mi.license_number=${license} AND trim(b.name)<>''
      AND (${packageTag ?? null}::text IS NULL OR EXISTS (
        SELECT 1 FROM metrc_packages mp WHERE mp.license_number=mi.license_number
          AND mp.product_id=mi.metrc_item_id AND mp.label=${packageTag ?? null}))
    ORDER BY name`;
  return rows.map(row => String(row.name));
}
