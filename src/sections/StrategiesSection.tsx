import { useEffect, useState } from 'react';
import { FlaskConical, Plus, CheckCircle2, Copy } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Strategy } from '../lib/types';
import { fetchMarketData, formatNumber, logAudit, raiseAlert } from '../lib/helpers';
import { runSmaBacktest } from '../lib/trading';

const STATUS_LABEL: Record<Strategy['status'], string> = {
  draft: 'مسودة',
  backtesting: 'قيد الاختبار',
  paper: 'Paper Trading',
  production: 'في الإنتاج',
  retired: 'متقاعدة',
};

const STATUS_STYLE: Record<Strategy['status'], string> = {
  draft: 'bg-slate-500/15 text-slate-400',
  backtesting: 'bg-sky-500/15 text-sky-400',
  paper: 'bg-amber-500/15 text-amber-400',
  production: 'bg-emerald-500/15 text-emerald-400',
  retired: 'bg-red-500/15 text-red-400',
};

const NEXT_STATUS: Record<Strategy['status'], Strategy['status'] | null> = {
  draft: 'backtesting',
  backtesting: 'paper',
  paper: 'production',
  production: 'retired',
  retired: null,
};

export function StrategiesSection() {
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [name, setName] = useState('');
  const [entryRules, setEntryRules] = useState('');
  const [exitRules, setExitRules] = useState('');
  const [stopLoss, setStopLoss] = useState('2');
  const [takeProfit, setTakeProfit] = useState('4');
  const [trailingStop, setTrailingStop] = useState('1');
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('strategies').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) setStrategies(data as Strategy[]);
    });
  };

  useEffect(load, []);

  const addStrategy = async () => {
    if (!name.trim()) return;
    const numeric = [stopLoss, takeProfit, trailingStop].map(Number);
    if (numeric.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
      return alert('أدخل نسب وقف الخسارة وجني الربح والوقف المتتبع بين 0 و100.');
    }
    setBusy(true);
    const { error } = await supabase.from('strategies').insert({
      name: name.trim(),
      entry_rules: entryRules.trim() || null,
      exit_rules: exitRules.trim() || null,
      stop_loss_pct: Number(stopLoss) || null,
      take_profit_pct: Number(takeProfit) || null,
      trailing_stop_pct: Number(trailingStop) || null,
    });
    setBusy(false);
    if (error) return alert('تعذر إضافة الاستراتيجية: ' + error.message);
    await logAudit('strategies', `تم إنشاء استراتيجية جديدة: ${name.trim()}`);
    setName(''); setEntryRules(''); setExitRules(''); setTrailingStop('1');
    load();
  };

  const runBacktest = async (s: Strategy) => {
    setBusy(true);
    const { error: statusError } = await supabase
      .from('strategies')
      .update({ status: 'backtesting' })
      .eq('id', s.id);
    if (statusError) {
      setBusy(false);
      return alert('تعذر بدء الاختبار التاريخي: ' + statusError.message);
    }
    load();

    try {
      const { data: marketRows } = await supabase
        .from('markets')
        .select('symbol, timeframe')
        .eq('enabled', true)
        .limit(1);
      const symbol = marketRows?.[0]?.symbol ?? 'BTCUSDT';
      const timeframe = marketRows?.[0]?.timeframe ?? '1h';
      const market = await fetchMarketData(symbol, timeframe, 500);
      // Binance's final kline is still forming; a backtest must use closed
      // candles only so the result does not change as the candle develops.
      const closes = (market.klines ?? []).slice(0, -1).map((candle) => candle.close);
      if (closes.length < 60) {
        throw new Error('لا توجد شموع مغلقة كافية لإجراء اختبار تاريخي موثوق.');
      }

      const result = runSmaBacktest(closes, {
        stopLossPct: s.stop_loss_pct,
        takeProfitPct: s.take_profit_pct,
        feePct: 0.1,
      });
      const results = {
        ...result,
        data_points: closes.length,
        symbol,
        timeframe,
      };

      const { error } = await supabase
        .from('strategies')
        .update({ status: 'paper', backtest_results: results })
        .eq('id', s.id);
      if (error) throw new Error(error.message);

      await logAudit(
        'strategies',
        `انتهى Backtest حقيقي للاستراتيجية ${s.name} على ${symbol} (${timeframe}): ${result.total_trades} صفقة، عائد ${result.total_return_pct}%`,
        'info',
      );
      await raiseAlert(
        'نتيجة Backtest',
        `الاستراتيجية «${s.name}» أنجزت الاختبار على ${closes.length} شمعة مغلقة؛ العائد ${result.total_return_pct}% ونسبة الصفقات الرابحة ${result.win_rate}%.`,
        'info',
      );
    } catch (error) {
      await supabase.from('strategies').update({ status: 'draft' }).eq('id', s.id);
      alert(error instanceof Error ? error.message : 'تعذر إكمال الاختبار التاريخي.');
    } finally {
      setBusy(false);
      load();
    }
  };
  const advance = async (s: Strategy) => {
    const next = NEXT_STATUS[s.status];
    if (!next) return;
    if (next === 'production' && !s.approved) {
      return alert('لا يمكن النشر إلى الإنتاج قبل موافقة إدارية صريحة.');
    }
    await supabase.from('strategies').update({ status: next }).eq('id', s.id);
    await logAudit('strategies', `تغيير حالة الاستراتيجية ${s.name} إلى ${STATUS_LABEL[next]}`, next === 'production' ? 'critical' : 'warning');
    load();
  };

  const approve = async (s: Strategy) => {
    await supabase.from('strategies').update({ approved: true }).eq('id', s.id);
    await logAudit('strategies', `موافقة إدارية على الاستراتيجية ${s.name}`, 'critical');
    load();
  };

  const toggleAutoCopy = async (s: Strategy) => {
    const turningOn = !s.auto_copy;
    if (turningOn && !s.approved) {
      return alert('النسخ التلقائي يتطلب استراتيجية معتمدة إداريًا (مُوافق عليها ونجتازت اختباراتها).');
    }
    if (turningOn && s.status !== 'paper' && s.status !== 'production') {
      return alert('النسخ التلقائي متاح فقط للاستراتيجيات في مرحلة Paper Trading أو الإنتاج.');
    }
    await supabase.from('strategies').update({ auto_copy: turningOn }).eq('id', s.id);
    await logAudit('strategies', `${turningOn ? 'تفعيل' : 'تعطيل'} النسخ التلقائي للاستراتيجية ${s.name}`, turningOn ? 'critical' : 'warning');
    load();
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Plus size={18} /> استراتيجية جديدة</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label">اسم الاستراتيجية</label>
            <input className="input" placeholder="مثال: اختراق الاتجاه" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">وقف الخسارة %</label>
              <input className="input" type="number" step="0.1" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} />
            </div>
            <div>
              <label className="label">جني الربح %</label>
              <input className="input" type="number" step="0.1" value={takeProfit} onChange={(e) => setTakeProfit(e.target.value)} />
            </div>
            <div>
              <label className="label">وقف متتبع %</label>
              <input className="input" type="number" step="0.1" value={trailingStop} onChange={(e) => setTrailingStop(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label">شروط الدخول</label>
            <textarea className="input h-20" placeholder="مثال: تقاطع RSI 30 صعودًا مع حجم أعلى المتوسط" value={entryRules} onChange={(e) => setEntryRules(e.target.value)} />
          </div>
          <div>
            <label className="label">شروط الخروج</label>
            <textarea className="input h-20" placeholder="مثال: إغلاق تحت المتوسط المتحرك 50" value={exitRules} onChange={(e) => setExitRules(e.target.value)} />
          </div>
        </div>
        <button className="btn-primary mt-4" onClick={addStrategy} disabled={busy || !name.trim()}>إضافة الاستراتيجية</button>
      </div>

      <div className="space-y-4">
        {strategies.map((s) => (
          <div key={s.id} className="card">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <h4 className="font-bold flex items-center gap-2">
                  <FlaskConical size={16} className="text-emerald-400" />
                  {s.name} <span className="text-xs text-slate-500 font-normal">v{s.version}</span>
                </h4>
                <div className="flex gap-2 mt-2">
                  <span className={`badge ${STATUS_STYLE[s.status]}`}>{STATUS_LABEL[s.status]}</span>
                  {s.approved && <span className="badge bg-emerald-500/15 text-emerald-400"><CheckCircle2 size={12} /> معتمدة إداريًا</span>}
                  {s.auto_copy && <span className="badge bg-sky-500/15 text-sky-400"><Copy size={12} /> نسخ تلقائي</span>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="btn-ghost text-xs" onClick={() => runBacktest(s)} disabled={busy || s.status === 'backtesting'}>
                  تشغيل Backtest
                </button>
                {NEXT_STATUS[s.status] && (
                  <button className="btn-primary text-xs" onClick={() => advance(s)}>
                    ترقية إلى {STATUS_LABEL[NEXT_STATUS[s.status]!]}
                  </button>
                )}
                {!s.approved && s.status === 'paper' && (
                  <button className="btn-ghost text-xs" onClick={() => approve(s)}>منح الموافقة</button>
                )}
                {(s.status === 'paper' || s.status === 'production') && s.approved && (
                  <button
                    className={`text-xs ${s.auto_copy ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => toggleAutoCopy(s)}
                  >
                    <Copy size={14} />
                    {s.auto_copy ? 'النسخ التلقائي مُفعّل' : 'تفعيل النسخ التلقائي'}
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs mb-3">
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">وقف الخسارة</p>
                <p className="font-bold">{formatNumber(s.stop_loss_pct)} %</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">جني الربح</p>
                <p className="font-bold">{formatNumber(s.take_profit_pct)} %</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">وقف متتبع</p>
                <p className="font-bold">{s.trailing_stop_pct != null ? `${formatNumber(s.trailing_stop_pct)} %` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">نسبة النجاح</p>
                <p className="font-bold">{s.backtest_results ? `${s.backtest_results.win_rate} %` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">أقصى تراجع</p>
                <p className="font-bold">{s.backtest_results ? `${s.backtest_results.max_drawdown_pct} %` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">عائد الاختبار</p>
                <p className="font-bold">{s.backtest_results?.total_return_pct != null ? `${s.backtest_results.total_return_pct} %` : '—'}</p>
              </div>
            </div>
            {(s.entry_rules || s.exit_rules) && (
              <div className="text-xs text-slate-400 space-y-1">
                {s.entry_rules && <p><span className="text-slate-500 font-semibold">دخول:</span> {s.entry_rules}</p>}
                {s.exit_rules && <p><span className="text-slate-500 font-semibold">خروج:</span> {s.exit_rules}</p>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
