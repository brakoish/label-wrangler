import type { LabelFormat, TemplateElement, TextElement } from './types';
import { printedBounds, itemName, type Box, type LayoutProblem } from './designerLayout';

/**
 * Round (die-cut circle) labels. The printer still prints the square box the
 * circle sits in (the ZPL and the print path are exactly as for a square
 * label); this file only knows where the label paper is, so the designer and
 * the previews can show the circle and warn about items that reach past it.
 */

/** Space kept clear inside the round edge, in inches: die-cut rolls drift a little. */
export const ROUND_SAFE_MARGIN_IN = 0.0625;

export function isRoundFormat(format: Pick<LabelFormat, 'shape'> | null | undefined): boolean {
  return format?.shape === 'circle';
}

/** The circle (an ellipse when the box isn't square) inside a w x h box, shrunk by `inset` on every side. */
export function roundGuide(w: number, h: number, inset = 0): { cx: number; cy: number; rx: number; ry: number } {
  return { cx: w / 2, cy: h / 2, rx: Math.max(0, w / 2 - inset), ry: Math.max(0, h / 2 - inset) };
}

/** An SVG path of the box with the round label cut out (fill-rule evenodd): the backing paper around the circle. */
export function roundCornersPath(x: number, y: number, w: number, h: number): string {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  return `M${x} ${y}H${x + w}V${y + h}H${x}Z M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
}

/** Whether a box (in the same units as w and h) sits wholly inside the ellipse inscribed in w x h, shrunk by inset. */
export function boxInsideRound(box: Box, w: number, h: number, inset = 0, tolerance = 0): boolean {
  const { cx, cy, rx, ry } = roundGuide(w, h, inset);
  if (rx <= 0 || ry <= 0) return false;
  const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]];
  // A tolerance (in label units) grows the ellipse a touch so a corner a dot over doesn't warn.
  const ax = rx + tolerance, ay = ry + tolerance;
  return corners.every(([px, py]) => ((px - cx) / ax) ** 2 + ((py - cy) / ay) ** 2 <= 1);
}

/** Text bent around the circle inside its box (exact-picture designs). */
export function isCurvedText(el: TemplateElement): el is TextElement {
  return el.type === 'text' && ((el as TextElement).curve === 'top' || (el as TextElement).curve === 'bottom');
}

/**
 * The box curved text takes when it is first curved: on a round label, the
 * label's own circle less the safe margin, so the text hugs the edge; on any
 * other label, a square around the box's middle, so its circle is round.
 */
export function curvedTextBox(el: Pick<TemplateElement, 'x' | 'y' | 'width' | 'height'>, format: LabelFormat): Box {
  if (isRoundFormat(format) && format.type === 'thermal') {
    const dpi = format.dpi || 203, inset = Math.round(ROUND_SAFE_MARGIN_IN * dpi);
    return { x: inset, y: inset, width: Math.round(format.width * dpi) - 2 * inset, height: Math.round(format.height * dpi) - 2 * inset };
  }
  const side = Math.min(el.width, el.height);
  return { x: Math.round(el.x + (el.width - side) / 2), y: Math.round(el.y + (el.height - side) / 2), width: side, height: side };
}

/** Whether the circle of curved text (centre cx, cy, radius r) sits inside the label's ellipse, shrunk by inset. */
export function circleInsideRound(cx: number, cy: number, r: number, w: number, h: number, inset = 0, tolerance = 0): boolean {
  const g = roundGuide(w, h, inset);
  if (g.rx <= 0 || g.ry <= 0) return false;
  const ax = g.rx + tolerance, ay = g.ry + tolerance;
  for (let i = 0; i < 72; i++) {
    const t = (i / 72) * 2 * Math.PI, px = cx + r * Math.cos(t), py = cy + r * Math.sin(t);
    if (((px - g.cx) / ax) ** 2 + ((py - g.cy) / ay) ** 2 > 1) return false;
  }
  return true;
}

const CONTENT = new Set(['text', 'barcode', 'qr', 'image', 'line', 'rectangle']);

/** An item's box in label dots as drawn (rotated around its centre), for designs printed as a picture. */
function drawnBox(el: TemplateElement): Box {
  const r = ((el.rotation || 0) % 360 + 360) % 360;
  if (r === 90 || r === 270) {
    const cx = el.x + el.width / 2, cy = el.y + el.height / 2;
    return { x: cx - el.height / 2, y: cy - el.width / 2, width: el.height, height: el.width };
  }
  return { x: el.x, y: el.y, width: el.width, height: el.height };
}

/**
 * Items on a round label that reach past the round edge (less the safe
 * margin): a warning only, never a stop. Items already off the square label
 * are named by the usual check, so they are left out here (`skip`).
 */
export function roundLabelProblems(
  elements: ReadonlyArray<TemplateElement>,
  format: LabelFormat,
  options: { values?: Record<string, string>; measured?: Readonly<Record<string, Box | undefined>>; bitmap?: boolean; skip?: ReadonlySet<string> } = {},
): LayoutProblem[] {
  // Sheet designs: the circle on the canvas is enough.
  if (!isRoundFormat(format) || format.type !== 'thermal') return [];
  const dpi = format.dpi || 203;
  const w = format.width * dpi, h = format.height * dpi;
  const inset = ROUND_SAFE_MARGIN_IN * dpi;
  const problems: LayoutProblem[] = [];
  for (const el of elements) {
    if (!CONTENT.has(el.type) || options.skip?.has(el.id)) continue;
    const box = options.bitmap ? drawnBox(el) : options.measured?.[el.id] ?? printedBounds(el, format, options.values);
    if (!box || box.width <= 0 || box.height <= 0) continue;
    // Curved text only inks along the circle inside its box, not its corners.
    if (options.bitmap && isCurvedText(el)) {
      if (circleInsideRound(box.x + box.width / 2, box.y + box.height / 2, Math.min(box.width, box.height) / 2, w, h, inset, 2)) continue;
    } else if (boxInsideRound(box, w, h, inset, 2)) continue;
    const name = itemName(el);
    problems.push({
      kind: 'outside-round',
      kinds: ['outside-round'],
      ids: [el.id],
      message: `${name.charAt(0).toUpperCase()}${name.slice(1)} reaches past the round edge of the label, so part of it may be cut off.`,
      fix: 'Move it toward the middle or make it smaller',
    });
  }
  return problems;
}
