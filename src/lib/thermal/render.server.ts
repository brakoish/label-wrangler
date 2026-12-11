import sharp from 'sharp';
import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { curveSpanDegrees, type LabelFormat, type LabelTemplate, type TemplateElement, type TextElement } from '../types';
import { printShiftDots, thermalRenderGeometry } from './geometry';
import { BITMAP_VERSION, bitmapZpl, packMonochrome, rasterSize, resolveThermalContent, unpackMonochrome, type FeedValues } from './bitmap';

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const xml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const finite = (n: unknown, min: number, max: number, name: string) => {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new Error(`Invalid ${name}`);
  return n;
};
const colour = (s: string | undefined, fallback = '#000000') => {
  if (!s) return fallback;
  if (!/^#[a-f\d]{3}([a-f\d]{3})?$/i.test(s)) throw new Error('Use a hex artwork colour');
  return s;
};
const fontFamilies: Record<string, string> = { 'Liberation Sans': 'Sans', 'Liberation Serif': 'Serif', 'Liberation Mono': 'Mono' };

const fontFiles = new Map<string, Promise<Buffer>>();
function fontBytes(file: string) {
  if (!fontFiles.has(file)) fontFiles.set(file, readFile(file));
  return fontFiles.get(file)!;
}
// Reject missing glyphs instead of quietly using host-installed fallback fonts.
function hasGlyph(font: Buffer, cp: number) {
  let cmap = 0;
  for (let i = 0; i < font.readUInt16BE(4); i++) {
    const p = 12 + i * 16;
    if (font.toString('ascii', p, p + 4) === 'cmap') cmap = font.readUInt32BE(p + 8);
  }
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const table = cmap + 4 + i * 8, sub = cmap + font.readUInt32BE(table + 4);
    const format = font.readUInt16BE(sub);
    if (format === 12) {
      for (let j = 0; j < font.readUInt32BE(sub + 12); j++) {
        const p = sub + 16 + j * 12, start = font.readUInt32BE(p), end = font.readUInt32BE(p + 4);
        if (cp >= start && cp <= end) return font.readUInt32BE(p + 8) + cp - start !== 0;
      }
    }
    if (format === 4 && cp <= 0xffff) {
      const n = font.readUInt16BE(sub + 6) / 2;
      for (let j = 0; j < n; j++) {
        const end = font.readUInt16BE(sub + 14 + j * 2), start = font.readUInt16BE(sub + 16 + n * 2 + j * 2);
        if (cp < start || cp > end) continue;
        const delta = font.readInt16BE(sub + 16 + n * 4 + j * 2), p = sub + 16 + n * 6 + j * 2, offset = font.readUInt16BE(p);
        if (!offset) return ((cp + delta) & 0xffff) !== 0;
        const glyph = font.readUInt16BE(p + offset + (cp - start) * 2);
        return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
      }
    }
  }
  return false;
}
let fontIdentity: Promise<string> | null = null;
function fontsDigest() {
  if (!fontIdentity) fontIdentity = Promise.all(Object.values(fontFamilies).flatMap(family => ['Regular', 'Bold', 'Italic', 'BoldItalic'].map(style => fontBytes(path.join(process.cwd(), 'assets/thermal-fonts', `Liberation${family}-${style}.ttf`))))).then(files => hash(Buffer.concat(files)));
  return fontIdentity;
}

export function validateBitmapDesign(template: LabelTemplate, format: LabelFormat) {
  if (template.thermalRenderMode !== 'bitmap-v1' || format.type !== 'thermal') throw new Error('Bitmap rendering requires a bitmap thermal template');
  if (![203, 300, 600].includes(format.dpi || 203)) throw new Error('Choose 203, 300 or 600 DPI');
  finite(format.width, .01, 56, 'label width'); finite(format.height, .01, 20, 'label height');
  const across = finite(format.labelsAcross ?? 1, 1, 25, 'labels across');
  if (!Number.isInteger(across)) throw new Error('Labels across must be an integer');
  finite(format.horizontalGapThermal ?? 0, 0, 4, 'lane gap'); finite(format.sideMarginThermal ?? 0, 0, 4, 'side margin');
  if (format.linerWidth != null) finite(format.linerWidth, .01, 56, 'liner width');
  const geo = thermalRenderGeometry(format);
  const used = 2 * geo.effectiveSideMDots + across * geo.labelWDots + (across - 1) * Math.round((format.horizontalGapThermal || 0) * (format.dpi || 203));
  if (used > geo.linerDots + 1) throw new Error('Labels, margins and gaps exceed the liner width');
  rasterSize(geo.linerDots, geo.heightDots);
  if (!Array.isArray(template.elements) || template.elements.length > 200) throw new Error('Invalid template elements');
  const ids = new Set<string>();
  for (const e of template.elements) {
    if (!e || typeof e.id !== 'string' || ids.has(e.id)) throw new Error('Invalid element ID'); ids.add(e.id);
    if (!['text', 'qr', 'barcode', 'image', 'line', 'rectangle'].includes(e.type)) throw new Error('Unsupported artwork');
    finite(e.x, -12000, 12000, 'x'); finite(e.y, -12000, 12000, 'y'); finite(e.zIndex, -10000, 10000, 'layer');
    finite(e.width, 1, 12000, 'element width'); finite(e.height, 1, 12000, 'element height');
    if (![0, 90, 180, 270].includes(e.rotation)) throw new Error('Use right-angle artwork rotation');
    if (e.width * e.height > 12_000_000) throw new Error('Artwork is too large');
    for (const name of ['content', 'defaultValue', 'prefix', 'suffix', 'fieldName'] as const) {
      const value = (e as unknown as Record<string, unknown>)[name];
      if (value != null && (typeof value !== 'string' || value.length > 8192)) throw new Error(`Invalid ${name}`);
    }
  }
  return geo;
}

type Artwork = { margin?: number; fittedFontSize?: number; overflow?: boolean; png: Buffer; width: number; height: number; quiet?: number; padding?: [number, number, number, number] };
async function textArtwork(e: TextElement, content: string, dpi: number, editing = false): Promise<Artwork> {
  const family = fontFamilies[e.fontFamily];
  if (!family) throw new Error(`Font "${e.fontFamily}" is not bundled. Choose Liberation Sans, Serif or Mono.`);
  if (!['normal', 'bold'].includes(e.fontWeight) || !['normal', 'italic'].includes(e.fontStyle ?? 'normal')) throw new Error('Invalid font style');
  if (!['left', 'center', 'right'].includes(e.textAlign) || !['top', 'middle', 'bottom'].includes(e.verticalAlign ?? 'top')) throw new Error('Invalid text alignment');
  const style = `${e.fontWeight === 'bold' ? 'Bold' : ''}${e.fontStyle === 'italic' ? 'Italic' : ''}` || 'Regular';
  const fontfile = path.join(process.cwd(), 'assets', 'thermal-fonts', `Liberation${family}-${style}.ttf`);
  const font = await fontBytes(fontfile);
  for (const char of new Set(content)) if (!/\s/.test(char) && !hasGlyph(font, char.codePointAt(0)!)) throw new Error(`The bundled font has no glyph for ${char}`);
  const fontSize = finite(e.fontSize, .5, 200, 'font size');
  // Converted legacy text often omits this flag. Bitmap defaults to fitting the
  // complete value; an explicit false still requests strict fixed-size text.
  const min = e.autoFit !== false ? finite(e.minFontSize ?? Math.min(4, fontSize), .5, fontSize, 'minimum font size') : fontSize;
  const leading = finite(e.lineHeight ?? 1.2, .1, 10, 'line height');
  const tracking = finite(e.letterSpacing ?? 0, -20, 100, 'tracking');
  const scaleX = finite(e.charWidth ?? 1, .1, 3, 'character scale');
  let size = fontSize;
  for (;;) {
    const markup = `<span foreground="${colour(e.color)}" letter_spacing="${Math.round(tracking / scaleX * 1024)}" line_height="${leading}" fallback="false">${xml(content)}</span>`;
    const { data, info } = await sharp({ text: {
      text: markup, font: `Liberation ${family} ${style === 'Regular' ? '' : style.replace('BoldItalic', 'Bold Italic')} ${size}`,
      fontfile, dpi, width: Math.max(1, Math.floor(e.width / scaleX)), wrap: 'word-char', align: e.textAlign, rgba: true,
    } }).png().toBuffer({ resolveWithObject: true });
    const width = Math.max(1, Math.round(info.width * scaleX));
    const fits = width <= Math.round(e.width) && info.height <= Math.round(e.height);
    if (fits || (editing && size <= min)) {
      return { fittedFontSize: size, overflow: !fits, png: scaleX === 1 ? data : await sharp(data).resize(width, info.height, { fit: 'fill' }).png().toBuffer(), width, height: info.height };
    }
    if (size <= min) throw new Error('Text overflows its box. Enlarge the box, reduce type size, or enable Auto-fit.');
    size = Math.max(min, Math.round((size - .25) * 100) / 100);
  }
}

// Curved text (TextElement.curve): the straight line of text is bent around
// the circle that fits inside the element's box, hugging its edge, at the top
// (reading clockwise) or the bottom (reading left to right, upright). Used on
// round labels. Straight text never comes here, so its pixels are unchanged.
// It may run as far round as the element's arcSpan (half the circle unless
// set), centred on 12 o'clock or 6 o'clock.
async function curvedTextArtwork(e: TextElement, content: string, dpi: number, editing = false): Promise<Artwork> {
  const maxSpan = curveSpanDegrees(e) * Math.PI / 180;
  const width = Math.round(e.width), height = Math.round(e.height);
  const line = content.replace(/\s*\n\s*/g, ' ');
  const fontSize = finite(e.fontSize, .5, 200, 'font size');
  const min = e.autoFit !== false ? finite(e.minFontSize ?? Math.min(4, fontSize), .5, fontSize, 'minimum font size') : fontSize;
  const outer = Math.min(width, height) / 2;
  let size = fontSize;
  let straight: Artwork;
  let span: number;
  let mid: number;
  for (;;) {
    straight = await textArtwork({ ...e, autoFit: false, fontSize: size, width: 12000, height: 12000, textAlign: 'left' }, line, dpi);
    mid = outer - straight.height / 2;
    span = mid > 0 ? straight.width / mid : Infinity;
    const fits = straight.height < outer && span <= maxSpan;
    if (fits) break;
    if (size <= min) {
      if (editing && mid > 0) break;
      throw new Error('Curved text is too long for its circle. Make the box bigger, reduce type size, or enable Auto-fit.');
    }
    size = Math.max(min, Math.round((size - .25) * 100) / 100);
  }
  const overflow = !(straight.height < outer && span <= maxSpan);
  const { data: src, info } = await sharp(straight.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const sw = info.width, sh = info.height;
  const alpha = (u: number, v: number) => {
    if (u < 0 || v < 0 || u > sw - 1 || v > sh - 1) return 0;
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), fx = u - x0, fy = v - y0;
    const a = (x: number, y: number) => src[(y * sw + x) * 4 + 3];
    return (a(x0, y0) * (1 - fx) + a(x1, y0) * fx) * (1 - fy) + (a(x0, y1) * (1 - fx) + a(x1, y1) * fx) * fy;
  };
  const ink = colour(e.color);
  const full = ink.length === 4 ? ink.replace(/[a-f\d]/gi, c => c + c) : ink;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(full.slice(i, i + 2), 16));
  const out = Buffer.alloc(width * height * 4);
  const cx = width / 2, cy = height / 2, top = e.curve !== 'bottom';
  // Too long (a draft while editing): show the part that fits its arc.
  const shown = Math.min(span, maxSpan), start = -shown / 2, end = shown * mid;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x + .5 - cx, dy = y + .5 - cy, radius = Math.hypot(dx, dy);
    // Angle along the text from its middle: clockwise from 12 o'clock on top,
    // anticlockwise from 6 o'clock at the bottom so the text reads upright.
    const angle = top ? Math.atan2(dx, -dy) : Math.atan2(dx, dy);
    const along = (angle - start) * mid;
    if (along < 0 || along > end) continue;
    const u = along - .5;
    const v = (top ? outer - radius : radius - (outer - sh)) - .5;
    const a = alpha(u, v);
    if (!a) continue;
    const p = (y * width + x) * 4;
    out[p] = r; out[p + 1] = g; out[p + 2] = b; out[p + 3] = Math.round(a);
  }
  return { fittedFontSize: size, overflow, png: await sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer(), width, height };
}

async function symbolArtwork(e: Extract<TemplateElement, { type: 'qr' | 'barcode' }>, value: string, dpi: number): Promise<Artwork> {
  const width = Math.round(e.width), height = Math.round(e.height);
  let shapes = '';
  let padding: Artwork['padding'];
  let quiet: number | undefined;
  if (e.type === 'qr') {
    if (!['L', 'M', 'Q', 'H'].includes(e.errorCorrection)) throw new Error('Invalid QR correction');
    const qr = QRCode.create(value, { errorCorrectionLevel: e.errorCorrection });
    const modules = qr.modules.size, scale = Math.floor(Math.min(width, height) / (modules + 8));
    if (scale < 1) throw new Error(`QR needs at least ${modules + 8} dots including its quiet zone`);
    const x0 = Math.floor((width - (modules + 8) * scale) / 2) + 4 * scale;
    const y0 = Math.floor((height - (modules + 8) * scale) / 2) + 4 * scale;
    const used = (modules + 8) * scale;
    quiet = 4 * scale;
    padding = [x0 - 4 * scale, y0 - 4 * scale, width - (x0 - 4 * scale) - used, height - (y0 - 4 * scale) - used];
    for (let y = 0; y < modules; y++) for (let x = 0; x < modules; x++) if (qr.modules.get(y, x)) shapes += `<rect x="${x0 + x * scale}" y="${y0 + y * scale}" width="${scale}" height="${scale}"/>`;
  } else {
    if (!['CODE128', 'CODE39', 'UPC', 'EAN13', 'EAN8', 'ITF14'].includes(e.barcodeFormat)) throw new Error('Unsupported barcode');
    const target = {} as { encodings?: Array<{ data: string }> };
    JsBarcode(target, value, { format: e.barcodeFormat, displayValue: false, margin: 0, width: 1 });
    const bits = target.encodings?.map(v => v.data).join('') || '';
    if (!bits || /[^01]/.test(bits)) throw new Error('Invalid barcode content');
    const scale = Math.floor(width / (bits.length + 20)), textHeight = e.showText ? Math.round(10 * dpi / 72) : 0;
    if (scale < 1 || height - textHeight < 8) throw new Error('Barcode box is too small for whole-dot modules and quiet zones');
    const left = Math.floor((width - bits.length * scale) / 2);
    for (let i = 0; i < bits.length; i++) if (bits[i] === '1') shapes += `<rect x="${left + i * scale}" y="0" width="${scale}" height="${height - textHeight}"/>`;
  }
  const base = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/><g fill="black">${shapes}</g></svg>`)).png().toBuffer();
  if (e.type === 'barcode' && e.showText) {
    const label = await textArtwork({ ...e, type: 'text', fontFamily: 'Liberation Sans', fontSize: 8, minFontSize: 4, autoFit: true, fontWeight: 'normal', textAlign: 'center', color: '#000000', lineHeight: 1, height: Math.round(10 * dpi / 72) }, value, dpi);
    return { png: await sharp(base).composite([{ input: label.png, left: Math.floor((width - label.width) / 2), top: height - label.height }]).png().toBuffer(), width, height };
  }
  return { png: base, width, height, padding, quiet };
}

async function elementArtwork(e: TemplateElement, values: Record<string, string>, dpi: number, editing = false): Promise<Artwork | null> {
  const width = Math.round(e.width), height = Math.round(e.height);
  if (e.type === 'text' || e.type === 'qr' || e.type === 'barcode') {
    const value = resolveThermalContent(e, values);
    if (!value.trim()) { if (e.type !== 'text') throw new Error('Missing QR/barcode value'); return null; }
    if (value.length > 8192 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error('Unsupported control character or oversized content');
    if (e.type === 'text' && (e.curve === 'top' || e.curve === 'bottom')) return curvedTextArtwork(e, value, dpi, editing);
    if (e.type === 'text') {
      const text = await textArtwork(e, value, dpi, editing);
      if (text.overflow) {
        const w = Math.min(width, text.width), h = Math.min(height, text.height);
        return { overflow: true, png: await sharp(text.png).extract({ left: 0, top: 0, width: w, height: h }).png().toBuffer(), width: w, height: h };
      }
      const left = e.textAlign === 'center' ? Math.floor((width - text.width) / 2) : e.textAlign === 'right' ? width - text.width : 0;
      const top = e.verticalAlign === 'middle' ? Math.floor((height - text.height) / 2) : e.verticalAlign === 'bottom' ? height - text.height : 0;
      return { png: await sharp({ create: { width, height, channels: 4, background: '#00000000' } }).composite([{ input: text.png, left, top }]).png().toBuffer(), width, height };
    }
    return symbolArtwork(e, value, dpi);
  }
  if (e.type === 'image') {
    if (!e.src) throw new Error('Image is missing');
    const match = /^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/.exec(e.src);
    if (!match || e.src.length > 6_000_000 || !['contain', 'cover', 'fill'].includes(e.objectFit)) throw new Error('Use a valid embedded image');
    const bytes = Buffer.from(match[2], 'base64');
    if (match[1] === 'svg+xml' && /<!|href|url\s*\(|<script|<foreignObject|&|@import|\\/i.test(bytes.toString())) throw new Error('Flatten SVG references before printing');
    return { png: await sharp(bytes, { limitInputPixels: 16_000_000 }).resize(width, height, { fit: e.objectFit, background: '#00000000' }).png().toBuffer(), width, height };
  }
  const stroke = finite(e.strokeWidth, 0, 100, 'stroke width') * dpi / 72;
  if (e.type === 'line' && (e.lineStyle === 'dotted' || e.lineStyle === 'dashed')) {
    // Stroke extends beyond the segment, not just inside its often one-dot-high box.
    // Symmetric padding keeps the same center when the artwork is rotated.
    const margin = Math.ceil(stroke / 2) + 1;
    const paddedWidth = width + margin * 2, paddedHeight = height + margin * 2;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${paddedWidth}" height="${paddedHeight}"><line x1="${margin}" y1="${margin}" x2="${margin + width}" y2="${margin + height}" stroke="${colour(e.color)}" stroke-width="${stroke}" stroke-dasharray="${e.lineStyle === 'dotted' ? `0 ${stroke * 3}` : `${stroke * 4} ${stroke * 2}`}" stroke-linecap="${e.lineStyle === 'dotted' ? 'round' : 'butt'}"/></svg>`;
    return { png: await sharp(Buffer.from(svg)).png().toBuffer(), width: paddedWidth, height: paddedHeight, margin };
  }
  const shape = e.type === 'line'
    ? `<line x1="${stroke / 2}" y1="${stroke / 2}" x2="${width - stroke / 2}" y2="${height - stroke / 2}" stroke="${colour(e.color)}" stroke-width="${stroke}"/>`
    : `<rect x="${stroke / 2}" y="${stroke / 2}" width="${Math.max(0, width - stroke)}" height="${Math.max(0, height - stroke)}" rx="${finite(e.borderRadius, 0, 1000, 'corner radius')}" fill="${e.fillColor ? colour(e.fillColor) : 'none'}" stroke="${colour(e.strokeColor)}" stroke-width="${stroke}"/>`;
  return { png: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shape}</svg>`)).png().toBuffer(), width, height };
}

// Request-scoped reuse of identical element artwork across variable-data feeds.
// Never retain a run's values globally; cap both entry count and PNG bytes.
/** Move a white-backed RGBA raster by (dx, dy) dots; what leaves the edge is dropped. */
function shiftRgba(src: Buffer, width: number, height: number, dx: number, dy: number) {
  const out = Buffer.alloc(src.length, 255);
  const w = width - Math.abs(dx);
  if (w <= 0 || Math.abs(dy) >= height) return out;
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    const sx = Math.max(0, -dx), tx = Math.max(0, dx);
    src.copy(out, (y * width + tx) * 4, (sy * width + sx) * 4, (sy * width + sx + w) * 4);
  }
  return out;
}

export function createBitmapRenderer() {
  const artwork = new Map<string, Artwork | null>();
  return (template: LabelTemplate, format: LabelFormat, values: FeedValues = {}, editing = false) =>
    renderThermalBitmap(template, format, values, editing, artwork);
}

export async function renderThermalBitmap(template: LabelTemplate, format: LabelFormat, fieldValues: FeedValues = {}, editing = false, artwork = new Map<string, Artwork | null>()) {
  const geo = validateBitmapDesign(template, format), across = format.labelsAcross || 1, dpi = format.dpi || 203;
  const lanes = Array.isArray(fieldValues) ? Array.from({ length: across }, (_, i) => fieldValues[i] ?? null) : Array.from({ length: across }, () => fieldValues);
  for (const lane of lanes) if (lane != null && (typeof lane !== 'object' || Array.isArray(lane) || Object.values(lane).some(v => typeof v !== 'string' || v.length > 8192))) throw new Error('Invalid resolved values');
  // A print move applies to printing, not to the designer's drawing. Sizes
  // without one hash exactly as before the setting existed.
  const shift = editing ? { dx: 0, dy: 0 } : printShiftDots(format);
  const { printShiftX: _sx, printShiftY: _sy, ...digestFormat } = format;
  void _sx; void _sy;
  const inputDigest = hash(JSON.stringify({ version: BITMAP_VERSION, engine: sharp.versions, platform: process.platform, arch: process.arch, fonts: await fontsDigest(), elements: template.elements, format: digestFormat, lanes, ...(shift.dx || shift.dy ? { printMove: { pictureX: shift.dx, labelTop: shift.dy } } : {}) }));
  const feedLayers: sharp.OverlayOptions[] = [];
  const qrInkBounds: Record<string, { x: number; y: number; width: number; height: number }> = {};
  const qrBounds: Record<string, { x: number; y: number; width: number; height: number }> = {};
  const editorLayers: Array<{ elementId: string; x: number; y: number; width: number; height: number; url: string }> = [];
  const advisories: Array<{ elementId: string; message: string }> = [];
  const warnings: Array<{ elementId: string; message: string }> = [];
  for (let laneIndex = 0; laneIndex < across; laneIndex++) {
    const values = lanes[laneIndex];
    if (values == null) continue;
    const layers: sharp.OverlayOptions[] = [];
    for (const e of [...template.elements].sort((a, b) => a.zIndex - b.zIndex)) {
      const warn = (message: string) => { if (!editing) throw new Error(message); if (!warnings.some(w => w.elementId === e.id && w.message === message)) warnings.push({ elementId: e.id, message }); };
      try {
        const key = JSON.stringify([dpi, editing, e, resolveThermalContent(e, values)]);
        let art = artwork.get(key);
        if (art === undefined) {
          art = await elementArtwork(e, values, dpi, editing);
          const entryBytes = key.length * 2 + (art?.png.length || 0);
          const retainedBytes = [...artwork].reduce((n, [k, a]) => n + k.length * 2 + (a?.png.length || 0), 0);
          if (artwork.size >= 256 || retainedBytes + entryBytes > 8_000_000) artwork.clear();
          if (entryBytes <= 8_000_000) artwork.set(key, art);
        }
        if (!art) continue;
        if (art.overflow) warn('Text overflows its box. Draft shows the portion that fits; enlarge the box or reduce type size.');
        let { png, width, height } = art;
        let left = Math.round(e.x) - (art.margin || 0), top = Math.round(e.y) - (art.margin || 0);
        if (e.rotation) {
          const rotated = await sharp(png).rotate(e.rotation, { background: '#00000000' }).png().toBuffer({ resolveWithObject: true });
          png = rotated.data; width = rotated.info.width; height = rotated.info.height;
          if (e.type === 'text') {
            if (e.rotation === 90) left -= art.height;
            if (e.rotation === 180) { left -= art.width; top -= art.height; }
            if (e.rotation === 270) top -= art.width;
          } else { left += Math.round((art.width - width) / 2); top += Math.round((art.height - height) / 2); }
        }
        // QR allocation boxes can contain unused padding beyond the four-module
        // quiet zone. Remove only that padding, preserving the code's position.
        if (art.padding) {
          let [l, t, r, b] = art.padding;
          if (e.rotation === 90) [l, t, r, b] = [b, l, t, r];
          else if (e.rotation === 180) [l, t, r, b] = [r, b, l, t];
          else if (e.rotation === 270) [l, t, r, b] = [t, r, b, l];
          width -= l + r; height -= t + b; left += l; top += t;
          png = await sharp(png).extract({ left: l, top: t, width, height }).png().toBuffer();
        }
        if (e.type === 'qr' && laneIndex === 0) {
          qrBounds[e.id] = { x: left, y: top, width, height };
          const q = art.quiet || 0;
          qrInkBounds[e.id] = { x: left + q, y: top + q, width: width - 2 * q, height: height - 2 * q };
        }
        if (editing && laneIndex === 0) editorLayers.push({ elementId: e.id, x: left, y: top, width, height, url: `data:image/png;base64,${png.toString('base64')}` });
        // Crop to this label only; graphics cannot bleed into the next lane.
        const cropX = Math.max(0, -left), cropY = Math.max(0, -top);
        const cropW = Math.min(width - cropX, geo.labelWDots - Math.max(0, left));
        const cropH = Math.min(height - cropY, geo.heightDots - Math.max(0, top));
        if (cropW <= 0 || cropH <= 0) throw new Error('Artwork is entirely outside the label');
        if (e.type === 'text' && (cropW !== width || cropH !== height)) {
          // Legacy boxes can extend beyond the label while all their ink fits.
          // Reject lost text pixels, not harmless transparent box padding.
          const raw = await sharp(png).ensureAlpha().raw().toBuffer();
          const ink = packMonochrome(raw, width, height), stride = Math.ceil(width / 8);
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            if ((x < cropX || x >= cropX + cropW || y < cropY || y >= cropY + cropH) && (ink[y * stride + (x >> 3)] & (128 >> (x % 8)))) warn('Text extends outside the label. Move or resize it before printing');
          }
        }
        if ((e.type === 'qr' || e.type === 'barcode') && (cropW !== width || cropH !== height)) {
          const q = art.quiet || 0;
          const codeFits = e.type === 'qr' && left + q >= 0 && top + q >= 0 && left + width - q <= geo.labelWDots && top + height - q <= geo.heightDots;
          if (codeFits) advisories.push({ elementId: e.id, message: 'QR clear margin is smaller than recommended. Printing is available; test-scan a printed label.' });
          else warn('QR/barcode is clipped outside the label. Move it inside before printing');
        }
        if (cropW !== width || cropH !== height) png = await sharp(png).extract({ left: cropX, top: cropY, width: cropW, height: cropH }).png().toBuffer();
        layers.push({ input: png, left: Math.max(0, left), top: Math.max(0, top) });
      } catch (error) { warn(`Lane ${laneIndex + 1}, ${e.fieldName || e.id}: ${error instanceof Error ? error.message : 'Artwork failed'}`); }
    }
    const label = await sharp({ create: { width: geo.labelWDots, height: geo.heightDots, channels: 4, background: 'white' } }).composite(layers).png().toBuffer();
    feedLayers.push({ input: label, left: geo.effectiveSideMDots + laneIndex * (geo.labelWDots + Math.round((format.horizontalGapThermal || 0) * dpi)), top: 0 });
  }
  let rgba = await sharp({ create: { width: geo.linerDots, height: geo.heightDots, channels: 4, background: 'white' } }).composite(feedLayers).raw().toBuffer();
  // Up/down goes to the printer's label top (see bitmapZpl); only left/right moves the picture.
  if (shift.dx) rgba = shiftRgba(rgba, geo.linerDots, geo.heightDots, shift.dx, 0);
  const packed = packMonochrome(rgba, geo.linerDots, geo.heightDots), pixelDigest = hash(packed);
  const pixels = unpackMonochrome(packed, geo.linerDots, geo.heightDots);
  const png = await sharp(Buffer.from(pixels), { raw: { width: geo.linerDots, height: geo.heightDots, channels: 4 } }).png().toBuffer();
  return { version: BITMAP_VERSION, width: geo.linerDots, height: geo.heightDots, inputDigest, pixelDigest, packed: editing ? '' : Buffer.from(packed).toString('base64'), warnings, advisories, qrBounds, qrInkBounds, editorLayers, proof: `data:image/png;base64,${png.toString('base64')}`, zpl: editing ? '' : bitmapZpl(packed, geo.linerDots, geo.heightDots, inputDigest, pixelDigest, shift.dy) };
}

// Conversion-only measurement: bake the measured size, never enable ongoing Auto-fit.
export async function fitBitmapCopy(template: LabelTemplate, format: LabelFormat, values: Record<string, string>) {
  validateBitmapDesign(template, format);
  const elements = template.elements.map(e => ({ ...e }));
  const adjustments: Array<{ elementId: string; from: number; to: number }> = [];
  const issues: Array<{ elementId: string; message: string }> = [];
  for (const e of elements) {
    if (e.type !== 'text' || e.curve === 'top' || e.curve === 'bottom') continue;
    const content = resolveThermalContent(e, values);
    if (!content.trim()) continue;
    try {
      const art = await textArtwork({ ...e, autoFit: true, minFontSize: Math.min(e.fontSize, e.minFontSize ?? 4) }, content, format.dpi || 203);
      if (art.fittedFontSize! < e.fontSize) {
        adjustments.push({ elementId: e.id, from: e.fontSize, to: art.fittedFontSize! });
        e.fontSize = art.fittedFontSize!;
      }
    } catch (error) { issues.push({ elementId: e.id, message: (error as Error).message }); }
  }
  return { template: { ...template, elements }, adjustments, issues };
}
