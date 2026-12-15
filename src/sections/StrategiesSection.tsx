import { useEffect, useState } from 'react';
import { FlaskConical, Plus, CheckCircle2, Copy } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Strategy } from '../lib/types';
import { fetchMarketData, formatNumber, logAudit, raiseAlert } from '../lib/helpers';
import {
  STRATEGY_PRESETS,
  periodsPerYearForTimeframe,
  runStrategyBacktest,
  type StrategyKind,
} from '../lib/strategyEngine';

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

function EquitySparkline({ values }: { values?: number[] }) {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * 100;
    const y = 34 - ((value - min) / span) * 30;
    return `${x},${y}`;
  }).join(' ');
  const positive = values[values.length - 1] >= values[0];
  return (
    <div className="mt-3">
      <p className="text-[11px] text-slate-500 mb-1">منحنى رأس المال في الاختبار التاريخي</p>
      <svg viewBox="0 0 100 36" className="h-16 w-full rounded-xl bg-dark-950/60" role="img" aria-label={`منحنى رأس المال من ${values[0]} إلى ${values[values.length - 1]}`}>
        <polyline points={points} fill="none" stroke={positive ? '#10b981' : '#ef4444'} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function StrategiesSection() {
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [name, setName] = useState('');
  const [entryRules, setEntryRules] = useState('');
  const [exitRules, setExitRules] = useState('');
  const [stopLoss, setStopLoss] = useState('2');
  const [takeProfit, setTakeProfit] = useState('4');
  const [trailingStop, setTrailingStop] = useState('1');
  const [busy, setBusy] = useState(false);
  const [strategyKind, setStrategyKind] = useState<StrategyKind>('sma_cross');
  const [backtestSymbol, setBacktestSymbol] = useState('BTCUSDT');
  const [backtestTimeframe, setBacktestTimeframe] = useState('1h');
  const [fastPeriod, setFastPeriod] = useState('20');
  const [slowPeriod, setSlowPeriod] = useState('50');
  const [feePct, setFeePct] = useState('0.1');
  const [slippagePct, setSlippagePct] = useState('0.02');
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const load = () => {
    supabase.from('strategies').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) setStrategies(data as Strategy[]);
    });
  };

  useEffect(load, []);

  const applyPreset = (kind: StrategyKind) => {
    const preset = STRATEGY_PRESETS.find((item) => item.kind === kind);
    if (!preset) return;
    setStrategyKind(kind);
    setName(preset.name);
    setEntryRules(preset.entryRules);
    setExitRules(preset.exitRules);
    setStopLoss(String(preset.stopLossPct));
    setTakeProfit(String(preset.takeProfitPct));
    setTrailingStop(String(preset.trailingStopPct));
    setFastPeriod(String(preset.fastPeriod));
    setSlowPeriod(String(preset.slowPeriod));
    setMessage(`تم تحميل قالب «${preset.name}». راجعه ثم أضف الاستراتيجية أو شغّل الاختبار.`);
    setErrorMessage('');
  };

  const addStrategy = async () => {
    if (!name.trim()) return;
    const numeric = [stopLoss, takeProfit, trailingStop].map(Number);
    if (numeric.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
      setErrorMessage('أدخل نسب وقف الخسارة وجني الربح والوقف المتتبع بين 0 و100.'); return;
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
    if (error) { setErrorMessage('تعذر إضافة الاستراتيجية: ' + error.message); return; }
    await logAudit('strategies', `تم إنشاء استراتيجية جديدة: ${name.trim()}`);
    setName(''); setEntryRules(''); setExitRules(''); setTrailingStop('1'); setErrorMessage(''); setMessage('تمت إضافة الاستراتيجية كمسودة. شغّل Backtest قبل أي ترقية.');
    load();
  };

  const runBacktest = async (s: Strategy) => {
    const symbol = backtestSymbol.trim().toUpperCase();
    const fast = Number(fastPeriod);
    const slow = Number(slowPeriod);
    const fee = Number(feePct);
    const slippage = Number(slippagePct);
    if (!/^[A-Z0-9]{5,20}$/.test(symbol)) {
      setErrorMessage('أدخل رمز اختبار صحيحًا مثل BTCUSDT.');
      return;
    }
    if (![fast, slow].every((value) => Number.isInteger(value) && value >= 2 && value <= 500)) {
      setErrorMessage('فترتا المؤشر يجب أن تكونا عددين صحيحين بين 2 و500.');
      return;
    }
    if (![fee, slippage].every((value) => Number.isFinite(value) && value >= 0 && value <= 5)) {
      setErrorMessage('الرسوم والانزلاق يجب أن يكونا بين صفر و5%.');
      return;
    }

    setBusy(true);
    setMessage('');
    setErrorMessage('');
    const { error: statusError } = await supabase
      .from('strategies')
      .update({ status: 'backtesting' })
      .eq('id', s.id);
    if (statusError) {
      setBusy(false);
      setErrorMessage('تعذر بدء الاختبار التاريخي: ' + statusError.message);
      return;
    }
    load();

    try {
      const market = await fetchMarketData(symbol, backtestTimeframe, 500);
      // Binance's final kline is still forming; a backtest must use closed
      // candles only so the result does not change as the candle develops.
      const candles = (market.klines ?? []).slice(0, -1);
      if (candles.length < 60) {
        throw new Error('لا توجد شموع مغلقة كافية لإجراء اختبار تاريخي موثوق.');
      }

      const result = runStrategyBacktest(candles, {
        kind: strategyKind,
        fastPeriod: fast,
        slowPeriod: slow,
        stopLossPct: s.stop_loss_pct,
        takeProfitPct: s.take_profit_pct,
        trailingStopPct: s.trailing_stop_pct,
        feePct: fee,
        slippagePct: slippage,
        periodsPerYear: periodsPerYearForTimeframe(backtestTimeframe),
      });
      const equitySample = result.equity_curve.filter((_, index) => (
        index % Math.max(1, Math.ceil(result.equity_curve.length / 120)) === 0 ||
        index === result.equity_curve.length - 1
      ));
      const results = {
        ...result,
        equity_curve: equitySample,
        trades: result.trades.slice(-50),
        data_points: candles.length,
        symbol,
        timeframe: backtestTimeframe,
      };

      const { error } = await supabase
        .from('strategies')
        .update({ status: 'paper', backtest_results: results })
        .eq('id', s.id);
      if (error) throw new Error(error.message);

      await logAudit(
        'strategies',
        `انتهى Backtest للاستراتيجية ${s.name} (${strategyKind}) على ${symbol} (${backtestTimeframe}): ${result.total_trades} صفقة، عائد ${result.total_return_pct}%، تراجع أقصى ${result.max_drawdown_pct}%`,
        'info',
      );
      await raiseAlert(
        'نتيجة Backtest',
        `الاستراتيجية «${s.name}» أنجزت الاختبار على ${candles.length} شمعة مغلقة؛ العائد ${result.total_return_pct}% مقابل شراء واحتفاظ ${result.buy_hold_return_pct}%.`,
        'info',
      );
      setMessage(`اكتمل Backtest على ${candles.length} شمعة مغلقة: ${result.total_trades} صفقة، عائد ${result.total_return_pct}%، أقصى تراجع ${result.max_drawdown_pct}%. النتيجة تاريخية ولا تضمن المستقبل.`);
    } catch (error) {
      await supabase.from('strategies').update({ status: 'draft' }).eq('id', s.id);
      setErrorMessage(error instanceof Error ? error.message : 'تعذر إكمال الاختبار التاريخي.');
    } finally {
      setBusy(false);
      load();
    }
  };
  const advance = async (s: Strategy) => {
    const next = NEXT_STATUS[s.status];
    if (!next) return;
    if (next === 'production' && !s.approved) {
      setErrorMessage('لا يمكن النشر إلى الإنتاج قبل موافقة إدارية صريحة.'); return;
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
      setErrorMessage('النسخ التلقائي يتطلب استراتيجية معتمدة إداريًا واجتازت اختباراتها.'); return;
    }
    if (turningOn && s.status !== 'paper' && s.status !== 'production') {
      setErrorMessage('النسخ التلقائي متاح فقط للاستراتيجيات في مرحلة Paper Trading أو الإنتاج.'); return;
    }
    await supabase.from('strategies').update({ auto_copy: turningOn }).eq('id', s.id);
    await logAudit('strategies', `${turningOn ? 'تفعيل' : 'تعطيل'} النسخ التلقائي للاستراتيجية ${s.name}`, turningOn ? 'critical' : 'warning');
    load();
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Plus size={18} /> استراتيجية جديدة</h3>
        <div className="mb-5 rounded-2xl border border-dark-700 bg-dark-950/40 p-4">
          <h4 className="font-bold text-sm mb-1">قوالب استراتيجيات جاهزة للاختبار</h4>
          <p className="text-xs text-slate-500 mb-3">اختر قالبًا لملء القواعد والفترات، ثم راجعه واختبره على شموع مغلقة قبل Paper Trading.</p>
          <div className="flex flex-wrap gap-2">
            {STRATEGY_PRESETS.map((preset) => (
              <button
                key={preset.kind}
                type="button"
                className={strategyKind === preset.kind ? 'btn-primary text-xs' : 'btn-ghost text-xs'}
                onClick={() => applyPreset(preset.kind)}
                title={preset.description}
                aria-pressed={strategyKind === preset.kind}
              >
                {preset.name}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-3">
            {STRATEGY_PRESETS.find((preset) => preset.kind === strategyKind)?.description}
          </p>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mt-4">
            <div>
              <label className="label" htmlFor="backtest-symbol">رمز الاختبار</label>
              <input id="backtest-symbol" className="input" dir="ltr" value={backtestSymbol} onChange={(e) => setBacktestSymbol(e.target.value.toUpperCase())} />
            </div>
            <div>
              <label className="label" htmlFor="backtest-timeframe">الإطار الزمني</label>
              <select id="backtest-timeframe" className="input" value={backtestTimeframe} onChange={(e) => setBacktestTimeframe(e.target.value)}>
                {['5m', '15m', '1h', '4h', '1d'].map((tf) => <option key={tf} value={tf}>{tf}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="backtest-fast">الفترة السريعة</label>
              <input id="backtest-fast" className="input" type="number" min="2" max="500" step="1" value={fastPeriod} onChange={(e) => setFastPeriod(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="backtest-slow">الفترة البطيئة/الخروج</label>
              <input id="backtest-slow" className="input" type="number" min="2" max="500" step="1" value={slowPeriod} onChange={(e) => setSlowPeriod(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="backtest-fee">الرسوم %</label>
              <input id="backtest-fee" className="input" type="number" min="0" max="5" step="0.01" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="backtest-slippage">الانزلاق %</label>
              <input id="backtest-slippage" className="input" type="number" min="0" max="5" step="0.01" value={slippagePct} onChange={(e) => setSlippagePct(e.target.value)} />
            </div>
          </div>
        </div>
        {message && <p className="mb-4 rounded-xl border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300" role="status">{message}</p>}
        {errorMessage && <p className="mb-4 rounded-xl border border-red-600/30 bg-red-500/10 px-3 py-2 text-sm text-red-300" role="alert">{errorMessage}</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="strategy-name">اسم الاستراتيجية</label>
            <input id="strategy-name" className="input" placeholder="مثال: اختراق الاتجاه" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="strategy-stop-loss">وقف الخسارة %</label>
              <input id="strategy-stop-loss" className="input" type="number" min="0" max="100" step="0.1" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="strategy-take-profit">جني الربح %</label>
              <input id="strategy-take-profit" className="input" type="number" min="0" max="100" step="0.1" value={takeProfit} onChange={(e) => setTakeProfit(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="strategy-trailing-stop">وقف متتبع %</label>
              <input id="strategy-trailing-stop" className="input" type="number" min="0" max="100" step="0.1" value={trailingStop} onChange={(e) => setTrailingStop(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="strategy-entry-rules">شروط الدخول</label>
            <textarea id="strategy-entry-rules" className="input h-20" placeholder="مثال: تقاطع RSI 30 صعودًا مع حجم أعلى المتوسط" value={entryRules} onChange={(e) => setEntryRules(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="strategy-exit-rules">شروط الخروج</label>
            <textarea id="strategy-exit-rules" className="input h-20" placeholder="مثال: إغلاق تحت المتوسط المتحرك 50" value={exitRules} onChange={(e) => setExitRules(e.target.value)} />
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
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">شراء واحتفاظ</p>
                <p className="font-bold">{s.backtest_results?.buy_hold_return_pct != null ? `${s.backtest_results.buy_hold_return_pct} %` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">عدد الصفقات / عامل الربح</p>
                <p className="font-bold">{s.backtest_results ? `${s.backtest_results.total_trades} / ${s.backtest_results.profit_factor}` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">التوقع لكل صفقة</p>
                <p className="font-bold">{s.backtest_results?.expectancy_pct != null ? `${s.backtest_results.expectancy_pct} %` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">متوسط الربح / الخسارة</p>
                <p className="font-bold">{s.backtest_results?.average_win_pct != null ? `${s.backtest_results.average_win_pct}% / ${s.backtest_results.average_loss_pct}%` : '—'}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">التعرض / Sharpe</p>
                <p className="font-bold">{s.backtest_results?.exposure_pct != null ? `${s.backtest_results.exposure_pct}% / ${s.backtest_results.sharpe_ratio ?? '—'}` : '—'}</p>
              </div>
            </div>
            <EquitySparkline values={s.backtest_results?.equity_curve} />
            {s.backtest_results?.trades && s.backtest_results.trades.length > 0 && (
              <details className="mt-3 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-300">آخر صفقات الاختبار التاريخي</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-center">
                    <thead><tr className="text-slate-500"><th className="p-1">دخول</th><th className="p-1">خروج</th><th className="p-1">العائد</th><th className="p-1">سبب الخروج</th></tr></thead>
                    <tbody>
                      {s.backtest_results.trades.slice(-10).map((trade, index) => (
                        <tr key={`${trade.entryIndex}-${trade.exitIndex}-${index}`} className="border-t border-dark-700">
                          <td className="p-1">{formatNumber(trade.entryPrice)}</td>
                          <td className="p-1">{formatNumber(trade.exitPrice)}</td>
                          <td className={`p-1 font-bold ${trade.returnPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatNumber(trade.returnPct)}%</td>
                          <td className="p-1">{trade.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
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
