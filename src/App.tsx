import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Menu, X, AlertTriangle, LogOut, Search } from 'lucide-react';
import { NAV_ITEMS, hashForSection, sectionFromHash } from './lib/nav';
import { supabase } from './lib/supabase';
import { MODE_COLORS, MODE_LABELS, useSystemState, useMarketHeartbeat } from './lib/helpers';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CommandPalette } from './components/CommandPalette';

// Load each operator section on demand. This keeps the initial authenticated
// shell small instead of downloading every chart/order/security screen first.
const HomeSection = lazy(() => import('./sections/HomeSection').then((m) => ({ default: m.HomeSection })));
const PlatformsSection = lazy(() => import('./sections/PlatformsSection').then((m) => ({ default: m.PlatformsSection })));
const MarketsSection = lazy(() => import('./sections/MarketsSection').then((m) => ({ default: m.MarketsSection })));
const StrategiesSection = lazy(() => import('./sections/StrategiesSection').then((m) => ({ default: m.StrategiesSection })));
const AiSection = lazy(() => import('./sections/AiSection').then((m) => ({ default: m.AiSection })));
const RisksSection = lazy(() => import('./sections/RisksSection').then((m) => ({ default: m.RisksSection })));
const OrdersSection = lazy(() => import('./sections/OrdersSection').then((m) => ({ default: m.OrdersSection })));
const PaperSection = lazy(() => import('./sections/PaperSection').then((m) => ({ default: m.PaperSection })));
const LiveSection = lazy(() => import('./sections/LiveSection').then((m) => ({ default: m.LiveSection })));
const AuditSection = lazy(() => import('./sections/AuditSection').then((m) => ({ default: m.AuditSection })));
const SecuritySection = lazy(() => import('./sections/SecuritySection').then((m) => ({ default: m.SecuritySection })));
const GithubSection = lazy(() => import('./sections/GithubSection').then((m) => ({ default: m.GithubSection })));
const LearningSection = lazy(() => import('./sections/LearningSection').then((m) => ({ default: m.LearningSection })));

function SectionRenderer({ id }: { id: string }) {
  switch (id) {
    case 'platforms': return <PlatformsSection />;
    case 'markets': return <MarketsSection />;
    case 'strategies': return <StrategiesSection />;
    case 'ai': return <AiSection />;
    case 'risks': return <RisksSection />;
    case 'orders': return <OrdersSection />;
    case 'paper': return <PaperSection />;
    case 'live': return <LiveSection />;
    case 'audit': return <AuditSection />;
    case 'security': return <SecuritySection />;
    case 'github': return <GithubSection />;
    case 'learn': return <LearningSection />;
    case 'home':
    default: return <HomeSection />;
  }
}

export default function App() {
  const [active, setActive] = useState(() => sectionFromHash(window.location.hash));
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const state = useSystemState();
  // Keeps alerts, pending limit orders, and the circuit breaker running in the
  // background even when the markets section is not open.
  useMarketHeartbeat();
  const currentItem = NAV_ITEMS.find((i) => i.id === active);

  const navigate = useCallback((id: string) => {
    setActive(id);
    setMenuOpen(false);
    const nextHash = hashForSection(id);
    if (window.location.hash !== nextHash) window.location.hash = nextHash;
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setActive(sectionFromHash(window.location.hash));
      setMenuOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.title = currentItem ? `${currentItem.label} — TTE` : 'TTE — منصة التداول الذكية';
  }, [currentItem]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const sidebar = (
    <nav className="space-y-1" aria-label="أقسام لوحة التحكم">
      {NAV_ITEMS.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => navigate(item.id)}
          aria-current={active === item.id ? 'page' : undefined}
          className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors text-right ${
            active === item.id
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-slate-300 hover:bg-dark-800 border border-transparent'
          }`}
        >
          <span className={active === item.id ? 'text-emerald-400' : 'text-slate-500'} aria-hidden="true">{item.icon}</span>
          <span className="flex-1">{item.label}</span>
          {item.sensitive && (
            <ShieldCheck size={14} className="text-amber-400/70" aria-label="قسم حساس" />
          )}
        </button>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <button
        type="button"
        onClick={() => document.getElementById('main-content')?.focus()}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:right-3 focus:z-50 focus:rounded-xl focus:bg-emerald-500 focus:px-4 focus:py-2 focus:font-bold focus:text-dark-950"
      >
        تخطَّ إلى المحتوى الرئيسي
      </button>
      <header className="sticky top-0 z-30 bg-dark-900/95 backdrop-blur border-b border-dark-700">
        <div className="flex items-center justify-between gap-3 px-4 md:px-6 h-16">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="md:hidden text-slate-300"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={menuOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
              aria-expanded={menuOpen}
              aria-controls="mobile-navigation"
            >
              {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
            </button>
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-emerald-500 flex items-center justify-center font-extrabold text-dark-950" aria-hidden="true">T</div>
              <div>
                <h1 className="font-extrabold text-lg leading-tight">TTE</h1>
                <p className="text-[10px] text-slate-500 leading-tight">منصة التداول الذكية الآمنة</p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {state?.kill_switch && (
              <span className="badge bg-red-500/15 text-red-400 hidden sm:inline-flex" role="status">
                <AlertTriangle size={12} aria-hidden="true" />
                مفتاح الإيقاف مُفعّل
              </span>
            )}
            {state && (
              <span className={`badge ${MODE_COLORS[state.mode]}`}>{MODE_LABELS[state.mode]}</span>
            )}
            <button
              type="button"
              className="btn-ghost text-xs px-2"
              onClick={() => setPaletteOpen(true)}
              aria-label="فتح البحث السريع (Ctrl+K)"
              title="بحث سريع (Ctrl+K)"
            >
              <Search size={15} aria-hidden="true" />
              <span className="hidden sm:inline">بحث</span>
              <kbd className="hidden lg:inline text-[10px] text-slate-500" dir="ltr">Ctrl+K</kbd>
            </button>
            <button
              type="button"
              className="btn-ghost text-xs px-2"
              onClick={() => supabase.auth.signOut()}
              aria-label="تسجيل الخروج"
              title="تسجيل الخروج"
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="hidden sm:inline">خروج</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="hidden md:block w-72 shrink-0 border-l border-dark-700 bg-dark-900/60 p-4 sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto">
          {sidebar}
        </aside>
        {menuOpen && (
          <div className="fixed inset-0 z-40 md:hidden" onClick={() => setMenuOpen(false)}>
            <div className="absolute inset-0 bg-black/60" aria-hidden="true" />
            <aside
              id="mobile-navigation"
              role="dialog"
              aria-modal="true"
              aria-label="قائمة أقسام لوحة التحكم"
              className="absolute right-0 top-0 h-full w-72 max-w-[85vw] bg-dark-900 border-l border-dark-700 p-4 overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="btn-ghost text-xs mb-4"
                onClick={() => setMenuOpen(false)}
                autoFocus
              >
                <X size={14} aria-hidden="true" />
                إغلاق القائمة
              </button>
              {sidebar}
            </aside>
          </div>
        )}

        <main id="main-content" tabIndex={-1} className="flex-1 p-4 md:p-6 max-w-6xl mx-auto w-full outline-none">
          <div className="mb-6">
            <h2 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <span aria-hidden="true">{currentItem?.icon}</span>
              {currentItem?.label}
            </h2>
          </div>
          <ErrorBoundary resetKey={active}>
            <Suspense
              fallback={(
                <div className="card text-center text-slate-400" role="status" aria-live="polite">
                  جارٍ تحميل القسم…
                </div>
              )}
            >
              <SectionRenderer id={active} />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
      />
    </div>
  );
}
