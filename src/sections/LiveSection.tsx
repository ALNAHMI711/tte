import { useEffect, useState } from 'react';
import { Rocket, AlertTriangle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PlatformPublic } from '../lib/types';
import { formatDateTime, logAudit, raiseAlert, useSystemState } from '../lib/helpers';
import { SensitiveGate } from '../components/SensitiveGate';

function LiveContent() {
  const state = useSystemState();
  const [platforms, setPlatforms] = useState<PlatformPublic[]>([]);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('platforms').select('id, name, api_key, environment, read_perm, trade_perm, withdraw_perm, connection_status, exchange, last_check_error, last_checked_at, created_at').then(({ data }) => data && setPlatforms(data as PlatformPublic[]));
  };
  useEffect(load, []);

  if (!state) return <div className="text-slate-400">جارٍ التحميل…</div>;

  const readyPlatforms = platforms.filter((p) => p.environment === 'live' && p.connection_status === 'connected' && p.trade_perm);

  const enableLive = async () => {
    if (confirmText !== 'تفعيل التداول الحقيقي') return;
    setBusy(true);
    const { error } = await supabase
      .from('system_state')
      .update({ mode: 'live', live_trading_enabled: true, updated_at: new Date().toISOString() })
      .eq('id', 1);
    setBusy(false);
    if (error) return alert('تعذر التفعيل: ' + error.message);
    await logAudit('live', 'تم تفعيل التداول الحقيقي (Live)', 'critical');
    await raiseAlert('تفعيل Live Trading', 'تم تفعيل التداول الحقيقي. راقب الأوامر عن كثب.', 'critical');
    setConfirmText('');
  };

  const disableLive = async () => {
    setBusy(true);
    await supabase
      .from('system_state')
      .update({ mode: 'ready', live_trading_enabled: false, updated_at: new Date().toISOString() })
      .eq('id', 1);
    setBusy(false);
    await logAudit('live', 'تم تعطيل التداول الحقيقي', 'critical');
  };

  return (
    <div className="space-y-6">
      <div className="card border-red-600/40 bg-red-500/5 flex items-start gap-3">
        <AlertTriangle className="text-red-400 shrink-0 mt-0.5" size={20} />
        <div className="text-sm text-red-300">
          التداول الحقيقي ينفّذ أوامر بأموال حقيقية. لا يُفعّل إلا بعد: منصة حقيقية متصلة بصلاحية تداول، اجتياز Backtest وPaper Trading، وموافقة إدارية صريحة.
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-3">الحالة الحالية</h3>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <span className={`badge text-sm px-3 py-1.5 ${state.mode === 'live' ? 'bg-red-500/15 text-red-400' : state.mode === 'ready' ? 'bg-amber-500/15 text-amber-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
            {state.mode === 'live' ? '🔴 تداول حقيقي مُفعّل' : state.mode === 'ready' ? '🟡 جاهز — لا تداول حقيقي' : '🟢 تداول تجريبي'}
          </span>
          <span className="text-xs text-slate-500">آخر تحديث: {formatDateTime(state.updated_at)}</span>
        </div>

        <h4 className="label">المنصات الحقيقية الجاهزة (متصلة + صلاحية تداول)</h4>
        {readyPlatforms.length === 0 ? (
          <p className="text-sm text-amber-300 mb-4">لا توجد منصة حقيقية متصلة بصلاحية تداول. التفعيل غير ممكن حتى تجهيز منصة من قسم المنصات.</p>
        ) : (
          <ul className="text-sm space-y-1 mb-4">
            {readyPlatforms.map((p) => (
              <li key={p.id} className="flex items-center gap-2 text-emerald-400">
                ✓ {p.name} — متصلة وصلاحية التداول مُمنحة
              </li>
            ))}
          </ul>
        )}

        {state.mode === 'live' && state.live_trading_enabled ? (
          <button className="btn-danger" onClick={disableLive} disabled={busy}>
            تعطيل التداول الحقيقي فورًا
          </button>
        ) : (
          <div className="max-w-md">
            <label className="label">للتفعيل، اكتب بالضبط: تفعيل التداول الحقيقي</label>
            <div className="flex gap-2">
              <input className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="تفعيل التداول الحقيقي" />
              <button
                className="btn-danger whitespace-nowrap"
                onClick={enableLive}
                disabled={busy || readyPlatforms.length === 0 || confirmText !== 'تفعيل التداول الحقيقي'}
              >
                <Rocket size={16} />
                تفعيل
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveSection() {
  return (
    <SensitiveGate sectionName="Live Trading">
      <LiveContent />
    </SensitiveGate>
  );
}
