import { withOfficeAuth } from "@/lib/office/guard";
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

type ManifestPackage = {
  id?: number | string | null;
  metrcPackageId?: number | string | null;
  label?: string | null;
  packageTag?: string | null;
  itemName?: string | null;
  productName?: string | null;
  strain?: string | null;
  brandName?: string | null;
  batchName?: string | null;
  batchNumber?: string | null;
  lotNumber?: string | null;
  sourceBatchNumbers?: string | null;
  sourceHarvestName?: string | null;
  quantity?: number | string | null;
  unitOfMeasure?: string | null;
  packagedDate?: string | null;
  manufacturedDate?: string | null;
  expirationDate?: string | null;
  sellByDate?: string | null;
  useByDate?: string | null;
  retailId?: string | null;
  retailIdSource?: string | null;
  retailIdCount?: number | string | null;
  thcPercent?: number | string | null;
  thcMgG?: number | string | null;
  thcMgPackage?: number | string | null;
  thcMgServing?: number | string | null;
  unitThcContentMg?: number | string | null;
  unitThcContentDoseMg?: number | string | null;
  cbdPercent?: number | string | null;
  cbdMgG?: number | string | null;
  cbdMgPackage?: number | string | null;
  cbdMgServing?: number | string | null;
  cbdPerServing?: number | string | null;
  unitCbdContentMg?: number | string | null;
  unitCbdContentDoseMg?: number | string | null;
  tacPercent?: number | string | null;
  tacMgG?: number | string | null;
  tacMgPackage?: number | string | null;
  tacMgServing?: number | string | null;
  totalActiveCannabinoids?: number | string | null;
  totalActiveCannabinoidsPercent?: number | string | null;
  totalActiveCannabinoidsMgG?: number | string | null;
  totalActiveCannabinoidsMgPackage?: number | string | null;
  totalActiveCannabinoidsMgServing?: number | string | null;
  totalCannabinoids?: number | string | null;
  totalCannabinoidsPercent?: number | string | null;
  totalCannabinoidsMgG?: number | string | null;
  labFacilityName?: string | null;
  testPerformedDate?: string | null;
  coaDocumentId?: number | string | null;
  servingSize?: number | string | null;
  numberOfDoses?: number | string | null;
  servingCount?: number | string | null;
  servingsPerPackage?: number | string | null;
  /** Metrc's product category name ("Infused Edible - Each"), from the Manifest database only. */
  category?: string | null;
  /** Metrc's category name and type ("Concentrate"), as Manifest's label data sends them. */
  productCategory?: string | null;
  productCategoryType?: string | null;
  /** The Metrc item's weight per unit ("2", "Grams"): netWeight from Manifest's label data, unitWeight from its database. */
  netWeight?: number | string | null;
  netWeightUnit?: string | null;
  unitWeight?: number | string | null;
  unitWeightUnit?: string | null;
  units?: ManifestLabelUnit[] | null;
};

type ManifestLabelUnit = {
  retailId?: string | null;
  index?: number | string | null;
  packageTag?: string | null;
  batchNumber?: string | null;
  lotNumber?: string | null;
};

type MetrcPackage = {
  Id?: number | string | null;
  Label?: string | null;
  Item?: {
    Name?: string | null;
    UnitThcContent?: number | string | null;
    UnitThcContentUnitOfMeasureName?: string | null;
    UnitThcContentDose?: number | string | null;
    UnitThcContentDoseUnitOfMeasureName?: string | null;
    UnitCbdContent?: number | string | null;
    UnitCbdContentUnitOfMeasureName?: string | null;
    UnitCbdContentDose?: number | string | null;
    UnitCbdContentDoseUnitOfMeasureName?: string | null;
    ServingSize?: number | string | null;
    NumberOfDoses?: number | string | null;
  } | null;
  ItemName?: string | null;
  ProductName?: string | null;
  ProductionBatchNumber?: string | null;
  SourceProductionBatchNumbers?: string | null;
  SourceHarvestNames?: string | null;
  Quantity?: number | string | null;
  UnitOfMeasureName?: string | null;
  UnitOfMeasure?: string | null;
  PackagedDate?: string | null;
};

type MetrcRetailIds = {
  Eaches?: string[] | null;
  Ranges?: unknown;
  LabelSource?: string | null;
};

type MetrcLabResult = {
  TestTypeName?: string | null;
  TestResultLevel?: number | string | null;
};

type LabPotency = {
  cbdPercent: string;
  thcMgG: string;
  cbdMgG: string;
  tacMgG: string;
  thcPercent: string;
  thcMgPackage: string;
  thcMgServing: string;
  tacPercent: string;
  tacMgPackage: string;
  tacMgServing: string;
  cbdMgPackage: string;
  cbdMgServing: string;
};

const EMPTY_LAB_POTENCY: LabPotency = {
  cbdPercent: '',
  thcMgG: '',
  cbdMgG: '',
  tacMgG: '',
  thcPercent: '',
  thcMgPackage: '',
  thcMgServing: '',
  tacPercent: '',
  tacMgPackage: '',
  tacMgServing: '',
  cbdMgPackage: '',
  cbdMgServing: '',
};

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cleanValue(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return cleanText(value);
}

function cleanDecimalValue(value: unknown): string {
  const text = cleanValue(value);
  if (!text) return '';

  const number = Number(text);
  if (!Number.isFinite(number)) return text;

  return number.toFixed(2).replace(/\.?0+$/, '');
}

function cleanPositiveDecimalValue(value: unknown): string {
  return hasPositiveNumber(value) ? cleanDecimalValue(value) : '';
}

function cleanDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatShortDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  const text = cleanText(value);
  const datePart = text.match(/^(\d{4})-(\d{2})-(\d{2})/)?.slice(1, 4).map(Number);
  if (datePart) return formatShortDate(datePart[0], datePart[1], datePart[2]);
  return text;
}

function formatShortDate(year: number, month: number, day: number): string {
  return `${month}/${day}/${String(year).slice(-2)}`;
}

function mgGFromPercent(value: string): string {
  if (!value || !Number.isFinite(Number(value)) || Number(value) < 0) return '';
  const number = Number(value);
  return Number.isFinite(number) ? cleanDecimalValue(number * 10) : '';
}

function hasPositiveNumber(value: unknown): boolean {
  const number = Number(cleanValue(value));
  return Number.isFinite(number) && number > 0;
}

function divideDecimalValue(numerator: unknown, denominator: unknown): string {
  if (!hasPositiveNumber(numerator) || !hasPositiveNumber(denominator)) return '';

  const result = Number(cleanValue(numerator)) / Number(cleanValue(denominator));
  return Number.isFinite(result) ? cleanDecimalValue(result) : '';
}

function multiplyDecimalValue(left: unknown, right: unknown): string {
  if (!hasPositiveNumber(left) || !hasPositiveNumber(right)) return '';

  const result = Number(cleanValue(left)) * Number(cleanValue(right));
  return Number.isFinite(result) ? cleanDecimalValue(result) : '';
}

function servingThcMg(servingSize: unknown): string {
  const text = cleanText(servingSize);
  const match = text.match(/(?:\(|\b)(\d+(?:\.\d+)?)\s*mg\s*THC\b/i);
  return match ? cleanPositiveDecimalValue(match[1]) : '';
}

function servingWeightGrams(servingSize: unknown): string {
  const text = cleanText(servingSize);
  const match = text.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(mg|g)\b/i);
  if (!match) return '';
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return cleanDecimalValue(match[2].toLowerCase() === 'mg' ? amount / 1000 : amount);
}

function packageMgFromServing(packageMg: unknown, servingMg: unknown): string {
  const count = divideDecimalValue(packageMg, servingMg);
  if (!hasPositiveNumber(count)) return '';

  const rounded = Math.round(Number(count));
  if (!Number.isFinite(rounded) || rounded < 1) return '';
  return Math.abs(Number(count) - rounded) < 0.001 ? String(rounded) : count;
}

function servingSizeFallback(unitOfMeasure: string, isEdibleMgPackage: boolean): string {
  if (!isEdibleMgPackage) return '';
  return /^each(?:es)?$/i.test(unitOfMeasure) ? '1 Each' : '1 serving';
}

/** The item's weight per unit in grams, or '' when Metrc gives none (or another unit). */
function unitWeightGrams(pkg: ManifestPackage): string {
  const amount = pkg.netWeight ?? pkg.unitWeight;
  const unit = cleanText(pkg.netWeightUnit ?? pkg.unitWeightUnit).toLowerCase();
  if (!hasPositiveNumber(amount)) return '';
  if (/^(g|gram|grams)$/.test(unit)) return cleanValue(amount);
  if (/^(mg|milligram|milligrams)$/.test(unit)) return String(Number(cleanValue(amount)) / 1000);
  return '';
}

/**
 * THC mg per serving for a concentrate sold by the each (a 2g rosin jar),
 * where neither Manifest nor Metrc's lab results give one: the whole unit is
 * the serving, so it is the COA's own sum, Total THC % w/w x 10 x grams
 * (65.544 % of 2 g is 1310.88 mg). Uses the unrounded percent. Edibles and
 * anything with a serving size or dose count never get here.
 */
function wholeUnitServingMg(pkg: ManifestPackage, percent: unknown): string {
  if (!hasPositiveNumber(percent)) return '';
  if (!/^each(?:es)?$/i.test(cleanText(pkg.unitOfMeasure))) return '';
  const kind = `${cleanText(pkg.productCategoryType)} ${cleanText(pkg.productCategory)} ${cleanText(pkg.category)}`;
  if (!/concentrate|extract/i.test(kind)) return '';
  const grams = unitWeightGrams(pkg);
  if (!grams) return '';
  return multiplyDecimalValue(percent, Number(grams) * 10);
}

function normalizePackage(pkg: ManifestPackage) {
  const tag = cleanText(pkg.packageTag) || cleanText(pkg.label);
  const itemName = cleanText(pkg.itemName) || cleanText(pkg.productName);
  const thcPercent = cleanDecimalValue(pkg.thcPercent);
  const thcMgG = cleanDecimalValue(pkg.thcMgG);
  const explicitThcMgPackage = cleanPositiveDecimalValue(pkg.thcMgPackage);
  const declaredThcMgPackage = cleanPositiveDecimalValue(pkg.unitThcContentMg);
  const unitOfMeasure = cleanText(pkg.unitOfMeasure);
  const servingSize = cleanValue(pkg.servingSize);
  const cbdPercent = cleanDecimalValue(pkg.cbdPercent);
  const cbdMgG = cleanDecimalValue(pkg.cbdMgG);
  const explicitCbdMgPackage = cleanPositiveDecimalValue(pkg.cbdMgPackage) || cleanPositiveDecimalValue(pkg.unitCbdContentMg);
  const tacPercent =
    cleanPositiveDecimalValue(pkg.tacPercent) ||
    cleanPositiveDecimalValue(pkg.totalActiveCannabinoidsPercent) ||
    cleanPositiveDecimalValue(pkg.totalActiveCannabinoids);
  const tacMgG =
    cleanPositiveDecimalValue(pkg.tacMgG) ||
    cleanPositiveDecimalValue(pkg.totalActiveCannabinoidsMgG) ||
    mgGFromPercent(tacPercent);
  const explicitThcMgServing =
    cleanPositiveDecimalValue(pkg.thcMgServing) ||
    cleanPositiveDecimalValue(pkg.unitThcContentDoseMg);
  const explicitServingCount =
    cleanPositiveDecimalValue(pkg.numberOfDoses) ||
    cleanPositiveDecimalValue(pkg.servingCount) ||
    cleanPositiveDecimalValue(pkg.servingsPerPackage);
  const servingCount =
    explicitServingCount ||
    packageMgFromServing(declaredThcMgPackage, servingThcMg(servingSize)) ||
    packageMgFromServing(explicitThcMgPackage, explicitThcMgServing);
  const thcMgServing =
    explicitThcMgServing ||
    divideDecimalValue(explicitThcMgPackage || declaredThcMgPackage, servingCount) ||
    declaredThcMgPackage ||
    (!servingCount && !cleanText(servingSize) ? wholeUnitServingMg(pkg, pkg.thcPercent) : '');
  const thcMgPackage =
    explicitThcMgPackage ||
    multiplyDecimalValue(thcMgServing, servingCount) ||
    declaredThcMgPackage;
  const isEdibleMgPackage = hasPositiveNumber(thcMgPackage);
  const cbdMgServing =
    cleanPositiveDecimalValue(pkg.cbdMgServing) ||
    cleanPositiveDecimalValue(pkg.cbdPerServing) ||
    cleanPositiveDecimalValue(pkg.unitCbdContentDoseMg) ||
    divideDecimalValue(explicitCbdMgPackage, servingCount) ||
    (isEdibleMgPackage ? explicitCbdMgPackage : '');
  const cbdMgPackage =
    explicitCbdMgPackage ||
    multiplyDecimalValue(cbdMgServing, servingCount);
  const servingGrams = servingWeightGrams(servingSize);
  const explicitTacMgServing =
    cleanPositiveDecimalValue(pkg.tacMgServing) ||
    cleanPositiveDecimalValue(pkg.totalActiveCannabinoidsMgServing);
  const tacMgServing =
    explicitTacMgServing ||
    multiplyDecimalValue(tacMgG, servingGrams);
  const tacMgPackage =
    cleanPositiveDecimalValue(pkg.tacMgPackage) ||
    cleanPositiveDecimalValue(pkg.totalActiveCannabinoidsMgPackage) ||
    multiplyDecimalValue(tacMgServing, servingCount);
  const totalCannabinoidsPercent =
    cleanPositiveDecimalValue(pkg.totalCannabinoidsPercent) ||
    cleanPositiveDecimalValue(pkg.totalCannabinoids);
  const totalCannabinoidsMgG =
    cleanPositiveDecimalValue(pkg.totalCannabinoidsMgG) ||
    mgGFromPercent(totalCannabinoidsPercent);
  const batch =
    cleanText(pkg.lotNumber) ||
    cleanText(pkg.batchNumber) ||
    cleanText(pkg.batchName) ||
    cleanText(pkg.sourceBatchNumbers) ||
    cleanText(pkg.sourceHarvestName);

  return {
    id: String(pkg.id ?? tag),
    metrcPackageId: cleanValue(pkg.metrcPackageId),
    itemName,
    productName: cleanText(pkg.productName) || itemName,
    strain: cleanText(pkg.strain),
    tag,
    packageTag: tag,
    batch,
    lotNumber: cleanText(pkg.lotNumber) || batch,
    batchNumber: cleanText(pkg.batchNumber) || batch,
    sourceBatchNumbers: cleanText(pkg.sourceBatchNumbers),
    brandName: cleanText(pkg.brandName),
    quantity: pkg.quantity == null ? '' : String(pkg.quantity),
    unitOfMeasure,
    packagedDate: cleanDate(pkg.packagedDate) || cleanDate(pkg.manufacturedDate),
    manufacturedDate: cleanDate(pkg.manufacturedDate) || cleanDate(pkg.packagedDate),
    expirationDate: cleanDate(pkg.expirationDate),
    sellByDate: cleanDate(pkg.sellByDate),
    useByDate: cleanDate(pkg.useByDate),
    retailId: cleanText(pkg.retailId),
    retailIdSource: cleanText(pkg.retailIdSource),
    retailIdCount: cleanValue(pkg.retailIdCount),
    thcPercent,
    thcMgG,
    thcMgPackage,
    thcMgServing,
    thcPerServing: thcMgServing,
    cbdPercent,
    cbdMgG,
    cbdMgPackage,
    cbdMgServing,
    cbdPerServing: cbdMgServing,
    tacPercent,
    tacMgG,
    tacMgPackage,
    tacMgServing,
    tacPerServing: tacMgServing,
    totalActiveCannabinoidsPercent: tacPercent,
    totalActiveCannabinoidsMgG: tacMgG,
    totalActiveCannabinoidsMgPackage: tacMgPackage,
    totalActiveCannabinoidsMgServing: tacMgServing,
    totalCannabinoidsPercent,
    totalCannabinoidsMgG,
    labFacilityName: cleanText(pkg.labFacilityName),
    testPerformedDate: cleanDate(pkg.testPerformedDate),
    coaDocumentId: cleanValue(pkg.coaDocumentId),
    servingSize: servingSize || servingSizeFallback(unitOfMeasure, isEdibleMgPackage),
    servingCount,
    numberOfDoses: servingCount,
    servingsPerPackage: servingCount,
    // Which kind of product (kiosk and New run show that kind's designs first). Empty from the Metrc fallback.
    category: cleanText(pkg.category),
  };
}

function extractPotencyFromLabResults(results: unknown): LabPotency {
  const rows = Array.isArray(results) ? results : [];
  const potency: LabPotency = { ...EMPTY_LAB_POTENCY };

  for (const result of rows as MetrcLabResult[]) {
    const name = cleanText(result.TestTypeName).toLowerCase();
    const value = cleanValue(result.TestResultLevel);
    if (!value || !Number.isFinite(Number(value)) || Number(value) < 0) continue;

    const isThc = /^total thc\b/.test(name);
    const isCbd = /^total cbd\b/.test(name);
    const isTac =
      /^tac\b/.test(name) ||
      /^total active cannabinoids?\b/.test(name) ||
      /^total cannabinoids?\b/.test(name);
    const isPercent = /%|percent/.test(name);
    const isServingMg = /\bmg\b.*\bserving\b|\bserving\b.*\bmg\b/.test(name);
    const isGramMg = /\bmg\s*\/\s*g\b|\bmg\b.*\bgram\b/.test(name);
    const isPackageMg = /\bmg\b/.test(name) && !isServingMg && !isGramMg && !isPercent;

    if (isThc && isPercent) {
      potency.thcPercent = potency.thcPercent || cleanDecimalValue(value);
    } else if (isThc && isGramMg) {
      potency.thcMgG = potency.thcMgG || cleanDecimalValue(value);
    } else if (isCbd && isPercent) {
      potency.cbdPercent = potency.cbdPercent || cleanDecimalValue(value);
    } else if (isCbd && isGramMg) {
      potency.cbdMgG = potency.cbdMgG || cleanDecimalValue(value);
    } else if (isTac && isGramMg) {
      potency.tacMgG = potency.tacMgG || cleanDecimalValue(value);
    } else if (isThc && isServingMg) {
      potency.thcMgServing = potency.thcMgServing || cleanDecimalValue(value);
    } else if (isThc && isPackageMg) {
      potency.thcMgPackage = potency.thcMgPackage || cleanDecimalValue(value);
    } else if (isCbd && isServingMg) {
      potency.cbdMgServing = potency.cbdMgServing || cleanDecimalValue(value);
    } else if (isCbd && isPackageMg) {
      potency.cbdMgPackage = potency.cbdMgPackage || cleanDecimalValue(value);
    } else if (isTac && isServingMg) {
      potency.tacMgServing = potency.tacMgServing || cleanDecimalValue(value);
    } else if (isTac && isPackageMg) {
      potency.tacMgPackage = potency.tacMgPackage || cleanDecimalValue(value);
    } else if (isTac && isPercent) {
      potency.tacPercent = potency.tacPercent || cleanDecimalValue(value);
    }
  }

  for (const cannabinoid of ['thc', 'cbd', 'tac'] as const) {
    const percent = `${cannabinoid}Percent` as const;
    const mgG = `${cannabinoid}MgG` as const;
    if (!potency[percent] && potency[mgG]) potency[percent] = cleanDecimalValue(Number(potency[mgG]) / 10);
    if (!potency[mgG] && potency[percent]) potency[mgG] = mgGFromPercent(potency[percent]);
  }
  return potency;
}

/** Every Manifest/Metrc call gives up after this, so one slow upstream cannot
 * hang a search (and its serverless function) indefinitely. */
const EXTERNAL_TIMEOUT_MS = 8000;
/** The whole search, extra details included, stops waiting after this. Rows
 * that are ready are returned; the rest come back without their extra
 * details and the response says so (detailsIncomplete). */
const SEARCH_BUDGET_MS = 20_000;
/** Packages enriched at once; each one makes 2-3 upstream calls. */
const ENRICH_CONCURRENCY = 8;
/** One upstream call: its own timeout, cut short when the search budget runs out. */
function upstreamSignal(budget?: AbortSignal) {
  const own = AbortSignal.timeout(EXTERNAL_TIMEOUT_MS);
  return budget ? AbortSignal.any([own, budget]) : own;
}
/** Rejects (as a timeout) when the budget runs out first. */
function withinBudget<T>(work: Promise<T>, budget: AbortSignal): Promise<T> {
  if (budget.aborted) return Promise.reject(budget.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(budget.reason);
    budget.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => budget.removeEventListener('abort', stop));
  });
}
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await fn(items[index]); }
  });
  await Promise.all(workers);
  return results;
}

/**
 * A Metrc answer that means "couldn't get it" rather than "there is none":
 * rate limited (429), timed out (408), refused (401, 403) or a server
 * error (5xx). The caller flags those rows as missing details.
 */
function metrcAnswerMissing(status: number): boolean {
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

async function fetchMetrcLabPotency(packageId: string, budget?: AbortSignal): Promise<LabPotency> {
  const baseUrl = process.env.METRC_BASE_URL;
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  const integratorKey = process.env.METRC_INTEGRATOR_KEY;
  const userKey = process.env.METRC_USER_KEY;
  const empty: LabPotency = { ...EMPTY_LAB_POTENCY };
  if (!baseUrl || !license || !integratorKey || !userKey || !packageId) return empty;

  const endpoint = new URL('/labtests/v2/results', baseUrl);
  endpoint.searchParams.set('packageId', packageId);
  endpoint.searchParams.set('licenseNumber', license);

  const response = await fetch(endpoint, {
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`${integratorKey}:${userKey}`).toString('base64')}`,
    },
    cache: 'no-store',
    signal: upstreamSignal(budget),
  });

  if (!response.ok) {
    // Busy, down or refused: the potency is missing, not "none".
    if (metrcAnswerMissing(response.status)) throw new Error(`Metrc returned ${response.status}`);
    return empty;
  }
  const data = await response.json();
  return extractPotencyFromLabResults(Array.isArray(data) ? data : data?.Data);
}

function expandRanges(ranges: unknown): number[] {
  if (!Array.isArray(ranges)) return [];
  const indices: number[] = [];
  for (const range of ranges) {
    if (!Array.isArray(range) || range.length !== 2) continue;
    const start = Number(range[0]);
    const end = Number(range[1]);
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    for (let index = start; index <= end; index++) {
      indices.push(index);
    }
  }
  return indices;
}

function integerEachQuantity(pkg: ReturnType<typeof normalizePackage>): number | null {
  if (pkg.unitOfMeasure && !/^each(?:es)?$/i.test(pkg.unitOfMeasure)) return null;

  const quantity = Number(pkg.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(quantity)) return null;

  return quantity;
}

function capRowsToEachQuantity<T extends ReturnType<typeof normalizePackage>>(rows: T[]): T[] {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.packageTag || row.tag || row.id;
    const packageRows = grouped.get(key);
    if (packageRows) {
      packageRows.push(row);
    } else {
      grouped.set(key, [row]);
    }
  }

  return Array.from(grouped.values()).flatMap((packageRows) => {
    const quantity = integerEachQuantity(packageRows[0]);
    return quantity && packageRows.length > quantity ? packageRows.slice(0, quantity) : packageRows;
  });
}

function dedupeRowsByRetailId<T extends ReturnType<typeof normalizePackage>>(rows: T[]): T[] {
  const seen = new Set<string>();

  return rows.filter((row) => {
    const retailId = cleanText(row.retailId).toLowerCase();
    if (!retailId) return true;
    if (seen.has(retailId)) return false;
    seen.add(retailId);
    return true;
  });
}

function finalizeLabelRows<T extends ReturnType<typeof normalizePackage>>(rows: T[]): T[] {
  return capRowsToEachQuantity(dedupeRowsByRetailId(rows));
}

function dedupeUnitsByRetailId(units: ManifestLabelUnit[]): ManifestLabelUnit[] {
  const seen = new Set<string>();

  return units.filter((unit) => {
    const retailId = cleanText(unit.retailId).toLowerCase();
    if (!retailId) return true;
    if (seen.has(retailId)) return false;
    seen.add(retailId);
    return true;
  });
}

function rowsFromLabelData(data: ManifestPackage) {
  const base = normalizePackage(data);
  const units = Array.isArray(data.units) ? dedupeUnitsByRetailId(data.units) : [];
  if (units.length === 0) return [base];

  const quantity = integerEachQuantity(base);
  const labelUnits = quantity && units.length > quantity ? units.slice(0, quantity) : units;

  return labelUnits.map((unit) => ({
    ...base,
    id: `${base.id}-${cleanValue(unit.index) || cleanText(unit.retailId)}`,
    retailId: cleanText(unit.retailId) || base.retailId,
    packageTag: cleanText(unit.packageTag) || base.packageTag,
    tag: cleanText(unit.packageTag) || base.tag,
    batchNumber: cleanText(unit.batchNumber) || base.batchNumber,
    lotNumber: cleanText(unit.lotNumber) || base.lotNumber,
    batch: cleanText(unit.lotNumber) || cleanText(unit.batchNumber) || base.batch,
    unitIndex: cleanValue(unit.index),
  }));
}

async function fetchMetrcRetailIdUnits(packageTag: string, budget?: AbortSignal): Promise<ManifestLabelUnit[] | null> {
  const baseUrl = process.env.METRC_BASE_URL;
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  const integratorKey = process.env.METRC_INTEGRATOR_KEY;
  const userKey = process.env.METRC_USER_KEY;
  if (!baseUrl || !license || !integratorKey || !userKey) return null;

  const endpoint = new URL(`/retailid/v2/receive/${encodeURIComponent(packageTag)}`, baseUrl);
  endpoint.searchParams.set('licenseNumber', license);

  const response = await fetch(endpoint, {
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`${integratorKey}:${userKey}`).toString('base64')}`,
    },
    cache: 'no-store',
    signal: upstreamSignal(budget),
  });

  if (!response.ok) {
    // Busy, down or refused: the retail IDs are missing (one label instead of
    // one per unit), not "none". 404 means the package has none.
    if (metrcAnswerMissing(response.status)) throw new Error(`Metrc returned ${response.status}`);
    return null;
  }
  const data = (await response.json()) as MetrcRetailIds;
  const eaches = Array.isArray(data.Eaches) ? data.Eaches : [];
  const indices = expandRanges(data.Ranges);

  return eaches.map((retailId, index) => ({
    retailId,
    index: indices[index] ?? index + 1,
    packageTag,
  }));
}

/**
 * Details a row is missing because Metrc didn't answer in time (or at all):
 * 'retailIds' (the per-unit retail IDs) and 'labPotency' (lab THC/CBD).
 * Space-separated in `detailsMissing`, so the new-run page can name them and
 * ask for an explicit go-ahead. Never a design field: the run keeps only the
 * mapped Nabis columns.
 */
type MissingDetail = 'retailIds' | 'labPotency';
function withMissing<T extends object>(row: T, missing: ReadonlyArray<MissingDetail>): T {
  if (!missing.length) return row;
  const before = String((row as { detailsMissing?: unknown }).detailsMissing ?? '').split(' ').filter(Boolean);
  return { ...row, detailsMissing: Array.from(new Set([...before, ...missing])).join(' ') };
}

function labPotencyComplete(pkg: ReturnType<typeof normalizePackage>): boolean {
  return hasPositiveNumber(pkg.tacPercent) && (
    (hasPositiveNumber(pkg.thcMgPackage) && hasPositiveNumber(pkg.thcMgServing)) ||
    (hasPositiveNumber(pkg.tacMgPackage) && hasPositiveNumber(pkg.tacMgServing)) ||
    (hasPositiveNumber(pkg.cbdMgPackage) && hasPositiveNumber(pkg.cbdMgServing))
  );
}

/** What a package skipped by the search's time limit is missing. */
function skippedDetails(pkg: ReturnType<typeof normalizePackage>, preferLabThc?: boolean): MissingDetail[] {
  const missing: MissingDetail[] = [];
  if ((pkg.packageTag || pkg.tag) && !pkg.retailId) missing.push('retailIds');
  if (pkg.metrcPackageId && (preferLabThc || !labPotencyComplete(pkg))) missing.push('labPotency');
  return missing;
}

async function rowsWithMetrcRetailIds(pkg: ReturnType<typeof normalizePackage>, budget?: AbortSignal) {
  const packageTag = pkg.packageTag || pkg.tag;
  if (!packageTag) return [pkg];

  let failed = false;
  const units = await fetchMetrcRetailIdUnits(packageTag, budget).catch(() => { failed = true; return null; });
  if (failed) return [withMissing(pkg, ['retailIds'])];
  if (!units || units.length === 0) return [pkg];

  return rowsFromLabelData({
    ...pkg,
    retailIdSource: pkg.retailIdSource || 'Metrc',
    units,
  });
}

async function rowWithMetrcLabFallback(
  pkg: ReturnType<typeof normalizePackage>,
  options: { preferLabThc?: boolean; budget?: AbortSignal } = {},
) {
  if (!pkg.metrcPackageId) return pkg;
  if (!options.preferLabThc && labPotencyComplete(pkg)) {
    return pkg;
  }

  let failed = false;
  const potency = await fetchMetrcLabPotency(pkg.metrcPackageId, options.budget).catch(() => {
    failed = true;
    return { ...EMPTY_LAB_POTENCY };
  });
  const thcPercent = options.preferLabThc ? potency.thcPercent || pkg.thcPercent : pkg.thcPercent || potency.thcPercent;
  const tacPercent = hasPositiveNumber(pkg.tacPercent) ? pkg.tacPercent : potency.tacPercent;
  const thcMgPackage = potency.thcMgPackage || pkg.thcMgPackage;
  const tacMgPackage = potency.tacMgPackage || pkg.tacMgPackage;
  const cbdMgPackage = potency.cbdMgPackage || pkg.cbdMgPackage;
  const servingCount =
    pkg.servingCount ||
    packageMgFromServing(thcMgPackage, potency.thcMgServing || pkg.thcMgServing) ||
    packageMgFromServing(tacMgPackage, potency.tacMgServing || pkg.tacMgServing) ||
    packageMgFromServing(cbdMgPackage, potency.cbdMgServing || pkg.cbdMgServing);
  const thcMgServing = potency.thcMgServing || pkg.thcMgServing || divideDecimalValue(thcMgPackage, servingCount);
  const tacMgServing = potency.tacMgServing || pkg.tacMgServing || divideDecimalValue(tacMgPackage, servingCount);
  const cbdMgServing = potency.cbdMgServing || pkg.cbdMgServing || divideDecimalValue(cbdMgPackage, servingCount);

  return withMissing({
    ...pkg,
    thcPercent,
    thcMgG: potency.thcMgG || pkg.thcMgG,
    thcMgPackage,
    thcMgServing,
    thcPerServing: thcMgServing,
    tacPercent,
    tacMgG: potency.tacMgG || pkg.tacMgG,
    cbdPercent: pkg.cbdPercent || potency.cbdPercent,
    cbdMgG: pkg.cbdMgG || potency.cbdMgG,
    tacMgPackage,
    tacMgServing,
    tacPerServing: tacMgServing,
    totalActiveCannabinoidsMgPackage: tacMgPackage,
    totalActiveCannabinoidsMgServing: tacMgServing,
    cbdMgPackage,
    cbdMgServing,
    cbdPerServing: cbdMgServing,
    servingCount,
    numberOfDoses: servingCount,
    servingsPerPackage: servingCount,
  }, failed ? ['labPotency'] : []);
}

async function fetchManifestLabelRows(packageTag: string, budget?: AbortSignal) {
  const manifestBase = process.env.MANIFEST_API_BASE_URL ?? 'http://localhost:5000/api';
  const endpoint = new URL(`${manifestBase.replace(/\/$/, '')}/retail-labels/label-data/${encodeURIComponent(packageTag)}`);
  endpoint.searchParams.set('includeRetailIds', 'true');

  const response = await fetch(endpoint, {
    headers: {
      Accept: 'application/json',
      ...(process.env.MANIFEST_COOKIE ? { Cookie: process.env.MANIFEST_COOKIE } : {}),
    },
    cache: 'no-store',
    signal: upstreamSignal(budget),
  });

  if (!response.ok) {
    // Manifest answered but was busy or down: its per-unit rows are missing.
    if (response.status === 429 || response.status >= 500) { const busy = new Error(`Manifest returned ${response.status}`); busy.name = 'ManifestBusy'; throw busy; }
    return null;
  }
  const data = await response.json();
  return rowsFromLabelData(data as ManifestPackage);
}

async function enrichWithManifestLabelData(
  packages: ReturnType<typeof normalizePackage>[],
  options: { preferLabThc?: boolean; budget?: AbortSignal } = {},
) {
  // Rows whose extra details were cut short by the search budget. They are
  // still returned (as the basic package row) so the search shows them.
  let incomplete = 0;
  const enriched = await mapLimit(
    packages.slice(0, 25), ENRICH_CONCURRENCY, async (pkg) => {
      if (options.budget?.aborted) { incomplete++; return [withMissing(pkg, skippedDetails(pkg, options.preferLabThc))]; }
      let manifestBusy = false;
      const rows = await fetchManifestLabelRows(pkg.packageTag || pkg.tag, options.budget).catch((error) => { manifestBusy = error instanceof Error && error.name === 'ManifestBusy'; return null; });
      const labPkg = await rowWithMetrcLabFallback(pkg, options);
      let result = await (rows && rows.length > 0
        ? Promise.all(rows.map((row) => rowWithMetrcLabFallback(row, options)))
        : rowsWithMetrcRetailIds(labPkg, options.budget));
      // Manifest was busy and Metrc gave no units either: the per-unit retail
      // IDs are missing (one label instead of one per unit), so say so.
      if (manifestBusy && (pkg.packageTag || pkg.tag) && result.length === 1 && !(result[0] as { retailId?: string }).retailId) result = [withMissing(result[0], ['retailIds'])];
      if (options.budget?.aborted || result.some((row) => 'detailsMissing' in row)) incomplete++;
      return result;
    },
  );
  return { packages: finalizeLabelRows(enriched.flat()), detailsIncomplete: incomplete > 0 };
}
/** Response body; the flag is only present when some details were cut short. */
function searchResult(result: { packages: unknown[]; detailsIncomplete: boolean }) {
  return NextResponse.json({ packages: result.packages, ...(result.detailsIncomplete ? { detailsIncomplete: true } : {}) });
}

async function searchManifestDatabase(search: string) {
  const distributorLicense = process.env.METRC_LICENSE_DISTRIBUTOR;
  if (!process.env.MANIFEST_DATABASE_URL || !distributorLicense) return null;

  const sql = neon(process.env.MANIFEST_DATABASE_URL);
  const pattern = `%${search}%`;
  const digitSuffix = search.replace(/\D/g, '');
  const digitSuffixPattern = digitSuffix.length >= 4 ? `%${digitSuffix}` : '';
  const rows = await sql`
    SELECT
      mp.id,
      mp.metrc_package_id AS "metrcPackageId",
      mp.label,
      COALESCE(mi.item_name, mp.product_name) AS "itemName",
      mp.product_name AS "productName",
      b.name AS "brandName",
      mp.production_batch_number AS "batchNumber",
      mp.source_production_batch_numbers AS "sourceBatchNumbers",
      COALESCE(NULLIF(mp.production_batch_number, ''), NULLIF(mp.source_production_batch_numbers, ''), '') AS "lotNumber",
      mp.quantity,
      mp.unit_of_measure AS "unitOfMeasure",
      mp.packaged_date AS "packagedDate",
      mp.packaged_date AS "manufacturedDate",
      mp.expiration_date AS "expirationDate",
      mp.sell_by_date AS "sellByDate",
      mp.use_by_date AS "useByDate",
      COALESCE(mp.thc_percent, CASE WHEN mp.thc_unit = 'mg' THEN NULL ELSE mp.total_thc_percent END) AS "thcPercent",
      COALESCE(mp.thc_mg_package, CASE WHEN mp.thc_unit = 'mg' THEN mp.total_thc_percent ELSE NULL END) AS "thcMgPackage",
      CASE WHEN mi.unit_thc_content_unit ILIKE 'milligram%' THEN mi.unit_thc_content ELSE NULL END AS "unitThcContentMg",
      COALESCE(mp.thc_mg_serving, CASE WHEN mi.unit_thc_content_dose_unit ILIKE 'milligram%' THEN mi.unit_thc_content_dose ELSE NULL END) AS "thcMgServing",
      COALESCE(mp.thc_mg_g, CASE WHEN mp.thc_unit = 'mg' THEN NULL ELSE ROUND(mp.total_thc_percent * 10, 2) END) AS "thcMgG",
      COALESCE(mp.cbd_percent, CASE WHEN mp.thc_unit = 'mg' THEN NULL ELSE mp.total_cbd_percent END) AS "cbdPercent",
      COALESCE(mp.cbd_mg_package, CASE WHEN mp.thc_unit = 'mg' THEN mp.total_cbd_percent ELSE NULL END) AS "cbdMgPackage",
      mp.cbd_mg_serving AS "cbdMgServing",
      CASE WHEN mi.unit_cbd_content_unit ILIKE 'milligram%' THEN mi.unit_cbd_content ELSE NULL END AS "unitCbdContentMg",
      COALESCE(mp.cbd_mg_g, CASE WHEN mp.thc_unit = 'mg' THEN NULL ELSE ROUND(mp.total_cbd_percent * 10, 2) END) AS "cbdMgG",
      COALESCE(mp.tac_percent, mp.total_active_cannabinoids_percent) AS "tacPercent",
      COALESCE(mp.tac_mg_package, CASE WHEN mp.thc_unit = 'mg' THEN mp.total_active_cannabinoids_percent ELSE NULL END) AS "tacMgPackage",
      mp.tac_mg_serving AS "tacMgServing",
      COALESCE(mp.tac_mg_g, ROUND(mp.total_active_cannabinoids_percent * 10, 2)) AS "tacMgG",
      mp.lab_facility_name AS "labFacilityName",
      mp.test_performed_date AS "testPerformedDate",
      mp.coa_document_id AS "coaDocumentId",
      mi.serving_size AS "servingSize",
      mi.number_of_doses AS "numberOfDoses",
      mi.product_category_name AS "category",
      mi.product_category_type AS "productCategoryType",
      mi.unit_weight AS "unitWeight",
      mi.unit_weight_unit_of_measure AS "unitWeightUnit"
    FROM metrc_packages mp
    LEFT JOIN metrc_items mi
      ON mp.product_id = mi.metrc_item_id
      AND mp.license_number = mi.license_number
    LEFT JOIN brands b ON mi.brand_id = b.id
    WHERE mp.license_number = ${distributorLicense}
      AND (
        mp.label ILIKE ${pattern}
        OR (${digitSuffixPattern} <> '' AND regexp_replace(COALESCE(mp.label, ''), '[^0-9]', '', 'g') LIKE ${digitSuffixPattern})
        OR (${digitSuffix} <> '' AND mp.id::text = ${digitSuffix})
        OR (${digitSuffix} <> '' AND mp.metrc_package_id::text = ${digitSuffix})
        OR mp.product_name ILIKE ${pattern}
        OR mi.item_name ILIKE ${pattern}
        OR mp.production_batch_number ILIKE ${pattern}
        OR mp.source_production_batch_numbers ILIKE ${pattern}
      )
    ORDER BY mp.updated_at DESC NULLS LAST, mp.id DESC
    LIMIT 50
  `;

  return rows.map((row) => normalizePackage(row as ManifestPackage)).filter((pkg) => pkg.tag);
}

function looksLikeMetrcPackageTag(search: string) {
  return /^[A-Z0-9]{20,}$/.test(search.trim().toUpperCase());
}

function normalizeMetrcPackage(pkg: MetrcPackage) {
  const tag = cleanText(pkg.Label);
  const itemName = cleanText(pkg.Item?.Name) || cleanText(pkg.ItemName) || cleanText(pkg.ProductName);
  const itemThcContentUnit = cleanText(pkg.Item?.UnitThcContentUnitOfMeasureName).toLowerCase();
  const itemThcDoseUnit = cleanText(pkg.Item?.UnitThcContentDoseUnitOfMeasureName).toLowerCase();
  const itemCbdContentUnit = cleanText(pkg.Item?.UnitCbdContentUnitOfMeasureName).toLowerCase();
  const itemCbdDoseUnit = cleanText(pkg.Item?.UnitCbdContentDoseUnitOfMeasureName).toLowerCase();
  const batch =
    cleanText(pkg.ProductionBatchNumber) ||
    cleanText(pkg.SourceProductionBatchNumbers) ||
    cleanText(pkg.SourceHarvestNames);

  return normalizePackage({
    id: pkg.Id,
    metrcPackageId: pkg.Id,
    label: tag,
    itemName,
    batchName: batch,
    quantity: pkg.Quantity,
    unitOfMeasure: cleanText(pkg.UnitOfMeasureName) || cleanText(pkg.UnitOfMeasure),
    packagedDate: pkg.PackagedDate,
    unitThcContentMg: itemThcContentUnit.startsWith('milligram') ? pkg.Item?.UnitThcContent : null,
    unitThcContentDoseMg: itemThcDoseUnit.startsWith('milligram') ? pkg.Item?.UnitThcContentDose : null,
    unitCbdContentMg: itemCbdContentUnit.startsWith('milligram') ? pkg.Item?.UnitCbdContent : null,
    unitCbdContentDoseMg: itemCbdDoseUnit.startsWith('milligram') ? pkg.Item?.UnitCbdContentDose : null,
    servingSize: pkg.Item?.ServingSize,
    numberOfDoses: pkg.Item?.NumberOfDoses,
  });
}

async function searchMetrcByExactTag(search: string, budget?: AbortSignal) {
  if (!looksLikeMetrcPackageTag(search)) return null;

  const baseUrl = process.env.METRC_BASE_URL;
  const license = process.env.METRC_LICENSE_DISTRIBUTOR;
  const integratorKey = process.env.METRC_INTEGRATOR_KEY;
  const userKey = process.env.METRC_USER_KEY;
  if (!baseUrl || !license || !integratorKey || !userKey) return null;

  const endpoint = new URL(`/packages/v2/${encodeURIComponent(search.trim())}`, baseUrl);
  endpoint.searchParams.set('licenseNumber', license);

  const response = await fetch(endpoint, {
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`${integratorKey}:${userKey}`).toString('base64')}`,
    },
    cache: 'no-store',
    signal: upstreamSignal(budget),
  });

  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`Metrc returned ${response.status}`);

  const data = (await response.json()) as MetrcPackage;
  const pkg = normalizeMetrcPackage(data);
  return pkg.tag && pkg.itemName ? [pkg] : [];
}

async function handleGET(request: NextRequest) {
  const search = request.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (search.length < 2) {
    return NextResponse.json({ packages: [] });
  }

  const manifestBase = process.env.MANIFEST_API_BASE_URL ?? 'http://localhost:5000/api';
  const endpoint = new URL(`${manifestBase.replace(/\/$/, '')}/packages`);
  endpoint.searchParams.set('search', search);
  const isExactPackageSearch = looksLikeMetrcPackageTag(search);
  // One shared deadline for every upstream call this search makes.
  const budget = AbortSignal.timeout(SEARCH_BUDGET_MS);

  try {
    const databasePackages = await withinBudget(searchManifestDatabase(search), budget);
    if (databasePackages && databasePackages.length > 0) {
      return searchResult(await enrichWithManifestLabelData(databasePackages, { preferLabThc: isExactPackageSearch, budget }));
    }

    const labelRows = isExactPackageSearch ? await fetchManifestLabelRows(search, budget).catch(() => null) : null;
    if (labelRows && labelRows.length > 0) {
      const packages = finalizeLabelRows(await Promise.all(labelRows.map((row) => rowWithMetrcLabFallback(row, { preferLabThc: true, budget }))));
      return searchResult({ packages, detailsIncomplete: budget.aborted || packages.some((row) => 'detailsMissing' in row) });
    }

    const metrcPackages = await searchMetrcByExactTag(search, budget);
    if (metrcPackages && metrcPackages.length > 0) {
      return searchResult(await enrichWithManifestLabelData(metrcPackages, { preferLabThc: isExactPackageSearch, budget }));
    }

    const response = await fetch(endpoint, {
      headers: {
        Accept: 'application/json',
        ...(process.env.MANIFEST_COOKIE ? { Cookie: process.env.MANIFEST_COOKIE } : {}),
      },
      cache: 'no-store',
      signal: upstreamSignal(budget),
    });

    if (!response.ok) {
      if (response.status === 404) {
        return NextResponse.json({ packages: [] });
      }

      return NextResponse.json(
        { error: `Manifest returned ${response.status}`, packages: [] },
        { status: response.status === 401 || response.status === 403 ? 200 : 502 },
      );
    }

    const data = await response.json();
    const packages = Array.isArray(data)
      ? data.map(normalizePackage).filter((pkg) => pkg.tag && pkg.itemName)
      : [];

    return searchResult(await enrichWithManifestLabelData(packages, { budget }));
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    console.error('Package search failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error');
    return NextResponse.json(
      {
        error: timedOut ? 'Manifest or Metrc did not respond in time. Try the search again.' : 'Could not reach Manifest or Metrc. Try the search again.',
        packages: [],
      },
      { status: 502 },
    );
  }
}

export const GET = withOfficeAuth(handleGET);
// Room for the 20 s search budget plus the response.
export const maxDuration = 30;
