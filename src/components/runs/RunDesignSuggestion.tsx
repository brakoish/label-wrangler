'use client';

import { useEffect, useState } from 'react';
import { FavoriteButton, useDesignFavorites } from '@/components/DesignFavorites';
import { inspectLabel, kioskRoll, layoutStyle, matchesBrand } from '@/lib/kiosk/packaging';
import type { KioskCategory } from '@/lib/kiosk/plan';
import { favoriteFor, matchesPackage, runSuggestion, similarLayout, type DesignHistory } from '@/lib/kiosk/recommendations';
import type { KioskDesignsAnswer } from '@/lib/kiosk/types';
import type { LabelFormat, LabelTemplate } from '@/lib/types';

export function RunDesignSuggestion({brand, product, category, templates, formats, catalog, selected, choose}: {
  brand: string; product: string; category: KioskCategory; templates: LabelTemplate[]; formats: LabelFormat[];
  catalog: KioskDesignsAnswer; selected: string; choose: (id: string) => void;
}) {
  const preferences = useDesignFavorites();
  const [prior, setPrior] = useState<DesignHistory | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({brand,product,category});
    fetch('/api/kiosk/history?' + query, {cache:'no-store',signal:controller.signal})
      .then(async r => {
        if (!r.ok) throw new Error();
        setPrior(await r.json());
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [brand,product,category]);
  const favorite = favoriteFor(preferences.favorites,brand,category);
  const choices = templates.filter(t => {
    if (t.id !== favorite && t.id !== prior?.templateId) return false;
    const f = formats.find(f => f.id === t.formatId);
    return f && matchesPackage(t.name,product) && (f.shape !== 'circle' || kioskRoll(f,brand,product));
  });
  const direct = runSuggestion(choices,favorite,prior && matchesBrand(catalog.brands?.[prior.templateId],brand) ? prior.templateId : undefined);
  const style = prior?.style;
  const similar = !direct && style ? catalog.designs?.filter(({template:t,format:f}) => {
    if (!matchesBrand(catalog.brands?.[t.id],brand) || !matchesPackage(t.name,product) || !kioskRoll(f,brand,product)) return false;
    if (catalog.categories[t.id]?.length && !catalog.categories[t.id].includes(category)) return false;
    const info = inspectLabel(t);
    return info.retail && !info.image && similarLayout(style,layoutStyle(f,info));
  }).sort((a,b) => Number(inspectLabel(b.template).vertical === style.vertical) - Number(inspectLabel(a.template).vertical === style.vertical))[0] : undefined;
  const suggested = direct ?? similar?.template;
  const format = formats.find(f => f.id === suggested?.formatId);
  const current = templates.find(t => t.id === selected && !t.archivedAt);
  return <div className="mt-2 space-y-2">
    {suggested && format ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-400/10 p-3 text-sm">
      <div className="min-w-0">
        <p className="text-amber-200">{suggested.id === favorite ? '★ Favorite for ' + brand + ' · ' + category :
          similar ? 'Similar to ' + prior?.design + ' used for ' + prior?.product :
          prior?.product === product ? 'Previously used for this product' : 'Previously used for ' + prior?.product}</p>
        <p className="break-words font-medium">{suggested.name} · {format.shape === 'circle' ? format.width + '″ round' : format.width + ' × ' + format.height + '″'}</p>
      </div>
      {selected === suggested.id ? <span className="text-emerald-300">Selected</span> :
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => choose(suggested.id)}>Use this design</button>}
    </div> : prior && <p className="text-sm text-zinc-400">Previously used for {prior.product} · {prior.design}. Choose another design for this package.</p>}
    {(failed || preferences.error && !preferences.canEdit) && <p className="text-sm text-zinc-400">Some suggestions couldn’t load. You can still choose a design.</p>}
    {!suggested && !prior && !failed && !selected && <p role="status" className="text-sm text-zinc-400">
      {prior === undefined ? 'Checking past designs…' : 'No matching design history for this package. Choose a design above.'}
    </p>}
    {current && <FavoriteButton state={preferences} brand={brand} category={category} templateId={current.id} />}
  </div>;
}
