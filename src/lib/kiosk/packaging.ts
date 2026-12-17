import type { LabelFormat, LabelTemplate } from '../types';
import { kioskMappings, type KioskCategory } from './plan';

type Row = Record<string, string>;
type Layout = Pick<LabelTemplate, 'elements'>;

export const packageFields: Row = {
  netWeight: 'Net weight or quantity', processor: 'Processor, license, location and contact',
  ingredients: 'Ingredients and allergens', storage: 'Storage instructions', warnings: 'Required warnings',
  servingSize: 'Serving size', servingCount: 'Servings per package', instructions: 'Directions for use',
  nutrition: 'Nutrition or supplement facts, if applicable', solvents: 'Solvents, if used',
  marketed: 'Other marketed cannabinoids, if any',
};

export function checklist(category: KioskCategory, inhaled: boolean) {
  return ['netWeight', 'processor', 'ingredients', 'storage', 'warnings',
    ...(!inhaled ? ['servingSize', 'servingCount', 'instructions'] : []),
    ...(category === 'Edible' || category === 'Other' ? ['nutrition'] : []),
    'solvents'];
}

export function kioskRoll(f: Pick<LabelFormat, 'width' | 'height' | 'shape'>, brand: string, product = '') {
  const teyo = brand.trim().toLowerCase() === 'teyo';
  const [w,h] = [Math.max(f.width,f.height), Math.min(f.width,f.height)];
  if (f.shape === 'circle') return teyo && w === 1.25 && h === 1.25 &&
    /(?:^|[^\w.])2(?:\.0+)?\s*(?:g|grams?)\b/i.test(product) && /\bjars?\b/i.test(product);
  return (w === 1.5 && h === .5) || (w === 2 && h === 1) || (teyo && w === 3 && h === 2);
}

export const editable: Row = {
  brandName: 'Brand', productName: 'Product name', expirationDate: 'Expiration date', lotNumber: 'Lot number',
  thcPercent: 'THC %', cbdPercent: 'CBD %', tacPercent: 'TAC %',
  thcMgG: 'THC mg/g', cbdMgG: 'CBD mg/g', tacMgG: 'TAC mg/g',
  thcMgPackage: 'THC mg/package', cbdMgPackage: 'CBD mg/package', tacMgPackage: 'TAC mg/package',
  thcMgServing: 'THC mg/serving', cbdMgServing: 'CBD mg/serving', tacMgServing: 'TAC mg/serving',
  manufacturedDate: 'Manufacture date', batchNumber: 'Batch number', strain: 'Strain',
  ...packageFields,
};

export function inspectLabel(template: Layout) {
  const mappings = kioskMappings(template, []);
  const columns = Object.values(mappings).flatMap(m => m.csvColumn ? [m.csvColumn] : []);
  const has = (key: string) => columns.includes(key);
  const fixed = template.elements.flatMap(e => e.isStatic && e.type === 'text' ? [e.content] : []).join(' ');
  const covers = Object.keys(packageFields).filter(has);
  if (/\bnet\s*(wt|weight)\b.*\d/i.test(fixed)) covers.push('netWeight');
  if (/OCM-(MICR|PROC)-/i.test(fixed) && /\b\d{5}\b/.test(fixed) && /@|\d{3}[-. ]\d{3}[-. ]\d{4}/.test(fixed)) covers.push('processor');
  if (/ingredients?\s*:/i.test(fixed)) covers.push('ingredients');
  if (/store in|storage:|refrigerate/i.test(fixed)) covers.push('storage');
  if (/instructions?\s*:/i.test(fixed)) covers.push('instructions');
  const vertical = template.elements.filter(e => e.type === 'text' && e.rotation % 180 !== 0).length > template.elements.filter(e => e.type === 'text').length / 2;
  const retail = template.elements.some(e => e.type === 'qr' && !e.isStatic && e.fieldName && mappings[e.fieldName]?.csvColumn === 'retailId');
  const tac = columns.some(c => /^(tac|totalActiveCannabinoids)/.test(c));
  return { columns, covers, vertical, retail, tac, fixed, image: template.elements.some(e => e.type === 'image') };
}

export interface Packaging {
  category: KioskCategory;
  inhaled: boolean;
  onPack: string[];
  tac: boolean;
  notApplicable?: string[];
  marketed?: boolean;
  mgG?: boolean;
}

export const conditional = ['solvents', 'nutrition'];

export function labelNeeds(pack: Packaging) {
  return [...checklist(pack.category, pack.inhaled), ...(pack.marketed ? ['marketed'] : [])]
    .filter(k => !pack.onPack.includes(k) && !(conditional.includes(k) && pack.notApplicable?.includes(k)));
}

export function gaps(info: ReturnType<typeof inspectLabel>, pack: Packaging) {
  const potency = pack.inhaled ? ['thcPercent','cbdPercent'] : ['thcMgPackage','thcMgServing','cbdMgPackage','cbdMgServing'];
  const need = ['productName', 'expirationDate', ...potency].filter(c => !info.columns.includes(c)).map(c => editable[c]);
  if (!info.retail) need.push('Retail ID QR');
  if (pack.tac && !info.tac) need.push('TAC');
  if (pack.inhaled && pack.mgG) {
    for (const k of ['thcMgG','cbdMgG', ...(pack.tac ? ['tacMgG'] : [])]) if (!info.columns.includes(k)) need.push(editable[k]);
  }
  for (const key of labelNeeds(pack)) if (!info.covers.includes(key)) need.push(packageFields[key]);
  return need;
}

export function prepareRows(template: Layout, rows: Row[], edits: Row): Row[] {
  const separate = inspectLabel(template).columns.includes('brandName');
  const typed = Object.fromEntries(Object.entries(edits).filter(([k,v]) => Object.hasOwn(editable,k) && typeof v === 'string').map(([k,v]) => [k,v.trim()]));
  return rows.map(row => {
    const next = { ...row, ...typed };
    const name = (next.productName || next.itemName || '').trim();
    const brand = next.brandName?.trim();
    next.productName = !separate && brand && !name.toLowerCase().includes(brand.toLowerCase()) ? brand + ' ' + name : name;
    return next;
  });
}

/** Stable within each group. Keep one row per Retail ID even for replacement labels. */
export function orderUnits(rows: Row[], used: string[]) {
  const seen = new Set<string>(), printed = new Set(used);
  const fresh: Row[] = [], repeats: Row[] = [];
  for (const row of rows) {
    const id = row.retailId?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    (printed.has(id) ? repeats : fresh).push(row);
  }
  return fresh.concat(repeats);
}

export interface PrintHistory {
  used: string[];
  pending: string[];
  byCategory?: Partial<Record<KioskCategory, { templateId: string; design: string; product: string }>>;
  previous?: { templateId: string; formatId: string | null } | null;
  last: { templateId: string; packaging: Packaging } | null;
}

export function matchesBrand(allowed: readonly string[] | undefined, brand: string) {
  return !allowed?.length || allowed.some(name => name.trim().toLowerCase() === brand.trim().toLowerCase());
}
