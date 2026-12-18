/**
 * How an agent key's run is built from a Manifest product and a design, with
 * no browser or database in it so it can be tested on its own. Matches New
 * run's automatic matching (the kiosk's kioskMappings), New run's blank and
 * barcode checks, and the kiosk's Retail ID order (units never printed first).
 */
import type { FieldMapping, LabelFormat, LabelTemplate } from './types';
import { checkRunData, dynamicFieldNames } from './runDataCheck';
import { checkRunBarcodes } from './barcodeCheck';
import { friendlyFieldName } from './fieldLabels';
import { kioskMappings, perUnitColumns, KIOSK_RUN_LIMIT } from './kiosk/plan';
import { orderUnits } from './kiosk/packaging';

type Row = Record<string, string>;
type Template = Pick<LabelTemplate, 'elements'> & Partial<Pick<LabelTemplate, 'thermalRenderMode'>>;

export interface AgentRunInput {
  template: Template;
  format: Pick<LabelFormat, 'type'> & Partial<LabelFormat>;
  /** Every unit row Manifest gave for the one package. */
  rows: Row[];
  quantity: number;
  /** Typed values for parts of the design (the same for every label). */
  values?: Record<string, string>;
  /** Retail IDs already printed, and ones waiting at the printer. */
  used: string[];
  pending: string[];
  /** Allow Retail IDs that were printed before once fresh ones run out. */
  allowReprints?: boolean;
}
export type AgentRunPlan =
  | { ok: true; sourceData: Row[]; fieldMappings: Record<string, FieldMapping>; staticValues: Row; perUnit: boolean; reprints: number; freshUnits: number; leftBlank: string[]; matched: Record<string, string> }
  | { ok: false; message: string; fields?: string[] };

export function agentRunPlan(input: AgentRunInput): AgentRunPlan {
  const { template, format, rows, quantity } = input;
  if (!rows.length) return { ok: false, message: 'No Manifest details for that package. Search for it again.' };
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > KIOSK_RUN_LIMIT) return { ok: false, message: 'quantity must be a whole number from 1 to 100000.' };
  const fields = dynamicFieldNames(template);
  const values = input.values ?? {};
  const unknown = Object.keys(values).filter(k => !fields.includes(k));
  if (unknown.length) return { ok: false, message: `This design has no part called ${unknown.join(', ')}.`, fields };
  const mappings = kioskMappings(template, rows);
  const staticValues: Row = {};
  for (const [field, value] of Object.entries(values)) {
    if (typeof value !== 'string' || value.length > 2000) return { ok: false, message: `The value for ${field} must be text.` };
    mappings[field] = { mode: 'static' };
    staticValues[field] = value;
  }
  const columns = Array.from(new Set(Object.values(mappings).filter(m => m.mode === 'column' && m.csvColumn).map(m => m.csvColumn as string)));
  const compact = (row: Row) => Object.fromEntries(columns.map(c => [c, typeof row?.[c] === 'string' ? row[c] : '']));
  const perUnit = perUnitColumns(mappings, rows).length > 0;
  let units = rows, freshUnits = rows.length, reprints = 0;
  if (perUnit && rows.some(r => r.retailId?.trim())) {
    const busy = new Set(input.pending);
    const printed = new Set(input.used);
    const ordered = orderUnits(rows.filter(r => !busy.has(r.retailId)), input.used);
    freshUnits = ordered.filter(r => !printed.has(r.retailId)).length;
    units = input.allowReprints ? ordered : ordered.slice(0, freshUnits);
    if (quantity > units.length) {
      return { ok: false, message: input.allowReprints || freshUnits === ordered.length
        ? `This design prints a different code on every unit, and only ${units.length} unit${units.length === 1 ? ' is' : 's are'} free to print (others are waiting at the printer). Ask for ${units.length} or fewer.`
        : `Only ${freshUnits} unit${freshUnits === 1 ? ' has' : 's have'} a Retail ID that was never printed; ${ordered.length - freshUnits} more were printed before. Ask for ${freshUnits} or fewer, or set allowReprints to reuse printed Retail IDs.` };
    }
    reprints = Math.max(0, quantity - freshUnits);
  } else if (perUnit && quantity > rows.length) {
    return { ok: false, message: `This design prints a different value on every unit and the package has ${rows.length} unit${rows.length === 1 ? '' : 's'}. Ask for ${rows.length} or fewer.` };
  }
  const sourceData = perUnit ? units.slice(0, quantity).map(compact) : Array.from({ length: quantity }, () => compact(rows[0]));
  const runData = { sourceData, fieldMappings: mappings, staticValues };
  const check = checkRunData(template, runData);
  const names = Array.from(new Set(check.issues.map(i => friendlyFieldName(i.field))));
  if (check.issues.length && !check.canLeaveBlank) {
    return { ok: false, message: `No value for ${names.join(', ')}: the label would print the design's sample or can't print. Pass it in values.`, fields };
  }
  if (checkRunBarcodes(template, runData, format as LabelFormat).issues.length) {
    return { ok: false, message: 'A barcode on this design can’t hold this product’s details. Make this run in Label Wrangler instead.' };
  }
  const matched: Record<string, string> = {};
  for (const [field, m] of Object.entries(mappings)) matched[field] = m.mode === 'column' ? `Manifest ${m.csvColumn}` : (field in staticValues ? 'your value' : 'blank');
  return { ok: true, sourceData, fieldMappings: mappings, staticValues, perUnit, reprints, freshUnits, leftBlank: check.issues.length ? names : [], matched };
}
