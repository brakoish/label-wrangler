import { neon } from '@neondatabase/serverless';
import { plainCategory, type KioskCategory } from './plan';

// Older Manifest runs often saved the mapped product name without its brand or type.
export async function brandProducts(brand: string) {
  const products = new Map<string, KioskCategory>();
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  if (!process.env.MANIFEST_DATABASE_URL || !license) return products;
  const sql = neon(process.env.MANIFEST_DATABASE_URL);
  const rows = await sql`SELECT DISTINCT lower(trim(mi.item_name)) AS product, mi.product_category_name AS category
    FROM metrc_items mi JOIN brands b ON b.id=mi.brand_id
    WHERE mi.license_number=${license} AND lower(trim(b.name))=${brand} AND trim(mi.item_name)<>''`;
  for (const { product, category } of rows) {
    const type = plainCategory(category);
    const prior = products.get(product);
    products.set(product, prior && prior !== type ? 'Other' : type);
  }
  return products;
}

export async function manifestBrands(): Promise<string[]> {
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  if (!process.env.MANIFEST_DATABASE_URL || !license) return [];
  const sql = neon(process.env.MANIFEST_DATABASE_URL);
  const rows = await sql`SELECT DISTINCT trim(b.name) AS name
    FROM metrc_items mi JOIN brands b ON b.id=mi.brand_id
    WHERE mi.license_number=${license} AND trim(b.name)<>''
    ORDER BY name`;
  return rows.map(row => String(row.name));
}

export async function manifestProduct(packageTag: string) {
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  if (!process.env.MANIFEST_DATABASE_URL || !license) return null;
  const sql = neon(process.env.MANIFEST_DATABASE_URL);
  const [row] = await sql`SELECT trim(b.name) AS brand, coalesce(mi.item_name,mp.product_name) AS name
    FROM metrc_packages mp JOIN metrc_items mi
      ON mp.product_id=mi.metrc_item_id AND mp.license_number=mi.license_number
    JOIN brands b ON b.id=mi.brand_id
    WHERE mp.license_number=${license} AND mp.label=${packageTag} LIMIT 1`;
  return row && { brand: String(row.brand), name: String(row.name) };
}
