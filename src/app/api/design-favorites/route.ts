import { kioskAccess } from '@/lib/kiosk/server';
import { cleanCategories, isMissingTable } from '@/lib/kiosk/plan';
import { officeSql } from '@/lib/office/db';
import { body, browserFailure, json, OfficeError } from '@/lib/office/http';

export async function GET(req: Request) {
  try {
    const access = await kioskAccess(req);
    const favorites = await officeSql()`SELECT brand, category, template_id AS "templateId" FROM design_favorites
      WHERE NOT ${access.kiosk}::boolean OR template_id IN (SELECT template_id FROM kiosk_designs)
      ORDER BY brand_key, category`;
    return json({ favorites, canEdit: access.manager && access.user.can_edit });
  } catch (error) {
    if (isMissingTable(error)) return json({ favorites: [], canEdit: false });
    return browserFailure(error);
  }
}

export async function PUT(req: Request) {
  try {
    const access = await kioskAccess(req);
    if (!access.manager || !access.user.can_edit) throw new OfficeError('Only managers can change design favorites.', 403);
    const data = await body(req, 2048);
    const brand = typeof data.brand === 'string' ? data.brand.trim() : '';
    const [category] = cleanCategories([data.category]);
    if (!brand || brand.length > 300 || !category) throw new OfficeError('Choose a brand and product type.');
    const sql = officeSql();
    if (data.templateId === null) {
      await sql`DELETE FROM design_favorites WHERE brand_key=lower(${brand}) AND category=${category}`;
    } else {
      if (typeof data.templateId !== 'string' || !data.templateId) throw new OfficeError('Choose a design.');
      const saved = await sql`INSERT INTO design_favorites(brand, category, template_id)
        SELECT ${brand}, ${category}, id FROM templates WHERE id=${data.templateId} AND archived_at IS NULL
        ON CONFLICT (brand_key, category) DO UPDATE SET template_id=excluded.template_id RETURNING template_id`;
      if (!saved.length) throw new OfficeError('Choose an active design.', 409);
    }
    return json({ok:true});
  } catch (error) { return browserFailure(error); }
}
