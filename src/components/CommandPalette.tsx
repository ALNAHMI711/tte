import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ShieldCheck, X } from 'lucide-react';
import { NAV_ITEMS } from '../lib/nav';
import { filterQuickNav, wrapIndex } from '../lib/quickNav';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (sectionId: string) => void;
}

/**
 * Ctrl/Cmd+K quick navigation across console sections. Navigation only:
 * it never runs trades or sensitive actions by itself, and sensitive
 * sections still pass through their existing PIN gate after navigation.
 */
export function CommandPalette({ open, onClose, onNavigate }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => filterQuickNav(NAV_ITEMS, query), [query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setHighlighted(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setHighlighted((current) => wrapIndex(current, results.length));
  }, [results.length]);

  if (!open) return null;

  const choose = (sectionId: string) => {
    onNavigate(sectionId);
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((current) => wrapIndex(current + 1, results.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((current) => wrapIndex(current - 1, results.length));
    } else if (event.key === 'Enter' && results[highlighted]) {
      event.preventDefault();
      choose(results[highlighted].id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[12vh]"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="البحث السريع في أقسام اللوحة"
        className="w-full max-w-lg rounded-2xl border border-dark-600 bg-dark-900 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-dark-700 px-4 py-3">
          <Search size={18} className="text-slate-400" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlighted(0);
            }}
            placeholder="ابحث عن قسم… مثال: أسواق، مخاطر، Paper"
            aria-label="بحث في أقسام اللوحة"
            aria-activedescendant={results[highlighted] ? `quick-nav-${results[highlighted].id}` : undefined}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-500"
          />
          <button type="button" className="btn-ghost text-xs px-2" onClick={onClose} aria-label="إغلاق البحث السريع">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <ul role="listbox" aria-label="نتائج البحث" className="max-h-[50vh] overflow-y-auto p-2">
          {results.length === 0 ? (
            <li className="px-3 py-4 text-sm text-slate-500">لا قسم مطابق لبحثك.</li>
          ) : results.map((item, index) => (
            <li key={item.id}>
              <button
                id={`quick-nav-${item.id}`}
                type="button"
                role="option"
                aria-selected={index === highlighted}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => choose(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right text-sm font-semibold ${
                  index === highlighted ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-200'
                }`}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span className="flex-1">{item.label}</span>
                {item.sensitive && (
                  <ShieldCheck size={14} className="text-amber-400/70" aria-label="قسم حساس" />
                )}
              </button>
            </li>
          ))}
        </ul>
        <p className="border-t border-dark-700 px-4 py-2 text-[11px] text-slate-500">
          الأسهم للتنقل وEnter للفتح وEsc للإغلاق. الأقسام الحساسة تبقى خلف بوابة PIN.
        </p>
      </div>
    </div>
  );
}
