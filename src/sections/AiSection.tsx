import { useEffect, useState } from 'react';
import { BrainCircuit, ShieldCheck, ShieldX, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { AiSignal, PaperAccount, Strategy } from '../lib/types';
import { fetchMarketData, formatDateTime, formatNumber, logAudit, useSystemState } from '../lib/helpers';
import { evaluateSignal } from '../lib/trading';
import {
  emaSeries,
  lastValue,
  stochasticSeries,
  summarizeCandles,
} from '../lib/indicators';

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
  const systemState = useSystemState();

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
      const marketRes = await supabase
        .from('markets')
        .select('symbol, timeframe')
        .eq('enabled', true)
        .limit(1);
      const symbol = marketRes.data?.[0]?.symbol ?? 'BTCUSDT';
      const timeframe = marketRes.data?.[0]?.timeframe ?? '1h';
      const market = await fetchMarketData(symbol, timeframe, 120);
      const closedCandles = (market.klines ?? []).slice(0, -1);
      const closes = closedCandles.map((candle) => candle.close);
      const summary = summarizeCandles(closedCandles);
      const evaluation = evaluateSignal(market.price, {
        ...market.indicators,
        ema9: lastValue(emaSeries(closes, 9)),
        ema21: lastValue(emaSeries(closes, 21)),
        stochastic_k: lastValue(stochasticSeries(closedCandles).k),
        volume_ratio: summary.volumeRatio,
      });
      const { direction, confidence } = evaluation;

      const { data: created, error } = await supabase
        .from('ai_signals')
        .insert({
          strategy_id: strategy?.id ?? null,
          symbol,
          direction,
          confidence,
          reasons: evaluation.reasons.join(' '),
          proposed_action:
            direction === 'long'
              ? `دراسة فتح صفقة شراء تجريبية على ${symbol}`
              : direction === 'short'
                ? `دراسة فتح صفقة بيع تجريبية على ${symbol}`
                : 'الابتعاد عن السوق الآن لعدم كفاية الأدلة',
        })
        .select()
        .maybeSingle();
      if (error || !created) throw new Error(error?.message ?? 'تعذر حفظ الإشارة.');

      let decision: AiSignal['risk_engine_decision'] = 'approved';
      let reason = 'داخل حدود المخاطر المسموحة.';
      if (systemState?.kill_switch || systemState?.mode === 'emergency') {
        decision = 'rejected';
        reason = 'مفتاح الإيقاف أو وضع الطوارئ مفعّل.';
      } else if (direction === 'neutral') {
        decision = 'rejected';
        reason = 'الإشارة محايدة أو بيانات المؤشرات غير كافية.';
      } else if (confidence < 60) {
        decision = 'rejected';
        reason = 'الثقة أقل من الحد الأدنى (60%).';
      }

      await supabase
        .from('ai_signals')
        .update({ risk_engine_decision: decision, risk_engine_reason: reason })
        .eq('id', (created as AiSignal).id);
      await logAudit(
        'ai',
        `إشارة تحليلية جديدة على ${symbol} من مؤشرات السوق — قرار محرك المخاطر: ${DECISION_LABEL[decision]}`,
        decision === 'rejected' ? 'info' : 'warning',
      );

      // Auto-copy remains paper-only and now uses the actual market price.
      if (
        decision === 'approved' &&
        direction !== 'neutral' &&
        strategy?.auto_copy &&
        market.price &&
        market.price > 0
      ) {
        const size = Math.min(Number(strategy.take_profit_pct ?? 4) * 25 || 100, 500);
        const [{ data: acc }, { data: openRows }] = await Promise.all([
          supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle(),
          supabase.from('paper_positions').select('quantity').eq('status', 'open'),
        ]);
        const acct = acc as PaperAccount | null;
        const openExposure = (openRows ?? []).reduce(
          (total, row) => total + Number(row.quantity),
          0,
        );
        if (acct && openExposure + size <= acct.balance) {
          const { error: positionError } = await supabase.from('paper_positions').insert({
            symbol,
            side: direction,
            quantity: size,
            entry_price: market.price,
            current_price: market.price,
            pnl: 0,
          });
          if (!positionError) {
            await supabase.from('audit_logs').insert({
              category: 'ai',
              action: `نسخ تلقائي: صفقة تجريبية ${direction === 'long' ? 'شراء' : 'بيع'} ${size}$ على ${symbol} عند سعر ${market.price} بناءً على إشارة معتمدة`,
              severity: 'info',
            });
          }
        }
      }

      load();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر توليد الإشارة من بيانات السوق.');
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
          <p className="text-xs text-slate-500 mt-1">الإشارة تُحسب من SMA وEMA وRSI وMACD وبولينجر وStochastic والحجم على شموع مغلقة، وتقترح فقط — القرار النهائي دائمًا لمحرك المخاطر.</p>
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
