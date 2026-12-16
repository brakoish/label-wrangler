'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Check, ChevronRight, History, LogOut, Package, Printer as PrinterIcon, RotateCcw, Search, Tag } from 'lucide-react';
import { PageTitle } from '@/components/PageTitle';
import { Dialog } from '@/components/ui/Dialog';
import { confirmDialog } from '@/components/ui/feedback';
import { officeStatusLine, type OfficeReviewHold } from '@/lib/officeSendOutcome';
import { friendlyError } from '@/lib/userMessages';
import type { LabelFormat, LabelTemplate } from '@/lib/types';
import type { KioskDesignsAnswer, KioskRunListItem } from '@/lib/kiosk/types';
import {
  KIOSK_TEST_LABELS, KIOSK_CATEGORIES, kioskDesignCheck, kioskDesignProblem, kioskLabelValues, kioskTestCount,
  packageKey, parseQuantity, plainCategory, productCategory, type KioskCategory, type KioskDesignCheck,
} from '@/lib/kiosk/plan';
import { checklist, editable, gaps, inspectLabel, matchesBrand, orderUnits, packageFields, prepareRows, type Packaging, type PrintHistory } from '@/lib/kiosk/packaging';
import { KioskPreview } from './KioskPreview';
import { KioskPrinter, type KioskPrintJob } from './KioskPrinter';
import { signOutEverywhere, useKioskStatus } from './useKioskStatus';



interface Product { key: string; rows: Record<string, string>[]; name: string; category: KioskCategory | null; rawCategory: string }
interface KioskDesign { template: LabelTemplate; format: LabelFormat }
type Step = 'start' | 'design' | 'print';

const labels = (n: number) => (n === 1 ? '1 label' : `${n.toLocaleString('en-US')} labels`);
const nameOf = (row: Record<string, string> | undefined) => (row?.itemName || row?.productName || '').trim() || 'Unnamed product';
function when(iso: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d >= today ? `Today ${time}` : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}
/** Where a past print stands, in a few words. */
function runWords(run: KioskRunListItem): { text: string; tone: 'ok' | 'warn' | 'bad' | 'plain' } {
  const { office, totalLabels, kiosk } = run;
  if (office.failedLabels > 0) return { text: 'Needs a check', tone: 'bad' };
  if (kiosk?.stage === 'stopped') return { text: 'Stopped after the test', tone: 'bad' };
  if (office.onTheWay > 0) return { text: 'Printing', tone: 'warn' };
  if (kiosk?.stage === 'test' && office.sent > 0) return { text: 'Waiting for its check', tone: 'warn' };
  if (office.sent >= totalLabels) return { text: 'Printed', tone: 'ok' };
  if (office.sent > 0) return { text: `${office.sent.toLocaleString('en-US')} of ${totalLabels.toLocaleString('en-US')} printed`, tone: 'warn' };
  return { text: 'Not printed yet', tone: 'plain' };
}
const toneText = { ok: 'text-emerald-300', warn: 'text-amber-200', bad: 'text-red-300', plain: 'text-zinc-400' } as const;
const dot = { ok: 'bg-emerald-400', warn: 'bg-amber-300', bad: 'bg-red-400' } as const;

export function KioskApp() {
  const status = useKioskStatus();
  if (status === undefined) return <Frame><Center title="Opening the kiosk…" /></Frame>;
  if (status === null) {
    return <Frame><Center tone="bad" title="Couldn’t reach Label Wrangler" body="Check the internet connection, then try again."
      action={<button type="button" className="btn btn-primary kiosk-btn" onClick={() => window.location.reload()}><RotateCcw className="size-5" aria-hidden="true" />Try again</button>} /></Frame>;
  }
  if (!status.ready) {
    return <Frame signOut={status.kiosk}><Center tone="bad" title="Kiosk mode isn’t set up yet" body={status.kiosk ? 'Ask a manager.' : 'It needs a one-time setup before staff can use it.'}
      action={!status.kiosk ? <Link href="/runs" className="btn btn-secondary">Back to Runs</Link> : undefined} /></Frame>;
  }
  if (!status.kiosk && !status.preview) {
    return <Frame><Center title="This screen is for the kiosk computer" body="Sign in there with the shared kiosk account. To choose which labels show on the kiosk, turn on “Use on kiosk” for a design in Designs."
      action={<div className="flex flex-wrap gap-3"><Link href="/designer" className="btn btn-primary">Go to Designs</Link><Link href="/runs" className="btn btn-secondary">Back to Runs</Link></div>} /></Frame>;
  }
  return <KioskMain preview={!status.kiosk} />;
}

function Frame({ children, signOut = false, printer, preview = false }: { children: React.ReactNode; signOut?: boolean; printer?: React.ReactNode; preview?: boolean }) {
  const [leaving, setLeaving] = useState(false);
  const leave = async () => {
    if (!await confirmDialog({ title: 'Sign out of the kiosk?', body: 'A manager will need the kiosk password to sign back in.', confirmLabel: 'Sign out' })) return;
    setLeaving(true);
    if (await signOutEverywhere().catch(() => false)) window.location.assign('/login');
    else setLeaving(false);
  };
  return (
    <div className="min-h-dvh bg-zinc-950 text-zinc-100">
      <PageTitle title="Kiosk" />
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <span className="flex items-center gap-2 text-lg font-semibold"><Tag className="size-6 text-amber-400" aria-hidden="true" /><span className="hidden sm:inline">Label Wrangler</span> <span className="font-normal text-zinc-400">Kiosk</span></span>
          <div className="ml-auto flex items-center gap-3">
            {printer}
            {preview && <Link href="/runs" className="btn btn-ghost"><ArrowLeft className="size-5" aria-hidden="true" />Exit kiosk</Link>}
            {signOut && <button type="button" className="btn btn-ghost" onClick={() => void leave()} disabled={leaving}><LogOut className="size-5" aria-hidden="true" />Sign out</button>}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {preview && (
          <p className="mb-4 card border-amber-500/40 p-4 text-base text-amber-100" role="note">
            <strong>Preview.</strong> You can enable designs for staff here. Prints you start here are real labels on the office printer.
          </p>
        )}
        {children}
      </main>
    </div>
  );
}

function Center({ title, body, action, tone }: { title: string; body?: string; action?: React.ReactNode; tone?: 'bad' }) {
  return (
    <div className="mx-auto mt-10 max-w-xl card space-y-4 p-6" role={tone === 'bad' ? 'alert' : 'status'}>
      <h1 className="flex items-start gap-3 text-2xl font-semibold">{tone === 'bad' && <AlertTriangle className="mt-1 size-7 shrink-0 text-red-400" aria-hidden="true" />}{title}</h1>
      {body && <p className="text-lg text-zinc-300">{body}</p>}
      {action}
    </div>
  );
}

/** The office printer's state, for the header (read-only GET /api/office/stations every 15 s). */
function usePrinterLine() {
  const [line, setLine] = useState<ReturnType<typeof officeStatusLine> | null>(null);
  useEffect(() => {
    let active = true;
    const read = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const response = await fetch('/api/office/stations', { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (active && response.ok) setLine(officeStatusLine((data.printers as Array<{ online: boolean; available?: boolean; dispatch_enabled: boolean; paired_at?: string | null; needs_review: boolean; dispatch_hold_reason?: string | null; review_holds?: OfficeReviewHold[] }> | undefined)?.[0]));
      } catch { /* the last answer stays */ }
    };
    void read();
    const timer = setInterval(() => void read(), 15_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return line;
}

function KioskMain({ preview = false }: { preview?: boolean }) {
  const printerLine = usePrinterLine();
  const [step, setStep] = useState<Step>('start');
  const [product, setProduct] = useState<Product | null>(null);
  const [job, setJob] = useState<KioskPrintJob | null>(null);
  const [reprint, setReprint] = useState<KioskRunListItem | null>(null);
  const [todayKey, setTodayKey] = useState(0);
  const top = useRef<HTMLDivElement>(null);

  const go = (next: Step) => { setStep(next); requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' })); };
  const restart = () => { setJob(null); setProduct(null); setTodayKey((k) => k + 1); go('start'); };
  const openRun = (run: KioskRunListItem) => {
    if (run.kiosk && run.kiosk.stage !== 'stopped' && run.office.sent < run.totalLabels && run.office.failedLabels === 0) {
      setJob({ runId: run.id, mode: 'first', count: run.totalLabels, stage: run.kiosk.stage, testCount: run.kiosk.testCount, title: run.kiosk.productName || run.name, designName: run.designName });
      go('print');
    } else setReprint(run);
  };

  const printer = printerLine && (
    <span className={`hidden items-center gap-2 text-sm sm:flex ${printerLine.tone === 'ok' ? 'text-zinc-300' : toneText[printerLine.tone === 'bad' ? 'bad' : 'warn']}`} role="status">
      <span className={`size-2.5 rounded-full ${dot[printerLine.tone]}`} aria-hidden="true" />
      Printer: {printerLine.text}
    </span>
  );

  return (
    <Frame signOut={!preview} preview={preview} printer={printer}>
      <div ref={top} className="scroll-mt-24" />
      {printerLine && printerLine.tone !== 'ok' && (
        <p className={`mb-4 card flex items-center gap-3 p-4 text-base sm:hidden ${toneText[printerLine.tone === 'bad' ? 'bad' : 'warn']}`} role="status">
          <span className={`size-2.5 shrink-0 rounded-full ${dot[printerLine.tone]}`} aria-hidden="true" />Printer: {printerLine.text}
        </p>
      )}
      {step === 'start' && <StartStep onPick={(p) => { setProduct(p); go('design'); }} onOpenRun={openRun} refreshKey={todayKey} />}
      {step === 'design' && product && <DesignStep key={product.key} product={product} onBack={() => go('start')} onOpenRun={openRun}
        onStarted={(started) => { setJob(started); go('print'); }} />}
      {step === 'print' && job && <KioskPrinter key={`${job.mode}:${job.runId}`} job={job} onFinished={restart} />}
      <ReprintDialog run={reprint} onClose={() => setReprint(null)} onStart={(started) => { setReprint(null); setJob(started); go('print'); }} />
    </Frame>
  );
}

// --- 1. Product ----------------------------------------------------------------

function StartStep({ onPick, onOpenRun, refreshKey }: { onPick: (product: Product) => void; onOpenRun: (run: KioskRunListItem) => void; refreshKey: number }) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState('');
  const [error, setError] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const search = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const q = query.trim();
    if (q.length < 2) { setError('Type at least 2 letters of the product name.'); return; }
    setSearching(true); setError('');
    try {
      const response = await fetch(`/api/nabis/search?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'search');
      const rows: Record<string, string>[] = Array.isArray(data.packages) ? data.packages : [];
      const groups = new Map<string, Record<string, string>[]>();
      for (const row of rows) { const key = packageKey(row); if (!key) continue; if (!groups.has(key)) groups.set(key, []); groups.get(key)!.push(row); }
      setProducts(Array.from(groups, ([key, list]) => ({ key, rows: list, name: nameOf(list[0]), category: productCategory(list[0]), rawCategory: String(list[0].category ?? '') })));
      setSearched(q);
      if (data.error) setError('Manifest didn’t answer fully just now. If your product isn’t here, search again in a moment.');
    } catch (e) {
      setProducts([]); setSearched('');
      setError(friendlyError(e, 'Couldn’t search just now. Try again in a minute.').replace(/^search$/, 'Couldn’t search just now. Try again in a minute.'));
    } finally { setSearching(false); }
  };
  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h1 className="text-3xl font-semibold">Print labels</h1>
        <form onSubmit={search} className="flex flex-col gap-3 sm:flex-row" role="search">
          <label htmlFor="kiosk-search" className="sr-only">Product name, batch or package tag</label>
          <input id="kiosk-search" className="field h-14 flex-1 text-xl" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type a product name, batch or tag" autoComplete="off" enterKeyHint="search" autoFocus />
          <button type="submit" className="btn btn-primary kiosk-btn" disabled={searching}><Search className="size-6" aria-hidden="true" />{searching ? 'Searching…' : 'Search'}</button>
        </form>
        {error && <p role="alert" className="text-lg text-red-300">{error}</p>}
        {searched && !searching && !products.length && !error && <p role="status" className="text-lg text-zinc-300">Nothing found for “{searched}”. Check the spelling, or try part of the name.</p>}
        {products.length > 0 && (
          <ul className="grid gap-3 md:grid-cols-2" aria-label="Products found">
            {products.map((p) => {
              const row = p.rows[0];
              const facts = [row.brandName, row.batchNumber || row.batch ? `Batch ${row.batchNumber || row.batch}` : '', p.rawCategory ? plainCategory(p.rawCategory) : '', p.rows.length > 1 ? `${p.rows.length.toLocaleString('en-US')} units` : ''].filter(Boolean);
              return (
                <li key={p.key}>
                  <button type="button" onClick={() => onPick(p)} className="card flex w-full items-center gap-4 p-4 text-left transition-colors hover:border-amber-500/60 focus-visible:border-amber-500">
                    <Package className="size-8 shrink-0 text-amber-400" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xl font-medium text-zinc-100">{p.name}</span>
                      {facts.length > 0 && <span className="mt-0.5 block text-base text-zinc-400">{facts.join(' · ')}</span>}
                      {(row.packageTag || row.tag) && <span className="mt-0.5 block truncate text-sm text-zinc-500">Tag {row.packageTag || row.tag}</span>}
                    </span>
                    <ChevronRight className="size-7 shrink-0 text-zinc-500" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <RunList title="Today’s prints" empty="Nothing printed at the kiosk today yet." query={`since=${encodeURIComponent(startOfToday())}`} refreshKey={refreshKey} onOpenRun={onOpenRun} />
    </div>
  );
}
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }

/** A list of past prints (today's, or a product's), each with Continue or Print again. */
function RunList({ title, empty, query, refreshKey = 0, onOpenRun }: { title: string; empty: string; query: string; refreshKey?: number; onOpenRun: (run: KioskRunListItem) => void }) {
  const [runs, setRuns] = useState<KioskRunListItem[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/kiosk/runs?${query}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Couldn’t load past prints.');
      setRuns(Array.isArray(data.runs) ? data.runs : []); setError('');
    } catch (e) { setError(friendlyError(e, 'Couldn’t load past prints.')); }
  }, [query]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load(); }, 20_000);
    return () => clearInterval(timer);
  }, [load, refreshKey]);
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="flex items-center gap-2 text-xl font-semibold"><History className="size-6 text-zinc-400" aria-hidden="true" />{title}</h2>
      {error && <p role="alert" className="text-base text-red-300">{error}</p>}
      {runs === null && !error && <p className="text-base text-zinc-400">Loading…</p>}
      {runs && !runs.length && <p className="text-base text-zinc-400">{empty}</p>}
      {runs && runs.length > 0 && (
        <ul className="card divide-y divide-zinc-800">
          {runs.map((run) => {
            const words = runWords(run);
            const resume = !!run.kiosk && run.kiosk.stage !== 'stopped' && run.office.sent < run.totalLabels && run.office.failedLabels === 0;
            return (
              <li key={run.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-medium text-zinc-100">{run.kiosk?.productName || run.name}</p>
                  <p className="text-base text-zinc-400">{[run.designName, labels(run.totalLabels), when(run.createdAt)].filter(Boolean).join(' · ')}</p>
                  <p className={`text-base ${toneText[words.tone]}`}>{words.text}</p>
                </div>
                {run.thermal
                  ? <button type="button" className="btn btn-secondary kiosk-btn" onClick={() => onOpenRun(run)}>
                      {resume ? <><ChevronRight className="size-5" aria-hidden="true" />Continue</> : <><RotateCcw className="size-5" aria-hidden="true" />Print again</>}
                    </button>
                  : <span className="text-sm text-zinc-500">History only</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// --- 2. Label ------------------------------------------------------------------

function useKioskDesignList() {
  const [answer, setAnswer] = useState<KioskDesignsAnswer | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    fetch('/api/kiosk/designs?catalog=1', { cache: 'no-store' })
      .then(async (r) => { const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Couldn’t load the labels.'); return data as KioskDesignsAnswer; })
      .then((data) => { if (active) setAnswer(data); })
      .catch((e) => { if (active) setError(friendlyError(e, 'Couldn’t load the labels. Try again.')); });
    return () => { active = false; };
  }, []);
  return { answer, error, setAnswer };
}

/** The first `across` labels' values, for the picture. */
function laneValues(check: KioskDesignCheck, rows: Record<string, string>[], across: number) {
  return Array.from({ length: Math.max(1, across) }, (_, i) => kioskLabelValues(check.mappings, {}, check.perUnit ? rows[i] : rows[0])).slice(0, check.perUnit ? Math.max(1, Math.min(across, rows.length)) : across);
}

function ProductBar({ product, onBack, backLabel }: { product: Product; onBack: () => void; backLabel: string }) {
  const row = product.rows[0];
  return (
    <div className="card flex flex-wrap items-center gap-4 p-4">
      <Package className="size-8 shrink-0 text-amber-400" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-zinc-400">Product</p>
        <p className="break-words text-xl font-medium">{product.name}</p>
        <p className="text-base text-zinc-400">{[row.brandName, row.batchNumber || row.batch ? `Batch ${row.batchNumber || row.batch}` : '', product.category ?? ''].filter(Boolean).join(' · ')}</p>
      </div>
      <button type="button" className="btn btn-secondary kiosk-btn max-sm:w-full" onClick={onBack}><ArrowLeft className="size-5" aria-hidden="true" />{backLabel}</button>
    </div>
  );
}

function sizeOf({ format: f }: KioskDesign) {
  if (f.shape === 'circle') return f.width + '″ round';
  const sides = [f.width, f.height].sort((a,b) => b-a);
  return sides[0] === 3 && sides[1] === 2 ? '2 × 3' : sides.join(' × ');
}

function DesignStep({ product, onBack, onStarted, onOpenRun }: {
  product: Product; onBack: () => void; onStarted: (job: KioskPrintJob) => void; onOpenRun: (run: KioskRunListItem) => void;
}) {
  const { answer, error, setAnswer } = useKioskDesignList();
  const [history, setHistory] = useState<PrintHistory | null>(null);
  const [problem, setProblem] = useState('');
  const [size, setSize] = useState('');
  const [design, setDesign] = useState<KioskDesign | null>(null);
  const [saving, setSaving] = useState(false);
  const first = product.rows[0];
  const brand = first.brandName || '';
  const category = product.category ?? 'Other';
  const [pack, setPack] = useState<Packaging>({ category, inhaled: !['Other', 'Edible'].includes(category), onPack: [], tac: false });
  const [edits, setEdits] = useState<Record<string,string>>({ brandName: brand, productName: first.productName || product.name });
  const [step, setStep] = useState(0);
  const go = (n: number) => { setStep(n); window.scrollTo(0, 0); };
  useEffect(() => {
    let active = true;
    fetch('/api/kiosk/history', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: product.rows.map(r => r.retailId || ''), product: product.name, brand }) })
      .then(async r => { if (!r.ok) throw new Error(); return await r.json() as PrintHistory; })
      .then(data => {
        if (!active) return;
        setHistory(data);
        if (data.last && (!product.category || data.last.packaging.category === product.category)) setPack(data.last.packaging);
      })
      .catch(() => { if (active) setProblem('Couldn’t check Retail IDs. Choose the product again to retry.'); });
    return () => { active = false; };
  }, [product, brand]);

  const units = useMemo(() => {
    if (!history) return [];
    const pending = new Set(history.pending);
    return orderUnits(product.rows.filter(row => !pending.has(row.retailId)), history.used);
  }, [history, product]);
  const used = new Set(history?.used);
  const fresh = units.filter(row => !used.has(row.retailId)).length;
  const lastId = history?.last?.templateId;
  const catalog = useMemo(() => (answer?.designs ?? []).filter(d => matchesBrand(answer?.brands?.[d.template.id], brand)).map(d => {
    const info = inspectLabel(d.template);
    const missing = gaps(info, pack);
    const id = d.template.id;
    const match = !answer?.categories[id]?.length || answer.categories[id].includes(pack.category);
    const score = missing.length * 100 + (id === lastId ? -50 : 0) + (match ? 0 : 10) +
      (answer?.ids.includes(id) ? 0 : 5) + (info.tac === pack.tac ? 0 : 2) + (d.template.thermalRenderMode === 'bitmap-v1' ? 0 : 1);
    return { d, id, info, missing, score };
  }).filter(c => c.info.retail || c.d.template.elements.some(e => e.type === 'qr') || answer?.ids.includes(c.id))
    .sort((a,b) => a.score - b.score), [answer, pack, lastId, brand]);
  const last = catalog.find(c => c.id === lastId);
  const sizes = [...new Set(['2 × 3','2 × 1','1.5 × 0.5', ...catalog.map(c => sizeOf(c.d))])];
  const visible = catalog.filter(c => size === 'All' || sizeOf(c.d) === size);
  const change = (field: string, value: string) => setEdits(prev => ({ ...prev, [field]: value }));
  const enable = async (templateId: string) => {
    setSaving(true); setProblem('');
    try {
      const res = await fetch('/api/kiosk/designs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateId, kiosk: true }) });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setAnswer(prev => prev && { ...prev, ids: data.ids });
    } catch { setProblem('Couldn’t enable that design. Try again in Designs.'); }
    finally { setSaving(false); }
  };
  const choose = (d: KioskDesign) => { setDesign(d); go(2); };
  const historyList = <RunList title="Previous runs for this product" empty="No previous runs found." query={`product=${encodeURIComponent(product.key)}&name=${encodeURIComponent(product.name)}`} onOpenRun={onOpenRun} />;
  return (
    <div className="space-y-5">
      <ProductBar product={product} onBack={step ? () => go(step-1) : onBack} backLabel={['Change product','Edit packaging','Change design'][step]} />
      <ol className="flex gap-3 text-sm font-medium sm:text-base" aria-label="Steps">
        {['Packaging', 'Size & design', 'Print'].map((title,i) => (
          <li key={title} className={`flex-1 border-t-2 pt-2 ${step === i ? 'border-amber-400 text-amber-300' : 'border-zinc-700 text-zinc-400'}`} aria-current={i === step ? 'step' : undefined}>{i+1}. {title}</li>
        ))}
      </ol>
      {(error || problem) && <p role="alert" className="text-red-300">{error || problem}</p>}
      {(!history || !answer) && !error && !problem && <p role="status">Checking designs and print history…</p>}
      {history && answer && <>
        <p className="text-base text-zinc-300">{units.length} available Retail IDs · {history.used.length} previously sent · <strong className="text-emerald-300">{fresh} unused</strong>{history.pending.length > 0 && ` · ${history.pending.length} pending, set aside`}</p>
        {!units.length && <p role="alert" className="text-amber-200">No Retail IDs available. Check the package in Manifest or wait for pending jobs.</p>}
        {step === 0 && <>
          <div className="grid items-start gap-5 lg:grid-cols-[1.5fr_1fr]">
            <section className="space-y-4">
              <h1 className="text-2xl font-semibold">What’s already on the package?</h1>
              <p className="text-zinc-400">Check the actual package. Leave anything the label must supply unchecked. Check conditional items if they don’t apply.</p>
              {history.last && <p className="rounded-lg bg-amber-400/10 px-4 py-3 text-amber-100">{pack.category === history.last.packaging.category ? 'Last packaging loaded. Verify it for this batch.' : 'Previous category differs. Check this package.'} {last && 'Last design · ' + last.d.template.name}</p>}
              <div className="grid gap-2 sm:grid-cols-2">
                {checklist(pack.category, pack.inhaled).map(key => {
                  const checked = pack.onPack.includes(key);
                  return <label key={key} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${checked ? 'border-emerald-700 bg-emerald-500/10 text-emerald-100' : 'border-zinc-800 bg-zinc-900'}`}>
                    <input type="checkbox" className="size-5 shrink-0 accent-emerald-400" checked={checked} onChange={() => setPack({ ...pack, onPack: checked ? pack.onPack.filter(k => k !== key) : [...pack.onPack,key] })} />{packageFields[key]}
                  </label>;
                })}
              </div>
              <p className="text-sm text-zinc-400">Verify the color universal symbol on the package. Keep potency, brand and net quantity visible on the front panel.</p>
            </section>
            <section className="card space-y-4 p-5">
              <h2 className="text-xl font-semibold">On the printed label</h2>
              <label className="block">Product type
                <select className="field mt-1" value={pack.category} onChange={e => {
                  const next = e.target.value as KioskCategory;
                  setPack({ ...pack, category: next, inhaled: next !== 'Edible' && next !== 'Other', onPack: [] });
                }}>{KIOSK_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
              </label>
              <label className="flex items-center gap-3"><input type="checkbox" className="size-5 accent-amber-400" checked={pack.inhaled} onChange={e => setPack({ ...pack, inhaled:e.target.checked })} />Inhalable product</label>
              {['brandName','productName'].map(k => <label key={k} className="block">{editable[k]}<input className="field mt-1" value={edits[k]} onChange={e => change(k,e.target.value)} /></label>)}
              <p className="text-sm text-zinc-300">THC and CBD {pack.inhaled ? 'as percentages' : 'in mg per serving and package'} · Expiration · Retail ID QR</p>
              <label className="flex items-center gap-3"><input type="checkbox" className="size-5 shrink-0 accent-amber-400" checked={pack.tac} onChange={e => setPack({ ...pack, tac:e.target.checked })} />Include total active cannabinoids (TAC)</label>
              <button type="button" className="btn btn-primary kiosk-btn w-full" disabled={!units.length || !edits.brandName.trim() || !edits.productName.trim()} onClick={() => { setSize(size || (last ? sizeOf(last.d) : '')); go(1); }}>Choose size and design <ChevronRight className="size-5" /></button>
              {last && !last.missing.length && answer.ids.includes(last.id) && <button type="button" className="btn btn-secondary kiosk-btn w-full" disabled={!units.length || !edits.brandName.trim() || !edits.productName.trim()} onClick={() => { setSize(sizeOf(last.d)); choose(last.d); }}>Use last design</button>}
            </section>
          </div>
          {historyList}
        </>}
        {step === 1 && <>
          <h1 className="text-2xl font-semibold">Choose your roll size</h1>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Label sizes in inches">
            {[...sizes,'All'].map(s => <button type="button" key={s} aria-pressed={s === size} className={`btn kiosk-btn ${s === size ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSize(s)}>{s}{s.includes('×') && '″'}</button>)}
          </div>
          {size && !visible.some(c => !c.missing.length) && <p role="status" className="text-amber-200">No complete match at this size. Check another size or review what’s already on the package.</p>}
          <ul className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map(({ d, id, info, missing }) => {
              const enabled = answer.ids.includes(id);
              const rows = prepareRows(d.template, units.slice(0,d.format.labelsAcross || 1), edits);
              const check = kioskDesignCheck(d.template, rows, d.format);
              const missingValues = info.columns.filter(k => !rows[0]?.[k]);
              return <li key={id} className="card flex min-w-0 flex-col gap-3 p-4">
                <p className="text-sm text-zinc-400">{sizeOf(d)} · {d.format.shape === 'circle' ? 'Round' : info.vertical ? 'Vertical' : 'Horizontal'} · {d.template.thermalRenderMode === 'bitmap-v1' ? 'Bitmap' : 'Native'}</p>
                <KioskPreview template={d.template} format={d.format} lanes={laneValues(check,rows,d.format.labelsAcross || 1)} alt={d.template.name} />
                <h2 className="text-lg font-semibold">{d.template.name}</h2>
                <p className="text-sm text-zinc-300">{[info.tac ? 'THC + CBD + TAC' : 'THC + CBD', ...info.covers.map(k => k === 'processor' ? 'Processor' : packageFields[k])].join(' · ')}</p>
                {id === lastId && <span className="text-amber-300">Last used</span>}
                {info.image && <p className="text-amber-200">Check the fixed artwork for this brand.</p>}
                {missing.length ? <p className="text-sm text-amber-200">Missing · {missing.join(', ')}</p> : <p className="text-sm text-emerald-300">Matches your checklist</p>}
                {missingValues.length > 0 && <p className="text-sm text-zinc-400">Preview uses placeholders · Enter next · {missingValues.map(k => editable[k] || k).join(', ')}</p>}
                {!enabled && answer.canEdit && info.retail ?
                  <button type="button" disabled={saving} className="btn btn-secondary kiosk-btn mt-auto" onClick={() => void enable(id)}>Enable for staff</button> :
                  <button type="button" disabled={!!missing.length || !enabled} className="btn btn-primary kiosk-btn mt-auto" onClick={() => choose(d)}>{!enabled ? 'Unavailable' : missing.length ? 'Doesn’t cover checklist' : 'Use this design'}</button>}
              </li>;
            })}
          </ul>
        </>}
        {step === 2 && design && <QuantityStep product={product} design={design} units={units} fresh={fresh} packaging={pack} edits={edits} change={change} onStarted={onStarted} />}
      </>}
    </div>
  );
}

// --- 3. How many ------------------------------------------------------------------

function QuantityStep({ product, design, units, fresh, packaging, edits, change, onStarted }: {
  product: Product; design: KioskDesign; units: Product['rows']; fresh: number; packaging: Packaging;
  edits: Record<string,string>; change: (field: string, value: string) => void; onStarted: (job: KioskPrintJob) => void;
}) {
  const [testFirst, setTestFirst] = useState(false);
  const [ready, setReady] = useState(false);
  const info = inspectLabel(design.template);
  const prepared = useMemo(() => prepareRows(design.template, units, edits), [design, units, edits]);
  const inputs = [...new Set(info.columns.filter(k => !['retailId','brandName','productName'].includes(k) && units.some(row => !row[k]?.trim())))];
  const incomplete = !edits.productName.trim() || inputs.some(k => !edits[k]?.trim());
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const check = useMemo(() => kioskDesignCheck(design.template, prepared, design.format), [design, prepared]);
  const across = Math.max(1, design.format.labelsAcross || 1);
  const parsed = parseQuantity(text);
  const overUnits = check.perUnit && parsed.value !== null && parsed.value > check.units;
  const problem = parsed.error || (overUnits ? `This label has a code that’s different on every unit. This product has ${check.units.toLocaleString('en-US')} unit${check.units === 1 ? '' : 's'}, so print up to ${check.units.toLocaleString('en-US')}.` : '');
  const quantity = problem ? null : parsed.value;
  const test = quantity ? kioskTestCount(quantity, across) : Math.min(KIOSK_TEST_LABELS, check.perUnit ? check.units : KIOSK_TEST_LABELS);
  const picks = [12, 24, 48, 100].filter((n) => !check.perUnit || n <= check.units);
  const start = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setTouched(true);
    if (!quantity || !ready || starting || incomplete || !check.usable) return;
    setStarting(true); setError('');
    try {
      const response = await fetch('/api/kiosk/runs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: design.template.id, quantity, rows: product.rows.map(row => Object.fromEntries(['brandName','retailId', ...info.columns].map(k => [k, row[k] || '']))), packageKey: product.key, productName: product.name, category: packaging.category, packaging, edits, test: testFirst, selected: units.slice(0,quantity).map(r => r.retailId) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Couldn’t start the print. Try again.');
      onStarted({ runId: data.run.id, mode: 'first', count: data.run.totalLabels, stage: data.stage, testCount: data.testCount, title: product.name, designName: design.template.name });
    } catch (e) {
      setError(friendlyError(e, 'Couldn’t start the print. Try again.'));
      setStarting(false);
    }
  };
  return (
    <div className="space-y-6">

      <form onSubmit={start} className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="card space-y-3 p-4">
          <KioskPreview template={design.template} format={design.format} lanes={laneValues(check, prepared, across)} onReady={setReady} alt={`Picture of the ${design.template.name} label for ${product.name}`} />
          <p className="text-xl font-medium">{design.template.name}</p>
          <p className="text-base text-zinc-400">{sizeOf(design)} · {info.vertical ? 'Vertical' : 'Horizontal'}</p>
          {info.fixed && <p className="whitespace-pre-line text-sm text-zinc-300">Verify fixed text · {info.fixed}</p>}
          {info.image && <p className="text-amber-200">Verify the artwork is right for this brand.</p>}
          <label className="block">Printed product name<input className="field mt-1" value={edits.productName} onChange={e => change('productName',e.target.value)} required /></label>
          {inputs.length > 0 && <p className="text-amber-200">Fill in missing details for this run. Use verified values.</p>}
          <div className="grid gap-3 sm:grid-cols-2">{inputs.map(k => <label key={k}>{editable[k] || k}
            <input className="field mt-1" value={edits[k] ?? ''} onChange={e => change(k,e.target.value)} required />
          </label>)}</div>
          {!incomplete && !ready && <p role="status" className="text-sm text-amber-200">A preview is required. If it doesn’t fit, shorten the product name or choose a larger label.</p>}
          {!incomplete && !check.usable && <p role="alert" className="text-red-300">{kioskDesignProblem(check)}</p>}
        </div>
        <div className="space-y-4">
          <label htmlFor="kiosk-qty" className="block text-3xl font-semibold">How many labels?</label>
          <input id="kiosk-qty" className="field h-16 text-3xl tabular-nums" inputMode="numeric" pattern="[0-9,]*" autoComplete="off" enterKeyHint="go"
            value={text} onChange={(e) => setText(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={touched && !!problem} aria-describedby="kiosk-qty-help" />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick picks">
            {picks.map((n) => (
              <button key={n} type="button" className={`btn ${parsed.value === n ? 'btn-primary' : 'btn-secondary'} kiosk-btn min-w-20`} aria-pressed={parsed.value === n} onClick={() => { setText(String(n)); setTouched(true); }}>
                {parsed.value === n && <Check className="size-5" aria-hidden="true" />}{n}
              </button>
            ))}
            {fresh > 0 && fresh < units.length && <button type="button" className="btn btn-secondary kiosk-btn" onClick={() => setText(String(fresh))}>All {fresh} unused</button>}
            {check.perUnit && check.units > 0 && (
              <button type="button" className={`btn ${parsed.value === check.units ? 'btn-primary' : 'btn-secondary'} kiosk-btn`} aria-pressed={parsed.value === check.units} onClick={() => { setText(String(check.units)); setTouched(true); }}>All {check.units.toLocaleString('en-US')} units</button>
            )}
          </div>
          {quantity && quantity > fresh && <p role="status" className="text-amber-200">Reprinting {quantity-fresh} previously sent Retail IDs. Use these only as replacements.</p>}
          <label className="flex cursor-pointer items-center gap-3"><input className="size-5 accent-amber-400" type="checkbox" checked={testFirst} onChange={e => setTestFirst(e.target.checked)} />Test the first {labels(test)} before continuing</label>
          <p id="kiosk-qty-help" className={`text-lg ${touched && problem ? 'text-red-300' : 'text-zinc-400'}`} role={touched && problem ? 'alert' : undefined}>
            {touched && problem ? problem : !testFirst ? 'Unused Retail IDs first. Test labels count toward the total.' : quantity && quantity <= test
              ? `The printer makes ${quantity === 1 ? 'it' : `all ${quantity}`}, then you check ${quantity === 1 ? 'it' : 'them'}.`
              : `First the printer makes ${test} for you to check. If they look right, it prints the rest.`}
          </p>
          {error && <p role="alert" className="text-lg text-red-300">{error}</p>}
          <button type="submit" className="btn btn-primary kiosk-btn w-full" disabled={starting || !ready || incomplete || !check.usable || (touched && !quantity)}>
            <PrinterIcon className="size-6" aria-hidden="true" />
            {starting ? 'Starting…' : testFirst && quantity && quantity > test ? `Print a test of ${test}` : quantity ? `Print ${labels(quantity)}` : 'Print'}
          </button>
        </div>
      </form>
    </div>
  );
}

// --- Print again ---------------------------------------------------------------

function ReprintDialog({ run, onClose, onStart }: { run: KioskRunListItem | null; onClose: () => void; onStart: (job: KioskPrintJob) => void }) {
  const [text, setText] = useState('');
  const [testFirst, setTestFirst] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  if (run && shown !== run.id) { setShown(run.id); setTestFirst(false); setText(String(run.totalLabels)); }
  const parsed = parseQuantity(text);
  const tooMany = !!run && parsed.value !== null && parsed.value > run.totalLabels;
  const problem = parsed.error || (tooMany && run ? `That print had ${labels(run.totalLabels)}. Print up to ${run.totalLabels.toLocaleString('en-US')}.` : '');
  return (
    <Dialog open={!!run} onClose={onClose} title={run ? `Print “${run.kiosk?.productName || run.name}” again?` : ''} description={run ? `${run.designName} · first printed ${when(run.createdAt)}` : undefined} className="max-w-lg">
      {run && (
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          if (problem || !parsed.value) return;
          onStart({ runId: run.id, mode: 'reprint', count: parsed.value, testCount: testFirst ? undefined : 0, title: run.kiosk?.productName || run.name, designName: run.designName });
        }}>
          <label htmlFor="kiosk-again" className="block text-lg font-medium">How many labels?</label>
          <input id="kiosk-again" className="field h-14 text-2xl tabular-nums" inputMode="numeric" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!problem} aria-describedby="kiosk-again-help" />
          <p id="kiosk-again-help" className={`text-base ${problem ? 'text-red-300' : 'text-zinc-400'}`}>{problem || 'Reuses the same Retail IDs from the start of this run. Use only as replacements.'}</p>
          <label className="flex items-center gap-3"><input type="checkbox" className="size-5 accent-amber-400" checked={testFirst} onChange={e => setTestFirst(e.target.checked)} />Test the first three labels (or fewer)</label>
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" className="btn btn-secondary kiosk-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary kiosk-btn" disabled={!!problem}><PrinterIcon className="size-5" aria-hidden="true" />Print again</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
