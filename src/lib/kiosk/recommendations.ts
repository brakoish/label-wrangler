import type { LabelShape } from '../types';
import type { Packaging } from './packaging';
import type { KioskCategory } from './plan';

export interface DesignFavorite { brand: string; category: KioskCategory; templateId: string }

export function favoriteFor(favorites: DesignFavorite[], brand: string, category: KioskCategory) {
  return favorites.find(f => f.category === category && f.brand.toLowerCase() === brand.trim().toLowerCase())?.templateId;
}

export function runSuggestion<T extends { id: string; archivedAt?: string | null }>(templates: T[], favorite?: string, previous?: string) {
  const active = (id?: string) => templates.find(t => t.id === id && !t.archivedAt);
  return active(favorite) ?? active(previous);
}

export interface LayoutStyle {
  width: number; height: number; shape?: LabelShape | null; vertical: boolean; tac: boolean; mg: boolean; processor: boolean; weight: boolean;
}

export function similarLayout(prior: LayoutStyle, candidate: LayoutStyle) {
  return prior.width === candidate.width && prior.height === candidate.height &&
    (prior.shape || 'rectangle') === (candidate.shape || 'rectangle') &&
    prior.tac === candidate.tac && prior.mg === candidate.mg &&
    prior.processor === candidate.processor && prior.weight === candidate.weight;
}

export interface DesignHistory {
  templateId: string; design: string; product: string; style?: LayoutStyle;
  packaging?: Packaging; checklistSource?: string;
}

function packageFeatures(product: string) {
  const name = product.toLowerCase();
  const form = name.match(/\b(jar|slip|brick|disposable|cartridge|pouch|tin|hash\s*hole|temple ball|bottle|pack)s?\b/)?.[1].replace(/\s/g,'') || '';
  const size = name.match(/\b(?:\d+\s*x\s*)?\d+(?:\.\d+)?\s*(?:g|mg|ml|oz|pk)\b/g)?.join(' ').replace(/\s/g,'') || '';
  return { form, size };
}

export function matchesPackage(design: string, product: string) {
  const forms = design.toLowerCase().match(/\b(?:jar|slip|brick)s?\b/g);
  return !forms || forms.some(form => form.replace(/s$/, '') === packageFeatures(product).form);
}

// Rows are newest first. A repeated or very large job gets one vote per product.
export function chooseHistory(rows: (DesignHistory & { completed?: boolean })[], product: string): DesignHistory | undefined {
  const target = packageFeatures(product);
  const seen = new Set<string>();
  const groups = new Map<string, { row: DesignHistory; votes: number; specificity: number }>();
  let sibling: DesignHistory | undefined;
  for (const row of rows) {
    const name = row.product.trim().toLowerCase();
    const exact = name === product.trim().toLowerCase();
    const { form, size } = packageFeatures(name);
    if (!exact && form !== target.form && ((form && target.form) || ['jar','slip','brick'].includes(form || target.form))) continue;
    const samePack = form === target.form && !!size && size === target.size;
    if (samePack && !exact && row.packaging) sibling ??= row;
    if (seen.has(name)) continue;
    seen.add(name);
    const specificity = exact ? 3 : samePack ? 2 : form === target.form ? 1 : 0;
    const key = specificity + JSON.stringify(row.style ?? row.templateId);
    const group = groups.get(key) ?? { row, votes: 0, specificity };
    group.votes += row.completed ? 2 : 1;
    groups.set(key, group);
  }
  const best = [...groups.values()].sort((a,b) => b.specificity-a.specificity || b.votes-a.votes)[0]?.row;
  if (!best) return;
  const { templateId, design, product: source, style } = best;
  const result: DesignHistory = { templateId, design, product:source, style };
  if (sibling) {
    result.packaging = sibling.packaging;
    result.checklistSource = sibling.product;
  }
  return result;
}

interface Rank {
  style: LayoutStyle; history?: DesignHistory; exact?: boolean; related?: boolean;
  product: string; design: string; favorite?: boolean;
  missing: number; inputs: number; penalty: number; blocked?: boolean; long?: boolean;
}

export function rankDesign({style,history,exact,related,product,design,favorite,missing,inputs,penalty,blocked,long}: Rank) {
  const prior = history?.style;
  const bucket = missing ? 3 : blocked ? 2 : inputs ? 1 : 0;
  let score = bucket * 10000 + missing * 10 + inputs * 200 + penalty;
  // Keep specialized previews visible, but prefer a general layout on other packages.
  if (!matchesPackage(design,product)) score += 160;
  if (prior) {
    if (style.width !== prior.width || style.height !== prior.height || (style.shape || 'rectangle') !== (prior.shape || 'rectangle')) score += 22;
    if (style.vertical !== prior.vertical) score += 9;
    if (style.processor !== prior.processor) score += 6;
    if (style.tac !== prior.tac) score += 6;
    if (style.mg !== prior.mg) score += 4;
    if (style.weight !== prior.weight) score += 2;
  }
  if (favorite) score -= 160;
  else if (exact) score -= 65;
  else if (related) score -= 12;
  if (long && style.height <= .5) score += 90;
  return score;
}

export function printBreakdown(quantity: number, available: number) {
  const fresh = Math.min(quantity,available);
  return { fresh, repeats: quantity-fresh };
}

export function idCounts(ids: string[], used: string[], pending: string[]) {
  const sent = new Set(used), held = new Set(pending);
  const counts = { fresh:0, repeats:0, pending:0 };
  for (const id of new Set(ids.map(s => s.trim()).filter(Boolean))) {
    counts[held.has(id) ? 'pending' : sent.has(id) ? 'repeats' : 'fresh']++;
  }
  return counts;
}
