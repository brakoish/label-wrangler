import QRCode from 'qrcode';
import { curveSpanDegrees, type LabelFormat, type TemplateElement } from './types';
import type { Box, LayoutProblem } from './designerLayout';
import { edgesCrossed, itemName } from './designerLayout';
import { barcodeFit, barcodeFitFix, barcodeFitProblem } from './barcodeFit';

/**
 * Where each item lands on an exact-picture (bitmap) label, as the exact
 * renderer (thermal/render.server) draws it: a barcode paints its whole box
 * (white behind the bars), a QR code paints a square of its modules plus a
 * four-module clear margin centred in its box, text and pictures fill their
 * box. Read-only: used for the designer's notice and "Fix it for me"; it
 * changes nothing that is printed.
 */

type Values = Record<string, string>;

export function resolvedValue(el: TemplateElement, values?: Values): string {
  if (el.isStatic) return 'content' in el ? el.content || '' : '';
  const value = (el.fieldName && values?.[el.fieldName]) || el.defaultValue || ('content' in el ? el.content : '') || '';
  return `${el.prefix || ''}${value}${el.suffix || ''}`;
}

function rotationOf(el: Pick<TemplateElement, 'rotation'>): 0 | 90 | 180 | 270 {
  const r = (((Math.round(el.rotation || 0) % 360) + 360) % 360);
  return r === 90 || r === 180 || r === 270 ? r : 0;
}

/** Modules a side of the QR code the exact renderer draws (the qrcode library), or 0 when it can't encode it. */
export function bitmapQrModules(value: string, ec: 'L' | 'M' | 'Q' | 'H' = 'M'): number {
  try { return QRCode.create(value || 'QR', { errorCorrectionLevel: ec }).modules.size; } catch { return 0; }
}

/** The square a bitmap QR code paints in a w × h box: (modules + 8) × scale, centred. */
export function bitmapQrSide(value: string, ec: 'L' | 'M' | 'Q' | 'H', width: number, height: number): { side: number; scale: number; modules: number } {
  const modules = bitmapQrModules(value, ec);
  if (!modules) return { side: 0, scale: 0, modules: 0 };
  const scale = Math.floor(Math.min(Math.round(width), Math.round(height)) / (modules + 8));
  return { side: Math.max(0, scale) * (modules + 8), scale: Math.max(0, scale), modules };
}

/** The ink box of one item on an exact-picture label, in dots. Null when it draws nothing. */
export function bitmapFootprint(el: TemplateElement, values?: Values): Box | null {
  const x = Math.round(el.x), y = Math.round(el.y), w = Math.round(el.width), h = Math.round(el.height);
  const r = rotationOf(el);
  if (el.type === 'text') {
    if (!resolvedValue(el, values).trim()) return null;
    // Text turns around its top-left corner, as the renderer places it.
    if (r === 90) return { x: x - h, y, width: h, height: w };
    if (r === 180) return { x: x - w, y: y - h, width: w, height: h };
    if (r === 270) return { x, y: y - w, width: h, height: w };
    return { x, y, width: w, height: h };
  }
  if ((el.type === 'barcode' || el.type === 'qr') && !resolvedValue(el, values).trim()) return null;
  if (el.type === 'image' && !el.src) return null;
  if (el.type === 'qr') {
    // A square centred in its box, whichever way it is turned.
    const { side } = bitmapQrSide(resolvedValue(el, values), el.errorCorrection || 'M', w, h);
    if (!side) return null;
    return { x: x + Math.floor((w - side) / 2), y: y + Math.floor((h - side) / 2), width: side, height: side };
  }
  // Other items turn around their centre.
  if (r === 90 || r === 270) return { x: x + Math.round((w - h) / 2), y: y + Math.round((h - w) / 2), width: h, height: w };
  return { x, y, width: w, height: h };
}

/** Letter widths of Liberation Sans Bold (the widest of the fonts), in ems; anything not listed counts as wide. */
const EM_WIDTHS: Record<string, number> = (() => {
  const w: Record<string, number> = {};
  const set = (chars: string, em: number) => { for (const c of chars) w[c] = em; };
  set(" .,/'|", 0.278); set('!():;-"', 0.333); set('0123456789$#?', 0.556); set('ijl', 0.278); set('ft', 0.333); set('r', 0.389); set('z', 0.5);
  set('acekvsxy', 0.556); set('bdghnopqu', 0.611); set('w', 0.778); set('m', 0.889); set('I', 0.278); set('J', 0.556);
  set('FLTZ', 0.611); set('EPSVXY', 0.667); set('ABCDHKNRU', 0.722); set('GOQ', 0.778); set('M', 0.833); set('W', 0.944); set('%&@', 0.889);
  return w;
})();
function textWidthEms(text: string): number {
  let ems = 0;
  for (const c of text) ems += EM_WIDTHS[c] ?? 0.78;
  return ems;
}

/**
 * Curved text only inks a band just inside the circle in its box, along the
 * top or bottom of it, so it doesn't cover what sits in the middle. The band
 * is a little generous (a line and a bit deep). For what sits inside the
 * circle, half the circle (the default wrap) is taken whole; a longer wrap
 * (arcSpan) is taken as far round as the text would reach at its full size,
 * a half circle at least. `reach` is that guess without the half-circle
 * floor, for whether a top arc and a bottom arc run into each other.
 */
type CurveBand = { cx: number; cy: number; outer: number; inner: number; top: boolean; span: number; reach: number };
function curveBand(el: TemplateElement, box: Box, dpi: number, values?: Values): CurveBand | null {
  if (el.type !== 'text' || (el.curve !== 'top' && el.curve !== 'bottom')) return null;
  const outer = Math.min(box.width, box.height) / 2;
  const size = el.fontSize * (dpi / 72), depth = size * 1.3;
  const max = curveSpanDegrees(el) * Math.PI / 180;
  // A guess at the text's length at its full size along its middle line (a little over, measured against the renderer).
  const length = textWidthEms(resolvedValue(el, values).replace(/\s*\n\s*/g, ' ')) * size * (el.charWidth ?? 1);
  const reach = Math.min(max, length / Math.max(1, outer - size / 2) + 0.04);
  const span = max > Math.PI ? Math.max(Math.PI, reach) : Math.PI;
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2, outer, inner: Math.max(0, outer - depth), top: el.curve === 'top', span, reach };
}
/** Where a point is round the band's circle from its middle (12 o'clock top, 6 o'clock bottom), in radians either way. */
function bandAngle(x: number, y: number, band: CurveBand): number {
  const dx = x - band.cx, dy = y - band.cy;
  return Math.abs(band.top ? Math.atan2(dx, -dy) : Math.atan2(dx, dy));
}
function boxTouchesBand(box: Box, band: CurveBand, slack = 2): boolean {
  const nx = Math.min(Math.max(band.cx, box.x), box.x + box.width), ny = Math.min(Math.max(band.cy, box.y), box.y + box.height);
  const near = Math.hypot(nx - band.cx, ny - band.cy);
  const far = Math.max(...[[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]].map(([x, y]) => Math.hypot(x - band.cx, y - band.cy)));
  if (!(near + slack < band.outer && far - slack > band.inner)) return false;
  // Half the circle: the box only has to reach past the middle line.
  if (band.span <= Math.PI) return band.top ? box.y + slack < band.cy : box.y + box.height - slack > band.cy;
  // Longer: look for a dot of the box (less the slack) inside the band's reach.
  const x0 = box.x + slack, x1 = box.x + box.width - slack, y0 = box.y + slack, y1 = box.y + box.height - slack;
  if (x1 <= x0 || y1 <= y0) return false;
  const step = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / 160));
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    const r = Math.hypot(x - band.cx, y - band.cy);
    if (r < band.outer && r > band.inner && bandAngle(x, y, band) <= band.span / 2) return true;
  }
  return false;
}
/** Whether two placed items' ink can meet, knowing curved text leaves its middle empty. */
function inkMeets(a: { el: TemplateElement; box: Box }, b: { el: TemplateElement; box: Box }, dpi: number, plain: (a: Box, b: Box) => boolean, values?: Values): boolean {
  const ba = curveBand(a.el, a.box, dpi, values), bb = curveBand(b.el, b.box, dpi, values);
  if (ba && bb) {
    const rings = Math.hypot(ba.cx - bb.cx, ba.cy - bb.cy) < ba.outer - ba.inner && ba.inner < bb.outer && bb.inner < ba.outer;
    // A top arc and a bottom arc meet only when together they reach more than the whole way round.
    return rings && (ba.top === bb.top || (ba.reach + bb.reach) / 2 > Math.PI);
  }
  if (ba) return boxTouchesBand(b.box, ba);
  if (bb) return boxTouchesBand(a.box, bb);
  return plain(a.box, b.box);
}

/** Items whose ink matters when something lands on them. Lines and frames don't. */
const CONTENT = new Set(['text', 'barcode', 'qr', 'image']);
const CODES = new Set(['barcode', 'qr']);

export function boxesOverlap(a: Box, b: Box, slack = 2): boolean {
  return a.x + slack < b.x + b.width && b.x + slack < a.x + a.width && a.y + slack < b.y + b.height && b.y + slack < a.y + a.height;
}

function insideLabel(box: Box, labelW: number, labelH: number): boolean {
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= labelW && box.y + box.height <= labelH;
}

/** The label edge a box runs off first ("right"), or null. */
export function edgeCrossed(box: Box, labelW: number, labelH: number): 'left' | 'right' | 'top' | 'bottom' | null {
  const over = { left: -box.x, top: -box.y, right: box.x + box.width - labelW, bottom: box.y + box.height - labelH };
  const worst = (Object.entries(over) as Array<[keyof typeof over, number]>).sort((a, b) => b[1] - a[1])[0];
  return worst && worst[1] > 0 ? worst[0] : null;
}

function capitalise(text: string): string { return text.charAt(0).toUpperCase() + text.slice(1); }

function listNames(names: string[]): string {
  return names.length <= 1 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The exact-picture label's problems the designer names in plain words: a
 * barcode the renderer refuses (with the shared verdict, so "Why?" has the
 * measurements), a QR code that runs off the edge, and a barcode or QR code
 * that lands on another item (or has one on top of it), which may not scan.
 */
export function bitmapLayoutProblems(elements: ReadonlyArray<TemplateElement>, format: LabelFormat, values?: Values): LayoutProblem[] {
  if (format.type !== 'thermal') return [];
  const dpi = format.dpi || 203;
  const labelW = Math.round(format.width * dpi), labelH = Math.round(format.height * dpi);
  const placed = elements.filter((el) => CONTENT.has(el.type)).map((el) => ({ el, box: bitmapFootprint(el, values) })).filter((p): p is { el: TemplateElement; box: Box } => !!p.box);
  const problems: LayoutProblem[] = [];
  for (const { el, box } of placed) {
    if (!CODES.has(el.type)) continue;
    const over = placed.filter((other) => other.el.id !== el.id && inkMeets({ el, box }, other, dpi, boxesOverlap, values)).map((other) => other.el);
    const overText = over.length ? `${over.some((o) => o.zIndex > el.zIndex) ? 'is under' : 'prints over'} ${listNames(over.map(itemName))}` : '';
    const lost = over.filter((o) => CODES.has(o.type));
    const lostText = lost.length ? `, so ${lost.length === 1 && over.length === 1 ? 'that' : listNames(lost.map(itemName))} won’t scan either` : '';
    if (el.type === 'barcode') {
      const value = resolvedValue(el, values);
      const fit = barcodeFit(el, value, format, true);
      if (fit.level === 'blocked' && fit.reason !== 'characters') {
        // Off more than one edge: every edge is named where the words are shown (withAllEdges).
        const edges = fit.reason === 'box-off-label' ? edgesCrossed(box, labelW, labelH, 0) : [];
        const extra = edges.filter((edge) => edge !== fit.edge);
        const extraText = fit.edge && extra.length ? `, and it runs off the ${listNames(extra)} edge${extra.length === 1 ? '' : 's'} too` : '';
        problems.push({
          kind: 'off-label', kinds: ['off-label', ...(over.length ? ['overlap' as const] : [])], ids: [el.id, ...over.map((o) => o.id)],
          message: `${capitalise(itemName(el))} ${barcodeFitProblem(fit, value)}${extraText}${overText ? `, and ${overText}` : ''}${lostText}.`,
          fix: barcodeFitFix(fit, 'designer') || undefined, barcodeFit: fit, blocking: true,
          ...(fit.edge && extra.length ? { edges: [fit.edge, ...extra] } : {}),
        });
        continue;
      }
    } else if (!insideLabel(box, labelW, labelH)) {
      const edges = edgesCrossed(box, labelW, labelH, 0);
      const edgeWords = edges.length > 1 ? `${listNames(edges)} edges` : `${edges[0] ?? edgeCrossed(box, labelW, labelH) ?? ''} edge`;
      problems.push({
        kind: 'off-label', kinds: ['off-label', ...(over.length ? ['overlap' as const] : [])], ids: [el.id, ...over.map((o) => o.id)],
        message: `${capitalise(itemName(el))} runs off the ${edgeWords} of the label, so it won’t scan${overText ? `, and ${overText}` : ''}${lostText}.`.replace('the  edge', 'the edge'),
        blocking: true,
      });
      continue;
    }
    if (!over.length) continue;
    // One line per pair of codes: the one drawn on top names it.
    if (over.every((o) => CODES.has(o.type) && problems.some((p) => p.ids[0] === o.id))) continue;
    problems.push({
      kind: 'overlap', kinds: ['overlap'], ids: [el.id, ...over.map((o) => o.id)],
      message: `${capitalise(itemName(el))} ${overText} — it may not scan${lostText}.`,
    });
  }
  return problems;
}

/**
 * Text drawn on top of other text on an exact-picture label (the designer
 * only; the run checks don't use it). The boxes are what the picture fills,
 * so a real overlap (at least 15% of the smaller box, as the printer-font
 * check uses) is named once, by the text drawn on top. A warning, never a
 * stop: the label still prints exactly as shown.
 */
export function bitmapTextOverlaps(elements: ReadonlyArray<TemplateElement>, format: LabelFormat, values?: Values): LayoutProblem[] {
  if (format.type !== 'thermal') return [];
  const dpi = format.dpi || 203;
  const texts = elements.filter((el) => el.type === 'text').map((el): { el: TemplateElement; box: Box | null } => ({ el, box: bitmapFootprint(el, values) })).filter((p): p is { el: TemplateElement; box: Box } => !!p.box);
  const over = new Map<string, { el: TemplateElement; under: TemplateElement[] }>();
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      if (curveBand(a.el, a.box, dpi, values) || curveBand(b.el, b.box, dpi, values)) {
        if (!inkMeets(a, b, dpi, () => true, values)) continue;
        const [top, under] = a.el.zIndex >= b.el.zIndex ? [a.el, b.el] : [b.el, a.el];
        const entry = over.get(top.id) ?? { el: top, under: [] };
        entry.under.push(under);
        over.set(top.id, entry);
        continue;
      }
      const w = Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
      const h = Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);
      if (w <= 0 || h <= 0) continue;
      const smaller = Math.min(a.box.width * a.box.height, b.box.width * b.box.height);
      if (w * h < Math.max(16, smaller * 0.15)) continue;
      const [top, under] = a.el.zIndex >= b.el.zIndex ? [a.el, b.el] : [b.el, a.el];
      const entry = over.get(top.id) ?? { el: top, under: [] };
      entry.under.push(under);
      over.set(top.id, entry);
    }
  }
  return Array.from(over.values()).map(({ el, under }) => ({
    kind: 'overlap' as const, kinds: ['overlap' as const], ids: [el.id, ...under.map((o) => o.id)],
    message: `${capitalise(itemName(el))} covers ${listNames(under.map(itemName))}, so the words run together.`,
  }));
}
