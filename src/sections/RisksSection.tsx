import { useEffect, useState } from 'react';
import { Save, ShieldAlert, Zap } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { RiskLimits } from '../lib/types';
import { logAudit } from '../lib/helpers';
import { validateRiskLimits } from '../lib/trading';

export function RisksSection() {
  const [limits, setLimits] = useState<RiskLimits | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    supabase.from('risk_limits').select('*').eq('id', 1).maybeSingle().then(({ data }) => {
      if (data) setLimits(data as RiskLimits);
    });
  }, []);

  const save = async () => {
    if (!limits) return;
    const validationErrors = validateRiskLimits(limits);
    if (validationErrors.length > 0) {
      setError(validationErrors.join(' '));
      return;
    }
    setError('');
    setBusy(true);
    const { error } = await supabase
      .from('risk_limits')
      .update({
        max_order_size: limits.max_order_size,
        max_exposure: limits.max_exposure,
        max_daily_loss_pct: limits.max_daily_loss_pct,
        max_slippage_pct: limits.max_slippage_pct,
        max_orders_per_hour: limits.max_orders_per_hour,
        circuit_breaker_enabled: limits.circuit_breaker_enabled,
        circuit_breaker_threshold_pct: limits.circuit_breaker_threshold_pct,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);
    setBusy(false);
    if (error) { setError('تعذر الحفظ: ' + error.message); return; }
    await logAudit('risk', 'تم تحديث حدود المخاطر', 'warning');
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  if (!limits) return <div className="text-slate-400" role="status" aria-live="polite">جارٍ التحميل…</div>;

  const set = (patch: Partial<RiskLimits>) => setLimits({ ...limits, ...patch });

  return (
    <div className="space-y-6">
      <div className="card border-amber-600/30 bg-amber-500/5 flex items-start gap-3">
        <ShieldAlert className="text-amber-400 shrink-0 mt-0.5" size={20} />
        <p className="text-sm text-amber-300">
          محرك المخاطر يفحص كل أمر قبل إرساله. الذكاء الاصطناعي والاستراتيجيات لا يستطيعان تجاوز هذه الحدود مهما كانت درجة الثقة.
        </p>
      </div>

      <div className="card">
        <h3 className="font-bold mb-4">حدود المخاطر</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="label" htmlFor="risk-max-order-size">أقصى حجم للصفقة ($)</label>
            <input id="risk-max-order-size" className="input" type="number" min="0.01" step="0.01" value={limits.max_order_size} onChange={(e) => set({ max_order_size: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-max-exposure">أقصى تعرض إجمالي ($)</label>
            <input id="risk-max-exposure" className="input" type="number" min="0.01" step="0.01" value={limits.max_exposure} onChange={(e) => set({ max_exposure: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-max-daily-loss">أقصى خسارة يومية (%)</label>
            <input id="risk-max-daily-loss" className="input" type="number" min="0.1" max="100" step="0.1" value={limits.max_daily_loss_pct} onChange={(e) => set({ max_daily_loss_pct: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-max-slippage">أقصى Slippage (%)</label>
            <input id="risk-max-slippage" className="input" type="number" min="0" max="100" step="0.01" value={limits.max_slippage_pct} onChange={(e) => set({ max_slippage_pct: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-max-orders">أقصى عدد أوامر / ساعة</label>
            <input id="risk-max-orders" className="input" type="number" min="1" max="1000" step="1" value={limits.max_orders_per_hour} onChange={(e) => set({ max_orders_per_hour: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-circuit-breaker">عتبة Circuit Breaker (%)</label>
            <input id="risk-circuit-breaker" className="input" type="number" min="0.1" max="100" step="0.1" value={limits.circuit_breaker_threshold_pct} onChange={(e) => set({ circuit_breaker_threshold_pct: Number(e.target.value) })} />
          </div>
        </div>
        <label className="flex items-center gap-2 mt-5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={limits.circuit_breaker_enabled}
            onChange={(e) => set({ circuit_breaker_enabled: e.target.checked })}
            className="accent-emerald-500"
          />
          <Zap size={14} className="text-amber-400" />
          تفعيل قاطع الدائرة (يوقف التداول تلقائيًا عند تجاوز العتبة)
        </label>
        <div className="flex items-center gap-3 mt-5">
          <button className="btn-primary" onClick={save} disabled={busy}>
            <Save size={16} />
            حفظ الحدود
          </button>
          {saved && <span className="text-sm text-emerald-400" role="status">تم الحفظ بنجاح</span>}
          {error && <span className="text-sm text-red-400" role="alert">{error}</span>}
        </div>
      </div>
    </div>
  );
}
