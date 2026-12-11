import { useState } from 'react';
import { ShieldCheck, Menu, X, AlertTriangle, LogOut } from 'lucide-react';
import { supabase } from './lib/supabase';
import { NAV_ITEMS } from './lib/nav';
import { MODE_COLORS, MODE_LABELS, logAudit, useSystemState } from './lib/helpers';
import { AuthGate } from './components/AuthGate';
import { HomeSection } from './sections/HomeSection';
import { PlatformsSection } from './sections/PlatformsSection';
import { MarketsSection } from './sections/MarketsSection';
import { StrategiesSection } from './sections/StrategiesSection';
import { AiSection } from './sections/AiSection';
import { RisksSection } from './sections/RisksSection';
import { OrdersSection } from './sections/OrdersSection';
import { PaperSection } from './sections/PaperSection';
import { LiveSection } from './sections/LiveSection';
import { AuditSection } from './sections/AuditSection';
import { SecuritySection } from './sections/SecuritySection';
import { GithubSection } from './sections/GithubSection';

function SectionRenderer({ id }: { id: string }) {
  switch (id) {
    case 'home': return <HomeSection />;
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
    default: return <HomeSection />;
  }
}

export default function App() {
  const [active, setActive] = useState('home');
  const [menuOpen, setMenuOpen] = useState(false);
  const state = useSystemState();
  const currentItem = NAV_ITEMS.find((i) => i.id === active);

  const signOut = async () => {
    await logAudit('security', 'تسجيل خروج مدير النظام', 'warning');
    await supabase.auth.signOut();
  };

  const sidebar = (
    <nav className="space-y-1">
      {NAV_ITEMS.map((item) => (
        <button
          key={item.id}
          onClick={() => {
            setActive(item.id);
            setMenuOpen(false);
          }}
          className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors text-right ${
            active === item.id
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'text-slate-300 hover:bg-dark-800 border border-transparent'
          }`}
        >
          <span className={active === item.id ? 'text-emerald-400' : 'text-slate-500'}>{item.icon}</span>
          <span className="flex-1">{item.label}</span>
          {item.sensitive && <ShieldCheck size={14} className="text-amber-400/70" />}
        </button>
      ))}
    </nav>
  );

  return (
    <AuthGate>
      <div className="min-h-screen flex flex-col">
        <header className="sticky top-0 z-30 bg-dark-900/95 backdrop-blur border-b border-dark-700">
          <div className="flex items-center justify-between gap-3 px-4 md:px-6 h-16">
            <div className="flex items-center gap-3">
              <button className="md:hidden text-slate-300" onClick={() => setMenuOpen(!menuOpen)} aria-label="القائمة">
                {menuOpen ? <X size={22} /> : <Menu size={22} />}
              </button>
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-500 flex items-center justify-center font-extrabold text-dark-950">T</div>
                <div>
                  <h1 className="font-extrabold text-lg leading-tight">TTE</h1>
                  <p className="text-[10px] text-slate-500 leading-tight">منصة التداول الذكية الآمنة</p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {state?.kill_switch && (
                <span className="badge bg-red-500/15 text-red-400 hidden sm:inline-flex">
                  <AlertTriangle size={12} />
                  مفتاح الإيقاف مُفعّل
                </span>
              )}
              {state && (
                <span className={`badge ${MODE_COLORS[state.mode]}`}>{MODE_LABELS[state.mode]}</span>
              )}
              <button
                className="btn-ghost text-xs px-2.5 py-1.5"
                onClick={signOut}
                title="تسجيل الخروج"
              >
                <LogOut size={14} />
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
              <div className="absolute inset-0 bg-black/60" />
              <aside
                className="absolute right-0 top-0 h-full w-72 bg-dark-900 border-l border-dark-700 p-4 overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                {sidebar}
              </aside>
            </div>
          )}

          <main className="flex-1 p-4 md:p-6 max-w-6xl mx-auto w-full">
            <div className="mb-6">
              <h2 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
                {currentItem?.icon}
                {currentItem?.label}
              </h2>
            </div>
            <SectionRenderer id={active} />
          </main>
        </div>
      </div>
    </AuthGate>
  );
}
