import type { LabelFormat, TemplateElement } from './types';

// OCM's minimum dimensions in inches, using the official SVG view boxes.
const longSide = .5 * 242.3 / 82.7;
const minimums = {
  horizontal: { width: longSide, height: .5 },
  vertical: { width: .5, height: longSide },
  square: { width: 1.25, height: 1.25 },
};

export function nySymbolMinimum(el: TemplateElement) {
  return el.type === 'image' && el.nySymbol ? minimums[el.nySymbol] : undefined;
}

export function canUseNySymbols(elements: TemplateElement[], format: LabelFormat) {
  return elements.every(el => {
    const min = nySymbolMinimum(el);
    return !min || (format.type === 'sheet' && format.width >= min.width && format.height >= min.height);
  });
}

/** Keep the opposite edge fixed during a drag, including when the minimum is reached. */
export function fitNySymbol(el: TemplateElement, format: LabelFormat, handle = ''): TemplateElement {
  const min = nySymbolMinimum(el);
  if (!min) return el;
  const sx = el.width / min.width, sy = el.height / min.height;
  const requested = handle.length === 2 ? Math.max(sx, sy) : handle === 'n' || handle === 's' ? sy : sx;
  const scale = Math.max(1, Math.min(requested, format.width / min.width, format.height / min.height));
  const width = min.width * scale, height = min.height * scale;
  const x = el.x + (handle.includes('w') ? el.width - width : 0);
  const y = el.y + (handle.includes('n') ? el.height - height : 0);
  return { ...el, width, height,
    x: Math.max(0, Math.min(x, format.width - width)),
    y: Math.max(0, Math.min(y, format.height - height)),
  };
}
