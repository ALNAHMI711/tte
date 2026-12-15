import { useState, useEffect } from 'react';
import { Activity, AlertTriangle, Pause, Play, TrendingDown, Wallet } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PaperAccount, RiskLimits } from '../lib/types';
import { MODE_COLORS, MODE_LABELS, formatDateTime, formatNumber, logAudit, useSystemState } from '../lib/helpers';
import { useRecentAudit } from '../lib/helpers';
import { formatSessionWait, marketSessionStatuses } from '../lib/marketSessions';

const MODE_FLOW: Record<string, { next: 'paper' | 'ready'; label: string }> = {
  emergency: { next: 'paper', label: 'إلغاء الإيقاف والعودة إلى Paper' },
  live: { next: 'ready', label: 'تعطيل التداول الحقيقي' },
  ready: { next: 'paper', label: 'العودة إلى Paper Trading' },
  paper: { next: 'ready', label: 'الترقية إلى Ready' },
};

export function HomeSection() {
  const state = useSystemState();
  const recent = useRecentAudit(8);
  const [account, setAccount] = useState<PaperAccount | null>(null);
  const [limits, setLimits] = useState<RiskLimits | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle().then(({ data }) => data && setAccount(data as PaperAccount));
    supabase.from('risk_limits').select('*').eq('id', 1).maybeSingle().then(({ data }) => data && setLimits(data as RiskLimits));
  }, []);

  const changeMode = async () => {
    if (!state) return;
    const flow = MODE_FLOW[state.mode];
    if (!flow) return;
    setBusy(true);
    const { error } = await supabase
      .from('system_state')
      .update({ mode: flow.next, live_trading_enabled: false, updated_at: new Date().toISOString() })
      .eq('id', 1);
    setBusy(false);
    if (error) return alert('تعذر تغيير الحالة: ' + error.message);
    await logAudit('system', `تغيير حالة النظام إلى ${MODE_LABELS[flow.next]}`, 'warning');
  };

  const toggleKillSwitch = async () => {
    if (!state) return;
    setBusy(true);
    const { error } = await supabase
      .from('system_state')
      .update({ kill_switch: !state.kill_switch, updated_at: new Date().toISOString() })
      .eq('id', 1);
    setBusy(false);
    if (error) return alert('تعذر تحديث مفتاح الإيقاف: ' + error.message);
    await logAudit('risk', state.kill_switch ? 'تم إلغاء مفتاح الإيقاف' : 'تم تنشيط مفتاح الإيقاف', 'critical');
  };

  if (!state) return <div className="text-slate-400">جارٍ التحميل…</div>;

  const pnl = account ? account.equity - account.starting_balance : null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card">
          <p className="label">حالة النظام الحالية</p>
          <div className={`badge text-sm px-3 py-1.5 ${MODE_COLORS[state.mode]}`}>{MODE_LABELS[state.mode]}</div>
          <p className="text-xs text-slate-500 mt-3">آخر تحديث: {formatDateTime(state.updated_at)}</p>
        </div>
        <div className="card">
          <p className="label">رصيد الحساب التجريبي</p>
          <div className="flex items-center gap-2">
            <Wallet className="text-emerald-400" size={20} />
            <span className="text-2xl font-bold">{formatNumber(account?.balance ?? null)} $</span>
          </div>
          {pnl !== null && (
            <p className={`text-xs mt-2 flex items-center gap-1 ${pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {pnl >= 0 ? <TrendingDown className="rotate-180" size={12} /> : <TrendingDown size={12} />}
              {pnl >= 0 ? '+' : ''}{formatNumber(pnl)} $ صافي الربح/الخسارة
            </p>
          )}
        </div>
        <div className="card">
          <p className="label">مفتاح الإيقاف الطوارئ</p>
          {state.kill_switch ? (
            <div className="flex items-center gap-2 text-red-400 font-bold">
              <AlertTriangle size={20} />
              مُفعّل — لا تُرسل أوامر جديدة
            </div>
          ) : (
            <div className="flex items-center gap-2 text-emerald-400 font-bold">
              <Activity size={20} />
              غير مُفعّل — التشغيل طبيعي
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-4">التحكم في التشغيل</h3>
        <div className="flex flex-wrap gap-3">
          <button className="btn-ghost" onClick={changeMode} disabled={busy}>
            <Play size={16} />
            {MODE_FLOW[state.mode]?.label}
          </button>
          <button className={state.kill_switch ? 'btn-primary' : 'btn-danger'} onClick={toggleKillSwitch} disabled={busy}>
            <Pause size={16} />
            {state.kill_switch ? 'إلغاء مفتاح الإيقاف' : 'تنشيط مفتاح الإيقاف الطارئ'}
          </button>
        </div>
        <p className="text-xs text-slate-500 mt-3">
          الانتقال إلى «تداول حقيقي» يتم حصريًا من قسم Live Trading بعد تفعيل صريح وإعادة تحقق.
        </p>
      </div>

      <div className="card">
        <h3 className="font-bold mb-3">جلسات الأسواق العالمية (وصفي)</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs">
          {marketSessionStatuses(now).map((session) => (
            <div key={session.id} className="bg-dark-800 rounded-xl p-3">
              <p className="font-bold text-sm">{session.labelAr}</p>
              <p className="text-slate-500 mt-1" dir="ltr">{session.localTime}</p>
              <p className={`mt-1 font-bold ${session.open ? 'text-emerald-400' : 'text-slate-400'}`}>
                {session.open ? 'مفتوحة' : 'مغلقة'}
              </p>
              <p className="text-slate-500 mt-1">
                {session.open ? 'تغلق بعد ' : 'تفتح بعد '}{formatSessionWait(session.minutesToChange)}
              </p>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-slate-600 mt-3">
          ساعات أسواق الأسهم التقليدية بتوقيت كل مدينة مع مراعاة التوقيت الصيفي، ودون حساب العطلات الرسمية.
          العملات الرقمية تتداول على مدار الساعة؛ هذه الساعة للسياق فقط وليست إشارة تداول.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="card">
          <h3 className="font-bold mb-3">حدود المخاطر الحالية</h3>
          <ul className="text-sm space-y-2 text-slate-300">
            <li className="flex justify-between"><span>أقصى حجم للصفقة</span><span className="font-bold">{formatNumber(limits?.max_order_size ?? null)} $</span></li>
            <li className="flex justify-between"><span>أقصى تعرض</span><span className="font-bold">{formatNumber(limits?.max_exposure ?? null)} $</span></li>
            <li className="flex justify-between"><span>أقصى خسارة يومية</span><span className="font-bold">{formatNumber(limits?.max_daily_loss_pct ?? null)} %</span></li>
            <li className="flex justify-between"><span>Circuit Breaker</span><span className="font-bold">{limits?.circuit_breaker_enabled ? 'مُفعّل' : 'معطّل'}</span></li>
          </ul>
        </div>
        <div className="card">
          <h3 className="font-bold mb-3">أحدث أحداث السجل</h3>
          {recent.length === 0 ? (
            <p className="text-sm text-slate-500">لا أحداث بعد.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {recent.slice(0, 5).map((l) => (
                <li key={l.id} className="flex items-start gap-2">
                  <span className={`badge mt-0.5 ${l.severity === 'critical' ? 'bg-red-500/15 text-red-400' : l.severity === 'warning' ? 'bg-amber-500/15 text-amber-400' : 'bg-slate-500/15 text-slate-400'}`}>
                    {l.severity === 'critical' ? 'حرج' : l.severity === 'warning' ? 'تحذير' : 'معلومة'}
                  </span>
                  <div>
                    <p>{l.action}</p>
                    <p className="text-[11px] text-slate-500">{formatDateTime(l.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
