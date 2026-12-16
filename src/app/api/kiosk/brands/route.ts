import { requireUser } from '@/lib/office/auth';
import { json, browserFailure } from '@/lib/office/http';
import { manifestBrands } from '@/lib/kiosk/brands.server';

export async function GET(req: Request) {
  try {
    await requireUser(req, 'edit');
    return json({ brands: await manifestBrands() });
  } catch (error) { return browserFailure(error); }
}
