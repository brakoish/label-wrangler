'use client';

import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { KIOSK_CATEGORIES, type KioskCategory } from '@/lib/kiosk/plan';
import { matchesBrand } from '@/lib/kiosk/packaging';
import { favoriteFor, type DesignFavorite } from '@/lib/kiosk/recommendations';
import type { LabelFormat, LabelTemplate } from '@/lib/types';
import type { KioskControls } from './kiosk/KioskDesignControls';

export function useDesignFavorites() {
  const [favorites, setFavorites] = useState<DesignFavorite[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/design-favorites', {cache:'no-store', signal:controller.signal})
      .then(async r => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        setFavorites(data.favorites);
        setCanEdit(data.canEdit);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Couldn’t load design favorites.'); });
    return () => controller.abort();
  }, []);
  async function save(brand: string, category: KioskCategory, templateId: string) {
    setBusy(true); setError(''); setSaved('');
    try {
      const response = await fetch('/api/design-favorites', {method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({brand, category, templateId:templateId || null})});
      if (!response.ok) throw new Error();
      setFavorites(prev => {
        const rest = prev.filter(f => f.category !== category || f.brand.toLowerCase() !== brand.trim().toLowerCase());
        return templateId ? [...rest, {brand:brand.trim(),category,templateId}] : rest;
      });
      setSaved((templateId ? 'Saved' : 'Cleared') + ' favorite for ' + brand + ' · ' + category);
    } catch { setError('Couldn’t save that favorite. Try again.'); }
    finally { setBusy(false); }
  }
  return {favorites, canEdit, busy, error, saved, save};
}

export function FavoriteButton({state, brand, category, templateId}: {
  state: ReturnType<typeof useDesignFavorites>; brand: string; category: KioskCategory; templateId: string;
}) {
  const current = favoriteFor(state.favorites,brand,category);
  const active = current === templateId;
  if (!state.canEdit || !brand.trim()) return null;
  return <div>
    <button type="button" className="btn btn-ghost btn-sm text-amber-300" disabled={state.busy} aria-pressed={active}
      onClick={() => void state.save(brand,category,active ? '' : templateId)}>
      <Star aria-hidden="true" className="size-4 shrink-0" fill={active ? 'currentColor' : 'none'} />
      {active ? 'Clear favorite' : current ? 'Replace favorite' : 'Set as favorite'} for {brand} · {category}
    </button>
    {state.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
  </div>;
}

export function FavoritesDialog({templates,formats,kiosk,preview,close}: {
  templates: LabelTemplate[]; formats: LabelFormat[]; kiosk: KioskControls; close: () => void;
  preview: (template: LabelTemplate) => React.ReactNode;
}) {
  const state = useDesignFavorites();
  const [brand, setBrand] = useState('');
  const [brands, setBrands] = useState<string[] | null>(null);
  useEffect(() => {
    fetch('/api/kiosk/brands',{cache:'no-store'}).then(async r => r.ok ? (await r.json()).brands : [])
      .then(setBrands).catch(() => setBrands([]));
  }, []);
  const names = [...new Set([...(brands ?? []), ...state.favorites.map(f => f.brand)])].sort((a,b) => a.localeCompare(b));
  const options = templates.filter(t => !t.archivedAt).map(t => {
    const f = formats.find(item => item.id === t.formatId);
    const enabled = kiosk.ids.includes(t.id) && matchesBrand(kiosk.brands?.[t.id],brand);
    const size = f ? f.shape === 'circle' ? f.width + '″ round' : f.width + ' × ' + f.height + '″' : '';
    return {value:t.id, label:t.name, enabled, sublabel:[size,enabled ? 'Kiosk enabled' : 'New Run only'].filter(Boolean).join(' · ')};
  }).sort((a,b) => Number(b.enabled)-Number(a.enabled) || a.label.localeCompare(b.label));
  return <Dialog open title="Design favorites" onClose={close} dismissible={!state.busy} className="max-w-2xl"
    description="Choose one design per product type. Changes save immediately for everyone. Automatic uses print history.">
    <div className="space-y-4">
      <CustomSelect aria-label="Manifest brand" value={brand} onChange={setBrand} searchable disabled={state.busy || !names.length}
        placeholder={brands ? 'Choose a Manifest brand' : 'Loading brands…'} searchPlaceholder="Find a brand"
        options={names.map(name => {
          const count = state.favorites.filter(f => f.brand.toLowerCase() === name.toLowerCase()).length;
          return {value:name,label:name,sublabel:count ? count + (count === 1 ? ' favorite' : ' favorites') : ''};
        })} />
      {brands && !brands.length && <p role="alert">Couldn’t load Manifest brands. Reopen to retry.</p>}
      {brand && <div className="divide-y divide-zinc-800">
        {KIOSK_CATEGORIES.map(category => {
          const value = favoriteFor(state.favorites,brand,category) || '';
          const unavailable = value && !options.some(o => o.value === value);
          const chosen = templates.find(t => t.id === value && !t.archivedAt);
          return <div key={category} className="grid items-center gap-2 py-2 sm:grid-cols-[7rem_minmax(0,1fr)_7rem]">
            <span className="text-sm font-medium">{category}</span>
            <CustomSelect aria-label={brand + ' ' + category + ' favorite'} searchable value={value}
              disabled={!state.canEdit || state.busy} onChange={id => void state.save(brand,category,id)}
              searchPlaceholder="Search designs or sizes" options={[{value:'',label:'Automatic'},
                ...(unavailable ? [{value,label:'Archived · choose another design'}] : []), ...options]} />
            {chosen && <div key={chosen.id} className="h-14 overflow-hidden rounded bg-zinc-950 p-1">{preview(chosen)}</div>}
          </div>;
        })}
        <p className="pt-3 text-sm text-zinc-400">Kiosk checks the roll, package and fit before recommending a favorite. Your access settings stay the same.</p>
      </div>}
      <div className="flex items-center justify-between gap-3">
        {state.error ? <p role="alert" className="text-red-300">{state.error}</p> :
          <p role="status" className="text-sm text-emerald-300">{state.busy ? 'Saving…' : state.saved}</p>}
        <button type="button" className="btn btn-secondary" disabled={state.busy} onClick={close}>Done</button>
      </div>
    </div>
  </Dialog>;
}
