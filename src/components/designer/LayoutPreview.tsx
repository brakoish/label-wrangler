'use client';

import { useEffect, useId, useState } from 'react';
import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';
import { BarcodeElement, LabelFormat, QRElement, TemplateElement, TextElement, curveSpanDegrees } from '@/lib/types';
import { getBitmapProof } from '@/lib/thermal/client';
import { generateZPL } from '@/lib/zplGenerator';
import { renderZplToDataUrl, thermalRenderGeometry } from '@/lib/zplRenderClient';
import { renderSheetLabelSvg } from '@/lib/sheetPrint';
import { layoutThermalText, wrapThermalText } from '@/lib/thermalTextLayout';
import { barcodeViewBox } from '@/lib/barcodeViewBox';
import { friendlyFieldName } from '@/lib/fieldLabels';
import { isCurvedText, isRoundFormat } from '@/lib/roundLabel';

interface LayoutPreviewProps {
  format: LabelFormat;
  elements: TemplateElement[];
  testData?: Record<string, string>;
  testDataByLabel?: Array<Record<string, string> | undefined>;
  selectedLabelOffset?: number;
  thermalRenderMode?: 'native-v1' | 'bitmap-v1';
}

export function LayoutPreview({ format, elements, testData, testDataByLabel, selectedLabelOffset, thermalRenderMode }: LayoutPreviewProps) {
  if (format.type === 'sheet') {
    return (
      <SheetLayout
        format={format}
        elements={elements}
        testData={testData}
        testDataByLabel={testDataByLabel}
        selectedLabelOffset={selectedLabelOffset}
      />
    );
  }
  if (thermalRenderMode === 'bitmap-v1') return <BitmapLayout format={format} elements={elements} values={testDataByLabel ?? testData ?? {}} />;
  return <RollLayout format={format} elements={elements} testData={testData} />;
}

function BitmapLayout({ format, elements, values }: { format: LabelFormat; elements: TemplateElement[]; values: Record<string, string> | Array<Record<string, string> | undefined> }) {
  const [image, setImage] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    let active = true; setImage(''); setError('');
    getBitmapProof({ id: 'layout', name: '', elements, formatId: format.id, thermalRenderMode: 'bitmap-v1', createdAt: '', updatedAt: '' }, format, values).then(r => { if (active) setImage(r.proof); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [format, elements, values]);
  return image ? <img src={image} alt="Exact thermal bitmap layout" className="mx-auto block max-h-[360px] max-w-full" style={{ imageRendering: 'pixelated' }} /> : <p className="text-xs text-zinc-400">{error || 'Rendering bitmap proof…'}</p>;
}

// Get the viewBox dimensions for the label content (matches LabelPreview)
function getLabelViewBox(format: LabelFormat) {
  const isThermal = format.type === 'thermal';
  const dpi = format.dpi || 203;
  return {
    vbW: isThermal ? format.width * dpi : format.width,
    vbH: isThermal ? format.height * dpi : format.height,
  };
}

// Renders a simplified version of the label content (for tiling)
function resolveElementContent(element: TemplateElement, testData?: Record<string, string>): string {
  if (element.isStatic) {
    if ('content' in element) return element.content || '';
    return '';
  }

  const value = (element.fieldName && testData?.[element.fieldName])
    || element.defaultValue
    || friendlyFieldName(element.fieldName);

  return `${element.prefix || ''}${value}${element.suffix || ''}`;
}

function MiniElements({ elements, vbW, format, testData }: { elements: TemplateElement[]; vbW: number; vbH: number; format: LabelFormat; testData?: Record<string, string> }) {
  const sorted = [...elements].sort((a, b) => a.zIndex - b.zIndex);
  const isThermal = format.type === 'thermal';
  const dpi = format.dpi || 203;
  const curveId = `curve-${useId().replace(/:/g, '')}`;
  return (
    <>
      {sorted.map((el) => {
        switch (el.type) {
          case 'text': {
            const te = el as TextElement;
            const fullText = resolveElementContent(te, testData);
            if (isThermal && isCurvedText(te)) {
              // A sketch of curved text: on the circle inside its box, top or bottom.
              const size = te.fontSize * (dpi / 72), outer = Math.min(el.width, el.height) / 2;
              const cx = el.x + el.width / 2, cy = el.y + el.height / 2;
              const top = te.curve === 'top', r = Math.max(1, top ? outer - size * 0.8 : outer - size * 0.2);
              // Its arc runs as far round as it may wrap, centred on 12 or 6 o'clock.
              const half = curveSpanDegrees(te) * Math.PI / 360, sx = r * Math.sin(half), sy = r * Math.cos(half) * (top ? -1 : 1);
              const d = `M${cx - sx} ${cy + sy}A${r} ${r} 0 ${half > Math.PI / 2 ? 1 : 0} ${top ? 1 : 0} ${cx + sx} ${cy + sy}`;
              return (
                <g key={el.id}>
                  <path id={`${curveId}-${el.id}`} d={d} fill="none" />
                  <text fontSize={size} fontFamily={te.fontFamily} fontWeight={te.fontWeight} fill="#000000" opacity={0.9} textAnchor="middle">
                    <textPath href={`#${curveId}-${el.id}`} startOffset="50%">{fullText.replace(/\s*\n\s*/g, ' ')}</textPath>
                  </text>
                </g>
              );
            }
            const thermalLayout = isThermal && te.autoFit === true
              ? layoutThermalText({
                  content: fullText,
                  width: el.width,
                  height: el.height,
                  fontSize: te.fontSize,
                  dpi,
                  lineHeight: te.lineHeight,
                  charWidth: te.charWidth,
                  autoFit: te.autoFit,
                  minFontSize: te.minFontSize,
                })
              : null;
            const fs = thermalLayout?.fontHeight ?? (isThermal ? te.fontSize * (dpi / 72) : te.fontSize / 72);
            const lh = thermalLayout?.lineAdvance ?? fs * (te.lineHeight || 1.2);
            const maxCpl = Math.max(1, Math.floor(el.width / Math.max(0.001, fs * 0.5)));
            const lines = thermalLayout?.visibleLines ?? wrapThermalText(fullText, maxCpl);

            let anchor: 'start' | 'middle' | 'end' = 'start';
            let baseX = el.x;
            if (te.textAlign === 'center') { anchor = 'middle'; baseX = el.x + el.width / 2; }
            else if (te.textAlign === 'right') { anchor = 'end'; baseX = el.x + el.width; }

            return (
              <text key={el.id} fontSize={fs} fontFamily={te.fontFamily} fontWeight={te.fontWeight} textAnchor={anchor} fill={isThermal ? '#000000' : '#374151'} opacity={0.9}>
                {lines.map((line, i) => (
                  <tspan key={i} x={baseX} y={el.y + fs * 0.85 + i * lh}>{line}</tspan>
                ))}
              </text>
            );
          }
          case 'qr':
            return <MiniQr key={el.id} element={el as QRElement} format={format} testData={testData} vbW={vbW} />;
          case 'barcode':
            return <MiniBarcode key={el.id} element={el as BarcodeElement} testData={testData} vbW={vbW} />;
          case 'rectangle':
            return <rect key={el.id} x={el.x} y={el.y} width={el.width} height={el.height} fill="none" stroke="#9ca3af" strokeWidth={vbW * 0.003} />;
          case 'line':
            return <line key={el.id} x1={el.x} y1={el.y} x2={el.x + el.width} y2={el.y + el.height} stroke="#9ca3af" strokeWidth={vbW * 0.003} strokeDasharray={el.lineStyle === 'dotted' ? `0 ${vbW * 0.009}` : el.lineStyle === 'dashed' ? `${vbW * 0.012} ${vbW * 0.006}` : undefined} strokeLinecap={el.lineStyle === 'dotted' ? 'round' : undefined} />;
          default:
            return null;
        }
      })}
    </>
  );
}

function MiniQr({ element, format, testData, vbW }: { element: QRElement; format: LabelFormat; testData?: Record<string, string>; vbW: number }) {
  const [dataUrl, setDataUrl] = useState('');
  const clipId = useId().replace(/:/g, '');
  const content = resolveElementContent(element, testData) || 'QR';
  const thermalGeometry = format.type === 'thermal' ? thermalRenderGeometry(format) : null;

  useEffect(() => {
    let active = true;

    const renderBrowserQr = () => QRCode.toDataURL(content, {
      errorCorrectionLevel: element.errorCorrection,
      width: 128,
      margin: 0,
      color: { dark: '#111827', light: '#ffffff' },
    });

    if (format.type !== 'thermal') {
      renderBrowserQr()
        .then((url: string) => { if (active) setDataUrl(url); })
        .catch(() => { if (active) setDataUrl(''); });
      return () => { active = false; };
    }

    const zpl = generateZPL(
      {
        id: `${element.id}-mini-thermal-preview`,
        name: 'Mini Thermal Preview',
        formatId: format.id,
        elements: [element],
        createdAt: '',
        updatedAt: '',
      },
      format,
      testData,
    );

    renderZplToDataUrl(zpl, format)
      .then((url) => { if (active) setDataUrl(url); })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => { active = false; };
  }, [content, element, format, testData]);

  if (!dataUrl) {
    return <rect x={element.x} y={element.y} width={element.width} height={element.height} fill="#9ca3af" rx={vbW * 0.003} />;
  }

  if (thermalGeometry) {
    return (
      <>
        <clipPath id={clipId}>
          <rect x={element.x} y={element.y} width={element.width} height={element.height} />
        </clipPath>
        <image
          x={-thermalGeometry.effectiveSideMDots}
          y={0}
          width={thermalGeometry.linerDots}
          height={thermalGeometry.heightDots}
          href={dataUrl}
          clipPath={`url(#${clipId})`}
          preserveAspectRatio="none"
          style={{ mixBlendMode: 'multiply' }}
        />
      </>
    );
  }

  return (
    <image
      x={element.x}
      y={element.y}
      width={element.width}
      height={element.height}
      href={dataUrl}
      preserveAspectRatio="xMidYMid meet"
    />
  );
}

function MiniBarcode({ element, testData, vbW }: { element: BarcodeElement; testData?: Record<string, string>; vbW: number }) {
  const [barcodeData, setBarcodeData] = useState<{ svg: string; viewBox: string } | null>(null);
  const content = resolveElementContent(element, testData) || '123456789';

  useEffect(() => {
    try {
      const tempSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      JsBarcode(tempSvg, content, {
        format: element.barcodeFormat,
        width: 2,
        height: 80,
        displayValue: element.showText,
        margin: 0,
        fontSize: 14,
      });
      setBarcodeData({ svg: tempSvg.innerHTML, viewBox: barcodeViewBox(tempSvg.getAttribute('width'), tempSvg.getAttribute('height')) });
    } catch {
      setBarcodeData(null);
    }
  }, [content, element.barcodeFormat, element.showText]);

  if (!barcodeData) {
    return <rect x={element.x} y={element.y} width={element.width} height={element.height} fill="#d1d5db" stroke="#9ca3af" strokeWidth={vbW * 0.002} />;
  }

  return (
    <svg
      x={element.x}
      y={element.y}
      width={element.width}
      height={element.height}
      viewBox={barcodeData.viewBox}
      preserveAspectRatio="xMidYMid meet"
    >
      <g dangerouslySetInnerHTML={{ __html: barcodeData.svg }} />
    </svg>
  );
}

function extractSvgBody(svg: string): string {
  const start = svg.indexOf('>');
  const end = svg.lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return svg;
  return svg.slice(start + 1, end);
}

function SheetLabelCell({
  elements,
  format,
  values,
  contentW,
  contentH,
}: {
  elements: TemplateElement[];
  format: LabelFormat;
  values?: Record<string, string>;
  contentW: number;
  contentH: number;
}) {
  const [svgBody, setSvgBody] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setSvgBody(null);
    renderSheetLabelSvg(elements, format, values || {})
      .then((svg) => {
        if (active) setSvgBody(extractSvgBody(svg));
      })
      .catch(() => {
        if (active) setSvgBody('');
      });
    return () => { active = false; };
  }, [elements, format, values]);

  if (svgBody === null) {
    return <rect x={0} y={0} width={contentW} height={contentH} fill="#ffffff" />;
  }

  if (!svgBody) {
    return <MiniElements elements={elements} vbW={contentW} vbH={contentH} format={format} testData={values} />;
  }

  return <g dangerouslySetInnerHTML={{ __html: svgBody }} />;
}

function SheetLayout({ format, elements, testData, testDataByLabel, selectedLabelOffset }: LayoutPreviewProps) {
  const { vbW: contentW, vbH: contentH } = getLabelViewBox(format);
  const cols = format.columns || 1;
  const rows = format.rows || 1;
  const sheetW = format.sheetWidth || 8.5;
  const sheetH = format.sheetHeight || 11;
  const labelW = format.width;
  const labelH = format.height;
  const sideM = format.sideMargin || 0;
  const topM = format.topMargin || 0;
  const gapX = format.horizontalGap || 0;
  const gapY = format.verticalGap || 0;

  const pad = 0.2;
  const viewW = sheetW + pad * 2;
  const viewH = sheetH + pad * 2;
  const perSheet = cols * rows;
  // A whole sheet of 30 is too small to check: with a label picked, show
  // that one label large first, and the sheet on request.
  const [view, setView] = useState<'label' | 'sheet'>('label');
  const canFocus = selectedLabelOffset !== undefined && perSheet > 1;
  const focusOne = canFocus && view === 'label';
  const caption = `${perSheet.toLocaleString()} label${perSheet === 1 ? '' : 's'} a sheet, ${cols} across and ${rows} down`;

  if (focusOne) {
    const cellData = testDataByLabel ? testDataByLabel[selectedLabelOffset] : testData;
    return (
      <figure className="space-y-2">
        <svg viewBox={`0 0 ${contentW} ${contentH}`} className="mx-auto block h-auto max-h-[420px] w-full max-w-xl rounded-md bg-white" role="img" aria-label={`Label ${selectedLabelOffset + 1} on this sheet`} style={{ aspectRatio: `${labelW} / ${labelH}` }}>
          <SheetLabelCell elements={elements} format={format} values={cellData} contentW={contentW} contentH={contentH} />
        </svg>
        <figcaption className="flex flex-wrap items-center justify-center gap-x-3 text-sm text-zinc-400">
          <span>Label {selectedLabelOffset + 1} of the {perSheet.toLocaleString()} on this sheet</span>
          <button type="button" className="inline-flex min-h-control-sm items-center link" onClick={() => setView('sheet')}>Show the whole sheet</button>
        </figcaption>
      </figure>
    );
  }

  return (
    <figure className="space-y-2">
      <svg
          viewBox={`0 0 ${viewW} ${viewH}`}
          className="mx-auto block h-auto max-h-[360px] w-full"
          role="img"
          aria-label="Sheet layout"
        >
          {/* Sheet */}
          <rect x={pad} y={pad} width={sheetW} height={sheetH} fill="#f9fafb" stroke="#d1d5db" strokeWidth={0.02} rx={0.04} />
          {/* Labels */}
          {Array.from({ length: rows }).map((_, row) =>
            Array.from({ length: cols }).map((_, col) => {
              const cellIndex = row * cols + col;
              const x = pad + sideM + col * (labelW + gapX);
              const y = pad + topM + row * (labelH + gapY);
              if (x + labelW > pad + sheetW + 0.01 || y + labelH > pad + sheetH + 0.01) return null;
              const cellData = testDataByLabel ? testDataByLabel[cellIndex] : testData;
              const isSelected = selectedLabelOffset === cellIndex;
              return (
                <g key={`${row}-${col}`}>
                  <rect
                    x={x}
                    y={y}
                    width={labelW}
                    height={labelH}
                    fill="#ffffff"
                    stroke={isSelected ? '#d97706' : '#e5e7eb'}
                    strokeWidth={isSelected ? 0.025 : 0.01}
                  />
                  <svg x={x} y={y} width={labelW} height={labelH} viewBox={`0 0 ${contentW} ${contentH}`} preserveAspectRatio="xMidYMid meet">
                    <SheetLabelCell
                      elements={elements}
                      format={format}
                      values={cellData}
                      contentW={contentW}
                      contentH={contentH}
                    />
                  </svg>
                </g>
              );
            })
          )}
        </svg>
      <figcaption className="flex flex-wrap items-center justify-center gap-x-3 text-sm text-zinc-400">
        <span>{caption}</span>
        {canFocus && <button type="button" className="inline-flex min-h-control-sm items-center link" onClick={() => setView('label')}>Show one label</button>}
      </figcaption>
    </figure>
  );
}

function RollLayout({ format, elements, testData }: LayoutPreviewProps) {
  const { vbW: contentW, vbH: contentH } = getLabelViewBox(format);
  const round = isRoundFormat(format);
  const clipId = `round-${useId().replace(/:/g, '')}`;
  const across = format.labelsAcross || 1;
  const labelW = format.width;
  const labelH = format.height;
  const gapH = format.horizontalGapThermal || 0;
  const sideM = format.sideMarginThermal || 0;
  const labelGap = format.labelGap || 0;
  const autoLinerW = sideM * 2 + across * labelW + (across - 1) * gapH;
  const linerW = format.linerWidth || autoLinerW;

  // Center the labels on the liner. If the user explicitly set a side margin,
  // honor it; otherwise compute the symmetric offset from liner edge.
  const labelsTotalW = across * labelW + (across - 1) * gapH;
  const centeredSideM = Math.max(0, (linerW - labelsTotalW) / 2);
  const effectiveSideM = sideM > 0 ? sideM : centeredSideM;

  const rowCount = 3;
  const totalH = rowCount * labelH + (rowCount - 1) * labelGap;

  const pad = linerW * 0.06;
  const viewW = linerW + pad * 2;
  const viewH = totalH + pad * 2;

  return (
    <figure className="space-y-2">
      <svg
          viewBox={`0 0 ${viewW} ${viewH}`}
          className="mx-auto block h-auto max-h-[360px] w-full"
          role="img"
          aria-label="Roll layout"
        >
          {round && <defs><clipPath id={clipId} clipPathUnits="userSpaceOnUse"><ellipse cx={contentW / 2} cy={contentH / 2} rx={contentW / 2} ry={contentH / 2} /></clipPath></defs>}
          {/* Liner */}
          <rect x={pad} y={0} width={linerW} height={viewH} fill="#e5e7eb" stroke="#d1d5db" strokeWidth={linerW * 0.005} />
          {/* Labels */}
          {Array.from({ length: rowCount }).map((_, row) =>
            Array.from({ length: across }).map((_, col) => {
              const x = pad + effectiveSideM + col * (labelW + gapH);
              const y = pad + row * (labelH + labelGap);
              return (
                <g key={`${row}-${col}`}>
                  {round
                    ? <ellipse cx={x + labelW / 2} cy={y + labelH / 2} rx={labelW / 2} ry={labelH / 2} fill="#ffffff" stroke="#d1d5db" strokeWidth={linerW * 0.003} />
                    : <rect x={x} y={y} width={labelW} height={labelH} fill="#ffffff" stroke="#d1d5db" strokeWidth={linerW * 0.003} />}
                  <svg x={x} y={y} width={labelW} height={labelH} viewBox={`0 0 ${contentW} ${contentH}`} preserveAspectRatio="xMidYMid meet">
                    {/* Round labels: only what lands on the circle shows. */}
                    <g clipPath={round ? `url(#${clipId})` : undefined}>
                      <MiniElements elements={elements} vbW={contentW} vbH={contentH} format={format} testData={testData} />
                    </g>
                  </svg>
                </g>
              );
            })
          )}
        </svg>
      <figcaption className="text-center text-xs text-zinc-400">{across} across on a {linerW.toFixed(2)}&quot; liner</figcaption>
    </figure>
  );
}
