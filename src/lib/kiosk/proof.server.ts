import type { LabelTemplate, LabelFormat } from '../types';
import { renderThermalBitmap } from '../thermal/render.server';
import type { FeedValues } from '../thermal/bitmap';

// Only try the design's second layout when the normal auto-fit has failed.
// Keep the content, field mappings, minimum type sizes and QR settings intact.
function expandedLayout(template: LabelTemplate, format: LabelFormat) {
  if (!template.elements.some(e => e.longX !== undefined)) return null;
  const elements = template.elements.map(e => {
    const box = { x: e.longX ?? e.x, y: e.longY ?? e.y, width: e.longWidth ?? e.width, height: e.longHeight ?? e.height };
    if (e.type !== 'text') return { ...e, ...box };
    return { ...e, ...box, charWidth: e.longCharWidth ?? e.charWidth,
      content: e.longSingleLine && e.isStatic ? e.content.replace(/\n/g, '  ') : e.content };
  });
  // A later edit in Designs can invalidate the space available for these moves.
  const boxes = elements.filter(e => e.type !== 'text' || !e.curve || e.curve === 'none');
  const dpi = format.dpi || 203;
  if (boxes.some((a,i) => a.rotation || a.x < 0 || a.y < 0 ||
    a.x + a.width > Math.round(format.width * dpi) || a.y + a.height > Math.round(format.height * dpi) ||
    boxes.slice(0,i).some(b => a.x < b.x+b.width && b.x < a.x+a.width && a.y < b.y+b.height && b.y < a.y+a.height))) return null;
  return { ...template, elements };
}

export async function kioskProof(template: LabelTemplate, format: LabelFormat, values: FeedValues) {
  try {
    return { template, bitmap: await renderThermalBitmap(template, format, values), adjusted: false };
  } catch {
    const draft = await renderThermalBitmap(template, format, values, true);
    const fields = draft.warnings.map(w => template.elements.find(e => e.id === w.elementId)?.fieldName);
    if (fields.some(f => f === 'productName' || f === 'lotNumber')) {
      const alternate = expandedLayout(template, format);
      if (alternate) {
        try {
          return { template: alternate, bitmap: await renderThermalBitmap(alternate, format, values), adjusted: true };
        } catch { /* Retain the original draft and its field warnings below. */ }
      }
    }
    return { template, bitmap: draft, adjusted: false };
  }
}
