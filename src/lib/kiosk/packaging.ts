import type { LabelFormat, LabelTemplate, TextElement } from '../types';
import { kioskMappings, type KioskCategory } from './plan';
import type { DesignHistory } from './recommendations';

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

export function layoutStyle(format: LabelFormat, info: ReturnType<typeof inspectLabel>) {
  return { shape: format.shape, width: Math.max(format.width,format.height), height: Math.min(format.width,format.height),
    vertical: info.vertical, tac: info.tac, mg: info.columns.includes('thcMgG'),
    processor: info.covers.includes('processor'), weight: info.covers.includes('netWeight') };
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

// Build the same per-run layout for the design cards, proof and saved print snapshot.
export function kioskLayout(template: LabelTemplate, pack: Packaging): LabelTemplate {
  const weight = template.elements.find((e): e is TextElement => e.type === 'text' && !e.isStatic && e.fieldName === 'netWeight');
  if (!weight || template.thermalRenderMode !== 'bitmap-v1') return template;
  const needsWeight = !pack.onPack.includes('netWeight');
  const elements = template.elements.filter(e => needsWeight || e !== weight);
  // Only these two bitmap layouts reserve space beside the QR for serving details.
  const tall = weight.id === 'fit-17-7';
  if (pack.inhaled || (!tall && weight.id !== 'fit-15-9') ||
      elements.some(e => e.fieldName === 'servingSize' || e.fieldName === 'servingCount')) {
    return needsWeight ? template : { ...template, elements };
  }
  const size = !pack.onPack.includes('servingSize');
  const count = !pack.onPack.includes('servingCount');
  const details: TextElement[] = [];
  const detail = (fieldName: string, prefix: string, suffix: string, x: number, y: number, width: number, height: number) => {
    details.push({ ...weight, id: 'kiosk-' + fieldName, fieldName, content: '', prefix, suffix,
      x, y, width, height, charWidth: .7, fontSize: 7, minFontSize: 5.5, zIndex: template.elements.length + details.length });
  };
  if (tall) {
    // Rotated text extends left from x. Keep the full 99-dot QR and both footers clear.
    if (size) detail('servingSize','Serving: ','',201,11,181,24);
    const stack = [needsWeight && 'netWeight', count && 'servingCount', 'expirationDate'].filter(Boolean);
    const step = Math.floor(98 / stack.length);
    if (count) detail('servingCount','',' serv/pkg',174-step*stack.indexOf('servingCount'),11,80,step-1);
    const adjusted = elements.map(e => {
      if (e.type !== 'text' || !e.fieldName) return e;
      if (size) {
        const row = ['thcMgPackage','thcMgServing','cbdMgPackage','cbdMgServing'].indexOf(e.fieldName);
        if (row >= 0) return { ...e, x:320-23*row, height:21 };
        if (e.fieldName === 'lotNumber') return { ...e, x:227, height:25 };
      }
      const i = stack.indexOf(e.fieldName);
      return i < 0 ? e : { ...e, x:174-step*i, height:step-1 };
    });
    return { ...template, elements: [...adjusted, ...details] };
  }
  if (size) detail('servingSize','Serving: ','',11,121,count ? 160 : 268,16);
  if (count) detail('servingCount','',' serv/pkg',size ? 174 : 11,121,size ? 105 : 268,16);
  const adjusted = elements.map(e => {
    if (details.length && e.id === 'fit-15-1') return { ...e, y:63 };
    if (e.type !== 'text' || !e.fieldName) return e;
    if (e.fieldName === 'expirationDate' && !needsWeight) {
      return { ...e, x:11, width:268, textAlign:'left' as const, y:details.length ? 139 : 136, height:18 };
    }
    if (!details.length) return e;
    if (e.fieldName === 'productName') return { ...e, height:32 };
    if (e.fieldName === 'lotNumber') return { ...e, y:44 };
    if (e.fieldName === 'expirationDate' || e === weight) return { ...e, y:139, height:18, minFontSize:5.5 };
    if (/^(tac|thc|cbd)Mg(Package|Serving)$/.test(e.fieldName)) {
      return { ...e, y:e.fieldName.startsWith('tac') ? 66 : e.fieldName.startsWith('thc') ? 84 : 102, height:18 };
    }
    return e;
  });
  return { ...template, elements: [...adjusted, ...details] };
}

export function labelFieldError(key: string, value = ''): string {
  const v = value.trim();
  if (!v) return 'Enter a verified value.';
  if (/^(thc|cbd|tac)(Percent|MgG|MgServing|MgPackage)$/.test(key)) {
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(v) || !Number.isFinite(Number(v))) return 'Use a number of 0 or more, without units.';
    if (key.endsWith('Percent') && Number(v) > 100) return 'Enter a percentage from 0 to 100.';
    if (key.endsWith('MgG') && Number(v) > 1000) return 'Enter 0 to 1,000 mg/g.';
  }
  if (key === 'servingCount' && (!/^\d+(?:\.0+)?$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) < 1)) {
    return 'Enter a whole number of servings, at least 1.';
  }
  if (key === 'netWeight' || key === 'servingSize') {
    const amount = v.match(/^(\d*\.?\d+)(?:\/([1-9]\d*))?\s*(.+)$/);
    const unit = amount?.[3] ?? '';
    const measured = /^(mg|g|kg|grams?|oz|lb|ml|l|fl\.?\s*oz\.?|ct|count|pieces?|pcs?|units?)$/i.test(unit);
    const serving = key === 'servingSize' && /^(?:gumm(?:y|ies)|churros?|bites?|drops?|squares?|cookies?|tbsp|tsp|capsules?|chews?|slices?|sprays?|puffs?|pieces?|tablespoons?|teaspoons?|mints?|cand(?:y|ies)|lozenges?|tablets?|chips?|bars?)(?:\s*\(\d*\.?\d+\s*(?:mg|g|ml)\))?$/i.test(unit);
    if (!amount || !Number.isFinite(Number(amount[1])) || Number(amount[1]) <= 0 || !(measured || serving)) {
      return key === 'netWeight' ? 'Include a positive amount and unit, like 3.5 g or 10 ct.' : 'Use a serving amount, like 1 gummy or 5 mL.';
    }
  }
  return '';
}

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

export function servingAmount(source = '') {
  if (/^1 (each|serving)$/i.test(source)) return '';
  // The declared dose in parentheses is not a lab potency result.
  return source.replace(/^(\d*\.?\d+\s*(?:g|ml))\s*\(\d*\.?\d+\s*mg\s*THC\)$/i,'$1');
}

export function prepareRows(rows: Row[], edits: Row): Row[] {
  const typed = Object.fromEntries(Object.entries(edits).filter(([k,v]) => Object.hasOwn(editable,k) && typeof v === 'string').map(([k,v]) => [k,v.trim()]));
  return rows.map(row => {
    const next = { ...row, ...typed };
    next.productName = (next.productName || next.itemName || '').trim();
    if (!typed.servingSize && next.servingSize) next.servingSize = servingAmount(next.servingSize);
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
  byCategory?: Partial<Record<KioskCategory, DesignHistory>>;
  previous?: { templateId: string; formatId: string | null } | null;
  last: { templateId: string; packaging: Packaging } | null;
}

export function matchesBrand(allowed: readonly string[] | undefined, brand: string) {
  return !allowed?.length || allowed.some(name => name.trim().toLowerCase() === brand.trim().toLowerCase());
}
