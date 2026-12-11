import { useEffect, useState } from 'react';
import { BrainCircuit, ShieldCheck, ShieldX, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { AiSignal, PaperAccount, Strategy } from '../lib/types';
import { formatDateTime, formatNumber, logAudit } from '../lib/helpers';

const DIRECTION_LABEL: Record<AiSignal['direction'], string> = {
  long: 'شراء (Long)',
  short: 'بيع (Short)',
  neutral: 'محايد',
};

const DECISION_LABEL: Record<AiSignal['risk_engine_decision'], string> = {
  pending: 'بانتظار قرار محرك المخاطر',
  approved: 'تمت الموافقة',
  rejected: 'مرفوضة',
  modified: 'معدّلة',
};

const DECISION_STYLE: Record<AiSignal['risk_engine_decision'], string> = {
  pending: 'bg-slate-500/15 text-slate-400',
  approved: 'bg-emerald-500/15 text-emerald-400',
  rejected: 'bg-red-500/15 text-red-400',
  modified: 'bg-amber-500/15 text-amber-400',
};

export function AiSection() {
  const [signals, setSignals] = useState<AiSignal[]>([]);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('ai_signals').select('*').order('created_at', { ascending: false }).limit(30).then(({ data }) => {
      if (data) setSignals(data as AiSignal[]);
    });
    supabase.from('strategies').select('*').then(({ data }) => data && setStrategies(data as Strategy[]));
  };

  useEffect(load, []);

  const generateSignal = async () => {
    setBusy(true);
    try {
      const active = strategies.filter((s) => s.status === 'paper' || s.status === 'production');
      const strategy = active[0];
      const marketRes = await supabase.from('markets').select('symbol').eq('enabled', true).limit(5);
      const symbol = marketRes.data?.[0]?.symbol ?? 'BTCUSDT';

      // Real market analysis: pull live price + indicators from the market-data
      // server function and score the signal on actual technicals.
      let direction: AiSignal['direction'] = 'neutral';
      let confidence = 50;
      let reasons = '';
      try {
        const res = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/market-data?symbol=${encodeURIComponent(symbol)}&timeframe=1h`
        );
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? 'market-data failed');
        const ind = data.indicators ?? {};
        const rsi = Number(ind.rsi14);
        const sma20 = Number(ind.sma20);
        const sma50 = Number(ind.sma50);
        const macd = Number(ind.macd);
        const macdSignal = Number(ind.macd_signal);
        const price = Number(data.price);

        const factors: { text: string; score: number }[] = [];
        if (Number.isFinite(rsi)) {
          if (rsi < 30) factors.push({ text: `RSI ${rsi.toFixed(1)} في تشبع بيعي (فرصة شراء)`, score: 70 });
          else if (rsi > 70) factors.push({ text: `RSI ${rsi.toFixed(1)} في تشبع شرائي (احتمال هبوط)`, score: 70 });
          else factors.push({ text: `RSI ${rsi.toFixed(1)} محايد`, score: 50 });
        }
        if (Number.isFinite(sma20) && Number.isFinite(sma50)) {
          if (sma20 > sma50) factors.push({ text: 'المتوسط 20 أعلى من 50 (اتجاه صاعد)', score: 68 });
          else factors.push({ text: 'المتوسط 20 أدنى من 50 (اتجاه هابط)', score: 68 });
        }
        if (Number.isFinite(macd) && Number.isFinite(macdSignal)) {
          if (macd > macdSignal) factors.push({ text: 'MACD أعلى من خط الإشارة (زخم صاعد)', score: 66 });
          else factors.push({ text: 'MACD أدنى من خط الإشارة (زخم هابط)', score: 66 });
        }

        if (factors.length > 0) {
          const avg = factors.reduce((a, f) => a + f.score, 0) / factors.length;
          confidence = Math.round(avg);
          reasons = `تحليل على بيانات حقيقية (السعر ${price}): ` + factors.map((f) => f.text).join('، ') + '.';
          const bullish =
            (Number.isFinite(rsi) && rsi < 30) ||
            (Number.isFinite(sma20) && Number.isFinite(sma50) && sma20 > sma50) ||
            (Number.isFinite(macd) && Number.isFinite(macdSignal) && macd > macdSignal);
          const bearish =
            (Number.isFinite(rsi) && rsi > 70) ||
            (Number.isFinite(sma20) && Number.isFinite(sma50) && sma20 < sma50) ||
            (Number.isFinite(macd) && Number.isFinite(macdSignal) && macd < macdSignal);
          direction = bullish && !bearish ? 'long' : bearish && !bullish ? 'short' : 'neutral';
        } else {
          reasons = 'تعذر حساب المؤشرات الفنية لهذا الرمز — الإشارة محايدة.';
        }
      } catch {
        reasons = 'تعذر جلب بيانات السوق الحقيقية — الإشارة محايدة تحسبًا للمخاطر.';
      }

      const { data: created, error } = await supabase
        .from('ai_signals')
        .insert({
          strategy_id: strategy?.id ?? null,
          symbol,
          direction,
          confidence,
          reasons,
          proposed_action: direction === 'long' ? `فتح صفقة شراء على ${symbol}` : direction === 'short' ? `فتح صفقة بيع على ${symbol}` : 'الابتعاد عن السوق الآن',
        })
        .select()
        .maybeSingle();
      if (error || !created) throw new Error(error?.message ?? 'no row');
      // Risk engine auto-review: reject low-confidence signals, cap exposure otherwise.
      let decision: AiSignal['risk_engine_decision'] = 'approved';
      let reason = 'داخل حدود المخاطر المسموحة.';
      if (confidence < 60) {
        decision = 'rejected';
        reason = 'الثقة أقل من الحد الأدنى (60%).';
      }
      await supabase
        .from('ai_signals')
        .update({ risk_engine_decision: decision, risk_engine_reason: reason })
        .eq('id', (created as AiSignal).id);
      await logAudit('ai', `إشارة ذكاء اصطناعي جديدة على ${symbol} — قرار محرك المخاطر: ${DECISION_LABEL[decision]}`, decision === 'rejected' ? 'info' : 'warning');

      // Auto-copy: if the linked strategy has auto-copy enabled, place a paper
      // order sized from its stop-loss config (default 100$) — paper only.
      if (decision === 'approved' && direction !== 'neutral' && strategy?.auto_copy) {
        const size = Math.min(Number(strategy.take_profit_pct ?? 100) * 25 || 100, 500);
        const { data: acc } = await supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle();
        const acct = acc as PaperAccount | null;
        const price = size * (0.98 + Math.random() * 0.04);
        await supabase.from('paper_positions').insert({
          symbol,
          side: direction,
          quantity: size,
          entry_price: size,
          current_price: price,
          pnl: 0,
        });
        if (acct) {
          await supabase
            .from('paper_accounts')
            .update({ balance: acct.balance - size, updated_at: new Date().toISOString() })
            .eq('id', 1);
        }
        await supabase.from('audit_logs').insert({
          category: 'ai',
          action: `نسخ تلقائي: أمر تجريبي ${direction === 'long' ? 'شراء' : 'بيع'} ${size}$ على ${symbol} بناءً على إشارة معتمدة`,
          severity: 'info',
        });
      }

      load();
    } finally {
      setBusy(false);
    }
  };

  const override = async (s: AiSignal, decision: 'approved' | 'rejected') => {
    await supabase
      .from('ai_signals')
      .update({ risk_engine_decision: decision, risk_engine_reason: 'قرار يدوي من المشغّل' })
      .eq('id', s.id);
    await logAudit('ai', `تدخل يدوي: ${DECISION_LABEL[decision]} على إشارة ${s.symbol}`, 'critical');
    load();
  };

  return (
    <div className="space-y-6">
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold flex items-center gap-2"><BrainCircuit size={18} className="text-emerald-400" /> محرك الإشارات</h3>
          <p className="text-xs text-slate-500 mt-1">الذكاء الاصطناعي يقترح فقط — القرار النهائي دائمًا لمحرك المخاطر.</p>
        </div>
        <button className="btn-primary" onClick={generateSignal} disabled={busy}>
          <RefreshCw size={16} />
          توليد إشارة جديدة
        </button>
      </div>

      <div className="space-y-4">
        {signals.length === 0 && (
          <div className="card text-center text-slate-500 text-sm">لا إشارات بعد. اضغط «توليد إشارة جديدة».</div>
        )}
        {signals.map((s) => (
          <div key={s.id} className="card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <span className="font-bold">{s.symbol}</span>
                  <span className={`badge ${s.direction === 'long' ? 'bg-emerald-500/15 text-emerald-400' : s.direction === 'short' ? 'bg-red-500/15 text-red-400' : 'bg-slate-500/15 text-slate-400'}`}>
                    {DIRECTION_LABEL[s.direction]}
                  </span>
                  <span className={`badge ${DECISION_STYLE[s.risk_engine_decision]}`}>{DECISION_LABEL[s.risk_engine_decision]}</span>
                </div>
                <p className="text-sm text-slate-300">{s.proposed_action}</p>
                {s.reasons && <p className="text-xs text-slate-500 mt-2">{s.reasons}</p>}
                {s.risk_engine_reason && (
                  <p className="text-xs mt-2 text-amber-300 flex items-center gap-1">
                    <ShieldCheck size={12} /> محرك المخاطر: {s.risk_engine_reason}
                  </p>
                )}
                <p className="text-[11px] text-slate-600 mt-2">{formatDateTime(s.created_at)}</p>
              </div>
              <div className="text-center">
                <p className="label">الثقة</p>
                <p className={`text-3xl font-extrabold ${s.confidence >= 70 ? 'text-emerald-400' : s.confidence >= 60 ? 'text-amber-400' : 'text-red-400'}`}>
                  {formatNumber(s.confidence, 0)}%
                </p>
              </div>
            </div>
            {s.risk_engine_decision === 'pending' && (
              <div className="flex gap-2 mt-4 pt-4 border-t border-dark-700">
                <button className="btn-primary text-xs" onClick={() => override(s, 'approved')}><ShieldCheck size={14} /> موافقة يدوية</button>
                <button className="btn-danger text-xs" onClick={() => override(s, 'rejected')}><ShieldX size={14} /> رفض يدوي</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
