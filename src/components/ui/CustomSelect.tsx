'use client';

import { useState, useRef, useEffect, useLayoutEffect, useId } from 'react';
import { onDialogOpen } from './dialogStack';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, Search, X } from 'lucide-react';
import { usePresence } from './usePresence';
import { filterOptions } from './selectSearch';

interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  icon?: React.ReactNode;
}

interface CustomSelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  compact?: boolean; // For property panel (smaller)
  /** id for the trigger, so a <label htmlFor> can name it. */
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  disabled?: boolean;
  /** Show a search box at the top of the open list (full size only). */
  searchable?: boolean;
  /** What a search looks through, if more than the options listed before typing. */
  searchOptions?: SelectOption[];
  searchPlaceholder?: string;
  /** Shown when nothing matches what was typed. */
  noMatchText?: string;
}

/** Touch screens keep the keyboard down until the search box is tapped. */
function finePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
}

export function CustomSelect({ value, options, onChange, placeholder = 'Choose…', className = '', compact = false, id, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy, disabled = false, searchable = false, searchOptions, searchPlaceholder = 'Search…', noMatchText = 'Nothing matches' }: CustomSelectProps) {
  const [open, setOpenState] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState('');
  const search = !compact && searchable;
  // What the open list shows: every option, or what matches the search.
  const shown = search && query.trim() ? filterOptions(searchOptions ?? options, query) : options;
  const listId = useId();
  const optionId = (index: number) => `${listId}-opt-${index}`;
  const setOpen = (next: boolean, seed = '') => {
    setOpenState(next);
    if (!next) return;
    setQuery(seed);
    setActive(seed ? 0 : Math.max(0, options.findIndex((o) => o.value === value)));
  };
  const changeQuery = (next: string) => {
    setQuery(next);
    setActive(next.trim() ? 0 : Math.max(0, options.findIndex((o) => o.value === value)));
  };
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Portal-positioned menu coords so the dropdown escapes parent stacking
  // contexts and overflow-hidden panels.
  const [menuRect, setMenuRect] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);

  const selected = options.find((o) => o.value === value);
  // Stays mounted for a short exit; reopening mid-exit turns it around.
  const { present, state: menuState } = usePresence(open, 130);

  // Recalculate menu position when opening + on scroll/resize.
  useLayoutEffect(() => {
    if (!present || !triggerRef.current) {
      setMenuRect(null);
      return;
    }
    const update = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setMenuRect({
        top: r.bottom + 4,
        left: r.left,
        width: r.width,
        maxHeight: search ? Math.max(200, Math.min(380, window.innerHeight - r.bottom - 12)) : Math.max(120, Math.min(320, window.innerHeight - r.bottom - 12)),
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [present, search]);

  // With a mouse or keyboard, typing goes straight into the search box.
  const menuReady = !!menuRect;
  const typedFirst = useRef(false);
  useEffect(() => {
    if (!search || !open || !menuReady) return;
    if (typedFirst.current || finePointer()) searchRef.current?.focus({ preventScroll: true });
    typedFirst.current = false;
  }, [search, open, menuReady]);

  // Close on click outside (allow clicks inside the portaled menu too).
  useEffect(() => {
    if (!open) return;
    const handler = (e: Event) => {
      const t = e.target as Node;
      if (ref.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setOpenState(false);
    };
    // Pointer down (mouse, touch or pen) outside closes it before any click
    // runs, and a dialog opening by any route closes it too.
    document.addEventListener('pointerdown', handler, true);
    const stop = onDialogOpen(() => setOpenState(false));
    return () => { document.removeEventListener('pointerdown', handler, true); stop(); };
  }, [open]);

  // Keep the active option scrolled into view while moving with the keyboard.
  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  const choose = (index: number) => {
    const option = shown[index];
    if (!option) return;
    onChange(option.value);
    setOpenState(false);
    triggerRef.current?.focus();
  };

  // Keyboard model of a select-only combobox: focus stays on the trigger and
  // aria-activedescendant points at the highlighted option.
  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const last = shown.length - 1;
    // A letter or number starts a search (Space still opens the list).
    if (search && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      typedFirst.current = true;
      if (open) { changeQuery(query + e.key); searchRef.current?.focus({ preventScroll: true }); } else setOpen(true, e.key);
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!open) setOpen(true); else setActive((i) => Math.min(last, i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (!open) setOpen(true); else setActive((i) => Math.max(0, i - 1));
        break;
      case 'Home':
        if (open) { e.preventDefault(); setActive(0); }
        break;
      case 'End':
        if (open) { e.preventDefault(); setActive(last); }
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (open && active >= 0) choose(active); else setOpen(true);
        break;
      case 'Escape':
        if (open) { e.preventDefault(); e.stopPropagation(); setOpenState(false); }
        break;
      case 'Tab':
        if (open) setOpenState(false);
        break;
    }
  };

  const triggerA11y = {
    id,
    role: 'combobox' as const,
    'aria-haspopup': 'listbox' as const,
    'aria-expanded': open,
    'aria-controls': listId,
    'aria-activedescendant': open && active >= 0 ? optionId(active) : undefined,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    disabled,
    onKeyDown: onTriggerKeyDown,
  };

  // Keys in the search box move through the list and pick, like the trigger.
  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const last = shown.length - 1;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((i) => Math.min(last, i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((i) => Math.max(0, i - 1));
        break;
      case 'PageDown':
        e.preventDefault();
        setActive((i) => Math.min(last, i + 8));
        break;
      case 'PageUp':
        e.preventDefault();
        setActive((i) => Math.max(0, i - 8));
        break;
      case 'Enter':
        e.preventDefault();
        if (active >= 0 && active <= last) choose(active);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        if (query) { changeQuery(''); break; }
        setOpenState(false);
        triggerRef.current?.focus();
        break;
      case 'Tab':
        // The list sits at the end of the page, so go back to the trigger.
        e.preventDefault();
        setOpenState(false);
        triggerRef.current?.focus();
        break;
    }
  };

  // Render the dropdown menu into document.body so it isn't clipped by
  // parent stacking contexts and overflow-hidden panels.
  const renderPortalMenu = (content: React.ReactNode, minWidth?: number) => {
    if (!present || !menuRect || typeof window === 'undefined') return null;
    return createPortal(
      <div
        ref={menuRef}
        style={{
          position: 'fixed',
          top: menuRect.top,
          left: menuRect.left,
          width: menuRect.width,
          minWidth,
          zIndex: 1000,
        }}
      >
        <div style={{ maxHeight: menuRect.maxHeight }} data-state={menuState} className={`pop-layer rounded-lg ${search ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}>
          {content}
        </div>
      </div>,
      document.body,
    );
  };

  if (compact) {
    const menu = (
      <div id={listId} role="listbox" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className="py-1 bg-zinc-900 rounded-lg shadow-xl shadow-black/50 overflow-hidden">
        {options.map((option, index) => (
          <div
            key={option.value}
            id={optionId(index)}
            role="option"
            aria-selected={option.value === value}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(index)}
            onClick={() => choose(index)}
            className={`w-full flex cursor-pointer items-center gap-2 px-2.5 min-h-control-sm text-xs ${
              option.value === value
                ? 'text-amber-300'
                : 'text-zinc-300'
            } ${index === active ? 'bg-zinc-800 text-zinc-100' : ''}`}
          >
            <span className="truncate flex-1 text-left">{option.label}</span>
            {option.value === value && <Check className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />}
          </div>
        ))}
      </div>
    );
    return (
      <div ref={ref} className={`relative ${className}`}>
        <button
          ref={triggerRef}
          type="button"
          {...triggerA11y}
          onClick={() => setOpen(!open)}
          className="field field-sm flex items-center justify-between text-left text-xs"
        >
          <span className="truncate">{selected?.label || placeholder}</span>
          <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 flex-shrink-0 ml-1 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        </button>
        {renderPortalMenu(menu, 140)}
      </div>
    );
  }

  const optionRows = shown.map((option, index) => (
        <div
          key={option.value}
          id={optionId(index)}
          role="option"
          aria-selected={option.value === value}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setActive(index)}
          onClick={() => choose(index)}
          className={`w-full flex cursor-pointer items-center gap-3 px-3 py-2 min-h-control text-sm ${
            option.value === value
              ? 'text-amber-300'
              : 'text-zinc-300'
          } ${index === active ? 'bg-zinc-800 text-zinc-100' : ''}`}
        >
          {option.icon && <span className="flex-shrink-0">{option.icon}</span>}
          <div className="flex-1 text-left truncate">
            <span className="truncate">{option.label}</span>
            {option.sublabel && (
              <span className="block text-xs text-zinc-400">{option.sublabel}</span>
            )}
          </div>
          {option.value === value && <Check className="w-4 h-4 text-amber-400 flex-shrink-0" />}
        </div>
      ));

  const fullMenu = search ? (
    <div className="flex min-h-0 flex-col bg-zinc-900 rounded-lg shadow-xl shadow-black/50 overflow-hidden">
      <div className="relative shrink-0 border-b border-zinc-800 p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          onKeyDown={onSearchKeyDown}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 && active < shown.length ? optionId(active) : undefined}
          aria-label={searchPlaceholder}
          placeholder={searchPlaceholder}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          className={`field field-sm w-full pl-8 ${query ? 'pr-8' : ''}`}
        />
        {query && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { changeQuery(''); searchRef.current?.focus({ preventScroll: true }); }}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-zinc-400 hover:text-zinc-100"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      <div id={listId} role="listbox" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className="min-h-0 flex-1 overflow-y-auto py-1">
        {optionRows}
        {shown.length === 0 && <p role="status" className="px-3 py-2 text-sm text-zinc-400">{noMatchText}</p>}
      </div>
    </div>
  ) : (
    <div id={listId} role="listbox" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className="py-1 bg-zinc-900 rounded-lg shadow-xl shadow-black/50 overflow-hidden">
      {optionRows}
    </div>
  );

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        {...triggerA11y}
        onClick={() => setOpen(!open)}
        className="field flex items-center justify-between py-1.5 text-left"
      >
        <div className="flex items-center gap-3 truncate">
          {selected?.icon}
          <div className="text-left truncate">
            <span className="truncate">{selected?.label || <span className="text-zinc-500">{placeholder}</span>}</span>
            {selected?.sublabel && (
              <span className="block text-xs text-zinc-400 truncate">{selected.sublabel}</span>
            )}
          </div>
        </div>
        <ChevronDown className={`w-4 h-4 text-zinc-400 flex-shrink-0 ml-2 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {renderPortalMenu(fullMenu)}
    </div>
  );
}
