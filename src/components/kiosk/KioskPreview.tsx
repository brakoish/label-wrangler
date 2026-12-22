'use client';
import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { generateZPLWithImages } from '@/lib/zplGenerator';
import { renderZplToDataUrl } from '@/lib/zplRenderClient';
import { prepareRunPreview, type RunPreviewState } from '@/lib/runPreview';
import type { LabelFormat, LabelTemplate } from '@/lib/types';
import { editable } from '@/lib/kiosk/packaging';

export type PreviewStatus = { ready: boolean; blocked?: boolean; digest?: string };
type Proof = { proof: string; adjusted: boolean; digest?: string | null; warnings: { elementId: string }[] };

/**
 * New bitmap labels use the server proof. Saved jobs use their frozen layout.
 * `lanes`: one set of values per label across the roll.
 */
export function KioskPreview({ template, format, lanes, alt, className = '', kiosk, onProof, onFit, vertical }: { template: LabelTemplate; format: LabelFormat; lanes: Array<Record<string, string>>; alt: string; className?: string; kiosk?: boolean; onProof?: (status: PreviewStatus) => void; onFit?: (id:string,ok:boolean)=>void; vertical?:boolean }) {
  const [zoom, setZoom] = useState(false);
  const [result, setResult] = useState<{ key: string; state: RunPreviewState; proof?: Proof } | null>(null);
  const key = JSON.stringify([template.id, template.updatedAt, format.id, lanes]);
  useEffect(() => {
    // A visible blank keeps the field's position without showing a plausible sample or template default.
    const feed = kiosk ? lanes.map(row => Object.fromEntries(Object.entries(row).map(([k,v]) => [k, v.trim() ? v : '___']))) : lanes;
    if (template.thermalRenderMode === 'bitmap-v1' && kiosk) {
      const controller = new AbortController();
      const timer = setTimeout(async () => {
        try {
          const res = await fetch('/api/thermal/render', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            signal: controller.signal, body: JSON.stringify({ template, format, feeds: [feed], kioskPreview: true }) });
          if (!res.ok) throw new Error();
          const proof: Proof = await res.json();
          if (!controller.signal.aborted) setResult({ key, proof, state: { status: 'ready', url: proof.proof } });
        } catch {
          if (!controller.signal.aborted) setResult({ key, state: { status: 'error', message: 'Preview failed' } });
        }
      }, 150);
      return () => { clearTimeout(timer); controller.abort(); };
    }
    return prepareRunPreview(
      () => generateZPLWithImages(template, format, feed.length > 1 ? feed : feed[0] ?? {}),
      (zpl) => renderZplToDataUrl(zpl, format),
      (state) => setResult({ key, state }),
    );
    // key stands for template, format and lanes. Saved print jobs use the original renderer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, kiosk]);
  const state: RunPreviewState = result?.key === key ? result.state : { status: 'loading' };
  const proof = result?.key === key ? result.proof : undefined;
  const blocked = !!proof && !proof.digest;
  useEffect(() => { onProof?.({ ready: state.status === 'ready' && !blocked, blocked, digest: proof?.digest ?? undefined }); }, [onProof, state.status, blocked, proof?.digest]);
  useEffect(() => {
    if (state.status !== 'loading') onFit?.(template.id, state.status === 'ready' && !blocked);
  }, [template.id, state.status, blocked, onFit]);
  const ratio = format.width * Math.max(1,format.labelsAcross || 1) / format.height;
  const upright = vertical && ratio > 1;
  const image = state.status === 'ready' && <img src={state.url} alt={alt} className="max-w-none object-contain" draggable={false}
    style={upright ? {width:ratio*100+'%',height:100/ratio+'%',transform:'rotate(-90deg)',flexShrink:0} : {width:'100%',height:'100%'}} />;
  return (
    <>
    <div className={`relative flex w-full items-center justify-center overflow-hidden ${format.shape === 'circle' ? 'rounded-full' : 'rounded-lg'} bg-zinc-100 ${className}`} style={{ aspectRatio: upright ? 1/ratio : ratio, maxWidth: upright ? '12rem' : undefined, marginInline:'auto' }}>
      {image && <button type="button" className="absolute inset-0 flex cursor-zoom-in items-center justify-center" aria-label={'Enlarge ' + alt} onClick={() => setZoom(true)}>{image}</button>}
      {state.status === 'loading' && <span className="absolute inset-0 animate-pulse bg-zinc-200" aria-label="Drawing the label…" role="img" />}
      {(state.status === 'error' || state.status === 'empty') && (
        <span className="flex flex-col items-center gap-1 p-3 text-center text-sm text-zinc-600">
          <ImageOff className="size-6" aria-hidden="true" />
          Can’t show a picture of this label
        </span>
      )}
    </div>
    {zoom && <Dialog open onClose={() => setZoom(false)} title={template.name} className="max-w-4xl">
      <div className="mx-auto flex w-full items-center justify-center overflow-hidden" style={{aspectRatio:upright ? 1/ratio : ratio,maxWidth:upright ? '35vh' : undefined}}>{image}</div>
    </Dialog>}
    {proof?.adjusted && <p className="text-sm text-emerald-300">Adjusted for a long name or lot. Check the spacing.</p>}
    {blocked && <p role="alert" className="text-sm text-amber-200">Draft only · Check {proof.warnings.map(w => {
      const field = template.elements.find(e => e.id === w.elementId)?.fieldName;
      return field ? editable[field] || field : 'fixed text';
    }).join(', ') || 'the layout'}. This preview can’t print.</p>}
    </>
  );
}
