/**
 * Type-to-filter for pickers. Every word typed has to appear somewhere in the
 * option's text, in any order, ignoring case, accents and curly vs straight
 * quotes (so `1.25"` finds “1.25″ Round”).
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[“”″ʺ]/g, '"')
    .replace(/[‘’′]/g, "'")
    .replace(/[×]/g, 'x')
    .toLowerCase();
}

export function searchWords(query: string): string[] {
  return normalizeSearchText(query).split(/\s+/).filter(Boolean);
}

export function matchesSearch(haystack: string, query: string): boolean {
  const words = searchWords(query);
  if (!words.length) return true;
  const text = normalizeSearchText(haystack);
  return words.every((w) => text.includes(w));
}

/** Options whose label or sublabel has every word typed, kept in their order. */
export function filterOptions<T extends { label: string; sublabel?: string }>(options: ReadonlyArray<T>, query: string): T[] {
  if (!searchWords(query).length) return [...options];
  return options.filter((o) => matchesSearch(`${o.label} ${o.sublabel ?? ''}`, query));
}
