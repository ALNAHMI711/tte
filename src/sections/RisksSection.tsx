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
      if (data) {
        const row = data as RiskLimits;
        setLimits({
          ...row,
          max_weekly_loss_pct: row.max_weekly_loss_pct ?? 6,
          max_open_positions: row.max_open_positions ?? 5,
          max_symbol_exposure_pct: row.max_symbol_exposure_pct ?? 40,
          risk_per_trade_pct: row.risk_per_trade_pct ?? 1,
          min_reward_risk: row.min_reward_risk ?? 1.5,
        });
      }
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
        max_weekly_loss_pct: limits.max_weekly_loss_pct,
        max_open_positions: limits.max_open_positions,
        max_symbol_exposure_pct: limits.max_symbol_exposure_pct,
        risk_per_trade_pct: limits.risk_per_trade_pct,
        min_reward_risk: limits.min_reward_risk,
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
          <div>
            <label className="label" htmlFor="risk-max-weekly-loss">أقصى خسارة أسبوعية (%)</label>
            <input id="risk-max-weekly-loss" className="input" type="number" min="0.1" max="100" step="0.1" value={limits.max_weekly_loss_pct ?? 6} onChange={(e) => set({ max_weekly_loss_pct: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-max-open-positions">أقصى صفقات مفتوحة</label>
            <input id="risk-max-open-positions" className="input" type="number" min="1" max="100" step="1" value={limits.max_open_positions ?? 5} onChange={(e) => set({ max_open_positions: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-max-symbol-exposure">أقصى تعرض لرمز واحد (% من صافي القيمة)</label>
            <input id="risk-max-symbol-exposure" className="input" type="number" min="0.1" max="100" step="0.5" value={limits.max_symbol_exposure_pct ?? 40} onChange={(e) => set({ max_symbol_exposure_pct: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-per-trade">مخاطرة الصفقة عند الوقف (% كحد أقصى)</label>
            <input id="risk-per-trade" className="input" type="number" min="0.01" max="10" step="0.1" value={limits.risk_per_trade_pct ?? 1} onChange={(e) => set({ risk_per_trade_pct: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label" htmlFor="risk-min-reward-risk">أدنى عائد مقابل مخاطرة</label>
            <input id="risk-min-reward-risk" className="input" type="number" min="0.1" max="20" step="0.1" value={limits.min_reward_risk ?? 1.5} onChange={(e) => set({ min_reward_risk: Number(e.target.value) })} />
          </div>
        </div>
        <p className="text-[11px] text-slate-500 mt-3">
          تُفرض هذه البوابات أيضاً داخل قاعدة البيانات عند فتح صفقة Paper عبر الدفتر الذري، فلا يمكن تجاوزها بتعديل الواجهة وحدها.
        </p>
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
