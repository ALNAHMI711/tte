/**
 * Tiny local filter for the Ctrl/Cmd+K quick-navigation palette.
 * Deliberately dependency-free: twelve sections do not need a fuzzy-search
 * library, and Arabic labels match by substring after normalizing the
 * common ة/ه and ي/ى variants operators actually type.
 */

export interface QuickNavItem {
  id: string;
  label: string;
  sensitive?: boolean;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/إ|أ|آ/g, 'ا')
    .trim();
}

export function filterQuickNav<T extends QuickNavItem>(items: T[], query: string): T[] {
  const needle = normalize(query);
  if (!needle) return [...items];
  const terms = needle.split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const haystack = normalize(`${item.label} ${item.id}`);
    return terms.every((term) => haystack.includes(term));
  });
}

/** Wraps an index into [0, length) for arrow-key navigation. */
export function wrapIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}
