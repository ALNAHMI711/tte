import { useEffect, useRef, useState } from 'react';
import { Bot, Download, RefreshCw, TrendingUp, TrendingDown } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PaperAccount, PaperPosition, RiskLimits } from '../lib/types';
import { fetchMarketData, formatNumber, useSystemState } from '../lib/helpers';
import { calculatePaperPnl, isValidSymbol, normalizeSymbol } from '../lib/trading';
import { calculatePositionSize } from '../lib/strategyEngine';
import { evaluatePaperRisk } from '../lib/riskGates';
import { analyzePaperPositions } from '../lib/paperAnalytics';
import { analyzePaperPortfolioRisk } from '../lib/paperPortfolioRisk';
import {
  MAX_NOTE_LENGTH,
  loadJournalNotes,
  paperPositionsToCsv,
  paperPositionsToJson,
  saveJournalNotes,
  type JournalNotes,
} from '../lib/paperJournal';

export function PaperSection() {
  const [account, setAccount] = useState<PaperAccount | null>(null);
  const [positions, setPositions] = useState<PaperPosition[]>([]);
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [size, setSize] = useState('500');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [riskPct, setRiskPct] = useState('1');
  const [entryPriceInput, setEntryPriceInput] = useState('');
  const [stopPriceInput, setStopPriceInput] = useState('');
  const [stopLossInput, setStopLossInput] = useState('');
  const [takeProfitInput, setTakeProfitInput] = useState('');
  const systemState = useSystemState();
  // Reused for an identical retry so a network timeout cannot open a
  // duplicate position; the RPC returns the original row for the same id.
  const pendingOpenRef = useRef<{ key: string; id: string } | null>(null);
  // Journal notes are local to this browser only (see paperJournal.ts).
  const [journalNotes, setJournalNotes] = useState<JournalNotes>(() =>
    loadJournalNotes(typeof window === 'undefined' ? null : window.localStorage));

  const load = () => {
    supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle().then(({ data }) => data && setAccount(data as PaperAccount));
    supabase.from('paper_positions').select('*').order('opened_at', { ascending: false }).limit(200).then(({ data }) => {
      if (data) setPositions(data as PaperPosition[]);
    });
  };

  useEffect(load, []);

  const openPosition = async () => {
    const normalizedSymbol = normalizeSymbol(symbol);
    const qty = Number(size);
    const stopLoss = stopLossInput.trim() === '' ? null : Number(stopLossInput);
    const takeProfit = takeProfitInput.trim() === '' ? null : Number(takeProfitInput);
    setMessage('');
    setErrorMessage('');
    if (!isValidSymbol(normalizedSymbol)) {
      setErrorMessage('أدخل رمزًا صحيحًا مثل BTCUSDT.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setErrorMessage('أدخل حجمًا أكبر من صفر.');
      return;
    }

    setBusy(true);
    try {
      const [{ data: acc }, { data: positionRows }, { data: limitsRow }, market] =
        await Promise.all([
          supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle(),
          supabase.from('paper_positions').select('*')
            .order('opened_at', { ascending: false }).limit(200),
          supabase.from('risk_limits').select('*').eq('id', 1).maybeSingle(),
          fetchMarketData(normalizedSymbol, '1h'),
        ]);
      const account2 = acc as PaperAccount | null;
      const limits = limitsRow as RiskLimits | null;
      if (!account2) throw new Error('تعذر قراءة الحساب التجريبي.');
      if (!limits) throw new Error('تعذر قراءة حدود المخاطر؛ لن تُفتح صفقة دون بوابات مخاطر.');
      if (!market.price || market.price <= 0) {
        throw new Error(`تعذر جلب السعر الحقيقي للرمز ${normalizedSymbol}.`);
      }

      const rows = (positionRows ?? []) as PaperPosition[];
      const decision = evaluatePaperRisk({
        symbol: normalizedSymbol,
        side,
        notional: qty,
        entryPrice: market.price,
        stopLossPrice: stopLoss,
        takeProfitPrice: takeProfit,
        accountBalance: account2.balance,
        accountEquity: account2.equity,
        openPositions: rows.filter((row) => row.status === 'open'),
        closedPositions: rows.filter((row) => row.status === 'closed'),
        killSwitch: Boolean(systemState?.kill_switch),
        emergencyMode: systemState?.mode === 'emergency',
        limits: {
          max_order_size: limits.max_order_size,
          max_exposure: limits.max_exposure,
          max_daily_loss_pct: limits.max_daily_loss_pct,
          max_weekly_loss_pct: limits.max_weekly_loss_pct ?? 6,
          max_open_positions: limits.max_open_positions ?? 5,
          max_symbol_exposure_pct: limits.max_symbol_exposure_pct ?? 40,
          risk_per_trade_pct: limits.risk_per_trade_pct ?? 1,
          min_reward_risk: limits.min_reward_risk ?? 1.5,
        },
      });
      if (!decision.approved) {
        setErrorMessage(`رفض محرك المخاطر الصفقة: ${decision.reasons.join(' ')}`);
        return;
      }

      const requestKey = [normalizedSymbol, side, qty, market.price, stopLoss, takeProfit].join('|');
      if (pendingOpenRef.current?.key !== requestKey) {
        pendingOpenRef.current = { key: requestKey, id: crypto.randomUUID() };
      }
      const { error } = await supabase.rpc('open_paper_position', {
        p_symbol: normalizedSymbol,
        p_side: side,
        p_quantity: qty,
        p_entry_price: market.price,
        p_client_order_id: pendingOpenRef.current.id,
        p_stop_loss_price: stopLoss,
        p_take_profit_price: takeProfit,
      });
      if (error) {
        throw new Error(
          `${error.message} — تأكد من تطبيق ترحيل الدفتر الذري 20261215000000 في Supabase.`,
        );
      }
      pendingOpenRef.current = null;
      setMessage(
        `فُتحت صفقة تجريبية ${side === 'long' ? 'شراء' : 'بيع'} على ${normalizedSymbol} ` +
        `بحجم ${qty}$ عند سعر ${market.price} عبر الدفتر الذري.` +
        (decision.rewardRisk !== null
          ? ` العائد مقابل المخاطرة: ${decision.rewardRisk.toFixed(2)}.`
          : ''),
      );
      load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'تعذر فتح الصفقة التجريبية.');
    } finally {
      setBusy(false);
    }
  };

  const closePosition = async (p: PaperPosition) => {
    if (p.status !== 'open') return;
    setBusy(true);
    setMessage('');
    setErrorMessage('');
    try {
      const market = await fetchMarketData(p.symbol, '1h');
      if (!market.price || market.price <= 0) {
        throw new Error(`تعذر جلب السعر الحقيقي للرمز ${p.symbol}.`);
      }
      // Atomic close: pnl, balance/equity, ledger and audit move together
      // in the database; a retry of an already-closed position is a no-op.
      const { data, error } = await supabase.rpc('close_paper_position', {
        p_position_id: p.id,
        p_exit_price: market.price,
        p_client_order_id: `close-${p.id}`,
      });
      if (error) {
        throw new Error(
          `${error.message} — تأكد من تطبيق ترحيل الدفتر الذري 20261215000000 في Supabase.`,
        );
      }
      const closed = data as PaperPosition | null;
      const pnl = closed?.pnl ?? calculatePaperPnl(p.side, p.quantity, p.entry_price, market.price);
      setMessage(
        `أُغلقت صفقة ${p.symbol} عند سعر ${market.price} بنتيجة ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}$.`,
      );
      load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'تعذر إغلاق الصفقة التجريبية.');
    } finally {
      setBusy(false);
    }
  };
  const refreshOpenPositions = async () => {
    const open = positions.filter((position) => position.status === 'open');
    if (!account || open.length === 0) {
      setMessage('لا توجد صفقات مفتوحة لتحديث أسعارها.');
      return;
    }
    setRefreshing(true);
    setMessage('');
    setErrorMessage('');
    try {
      const symbols = [...new Set(open.map((position) => position.symbol))];
      const prices = new Map<string, number>();
      await Promise.all(symbols.map(async (item) => {
        const market = await fetchMarketData(item, '1h');
        if (!market.price || market.price <= 0) throw new Error(`تعذر جلب سعر ${item}.`);
        prices.set(item, market.price);
      }));

      let openPnl = 0;
      for (const position of open) {
        const price = prices.get(position.symbol)!;
        const positionPnl = calculatePaperPnl(position.side, position.quantity, position.entry_price, price);
        openPnl += positionPnl;
        const { error } = await supabase
          .from('paper_positions')
          .update({ current_price: price, pnl: positionPnl })
          .eq('id', position.id)
          .eq('status', 'open');
        if (error) throw new Error(error.message);
      }
      const { error: accountError } = await supabase
        .from('paper_accounts')
        .update({ equity: account.balance + openPnl, updated_at: new Date().toISOString() })
        .eq('id', 1);
      if (accountError) throw new Error(accountError.message);
      setMessage(`تم تحديث ${open.length} صفقة مفتوحة. الربح/الخسارة غير المحققة: ${openPnl >= 0 ? '+' : ''}${openPnl.toFixed(2)}$.`);
      load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'تعذر تحديث أسعار الصفقات المفتوحة.');
    } finally {
      setRefreshing(false);
    }
  };

  const reset = async () => {
    if (!confirm('إعادة تعيين الحساب التجريبي إلى 100,000$؟ ستُحذف الصفقات المفتوحة ويبقى سجل الدفتر.')) return;
    setBusy(true);
    setMessage('');
    setErrorMessage('');
    try {
      const { error } = await supabase.rpc('reset_paper_account');
      if (error) {
        throw new Error(
          `${error.message} — تأكد من تطبيق ترحيل الدفتر الذري 20261215000000 في Supabase.`,
        );
      }
      setMessage('أُعيد تعيين الحساب التجريبي عبر الدفتر الذري.');
      load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'تعذر إعادة تعيين الحساب التجريبي.');
    } finally {
      setBusy(false);
    }
  };

  const updateJournalNote = (positionId: string, note: string) => {
    setJournalNotes((prev) => {
      const next = { ...prev };
      if (note.trim()) next[positionId] = note.slice(0, MAX_NOTE_LENGTH);
      else delete next[positionId];
      saveJournalNotes(window.localStorage, next);
      return next;
    });
  };

  const exportJournal = (format: 'csv' | 'json') => {
    const content = format === 'csv'
      ? paperPositionsToCsv(positions, journalNotes)
      : paperPositionsToJson(positions, journalNotes);
    const blob = new Blob([content], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `tte-paper-journal.${format}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setMessage(`صُدّرت يوميات Paper بصيغة ${format.toUpperCase()} (${positions.length} صفقة).`);
  };

  const openPositions = positions.filter((p) => p.status === 'open');
  const closedPositions = positions.filter((p) => p.status === 'closed');
  const pnl = account ? account.equity - account.starting_balance : 0;
  const openExposure = openPositions.reduce((sum, position) => sum + position.quantity, 0);
  const availableBalance = account ? Math.max(0, account.balance - openExposure) : 0;
  const unrealizedPnl = openPositions.reduce((sum, position) => sum + position.pnl, 0);
  const realizedPnl = closedPositions.reduce((sum, position) => sum + position.pnl, 0);
  const closedWinRate = closedPositions.length
    ? (closedPositions.filter((position) => position.pnl > 0).length / closedPositions.length) * 100
    : null;
  const analytics = analyzePaperPositions(positions, account?.starting_balance ?? 0);
  const portfolioRisk = analyzePaperPortfolioRisk(positions, account?.equity ?? 0);
  const equityValues = analytics.equityCurve.map((point) => point.equity);
  const equityMin = equityValues.length ? Math.min(...equityValues) : 0;
  const equityMax = equityValues.length ? Math.max(...equityValues) : 1;
  const equityPoints = equityValues.map((value, index) => {
    const x = equityValues.length > 1 ? (index / (equityValues.length - 1)) * 100 : 50;
    const y = 34 - ((value - equityMin) / ((equityMax - equityMin) || 1)) * 30;
    return `${x},${y}`;
  }).join(' ');
  const positionSize = calculatePositionSize(
    account?.balance ?? 0,
    Number(riskPct),
    Number(entryPriceInput),
    Number(stopPriceInput),
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="card">
          <p className="label">الرصيد</p>
          <p className="text-2xl font-bold">{formatNumber(account?.balance ?? null)} $</p>
        </div>
        <div className="card">
          <p className="label">صافي القيمة</p>
          <p className="text-2xl font-bold">{formatNumber(account?.equity ?? null)} $</p>
        </div>
        <div className="card">
          <p className="label">الربح / الخسارة</p>
          <p className={`text-2xl font-bold flex items-center gap-1 ${pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {pnl >= 0 ? <TrendingUp size={20} /> : <TrendingDown size={20} />}
            {formatNumber(pnl)} $
          </p>
        </div>
        <div className="card">
          <p className="label">صفقات مفتوحة</p>
          <p className="text-2xl font-bold">{openPositions.length}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center text-xs">
        <div className="card"><p className="label">التعرض المفتوح</p><p className="text-lg font-bold">{formatNumber(openExposure)} $</p></div>
        <div className="card"><p className="label">المتاح لصفقات جديدة</p><p className="text-lg font-bold">{formatNumber(availableBalance)} $</p></div>
        <div className="card"><p className="label">غير محقق / محقق</p><p className="text-lg font-bold">{formatNumber(unrealizedPnl)} / {formatNumber(realizedPnl)} $</p></div>
        <div className="card"><p className="label">نسبة فوز الصفقات المغلقة</p><p className="text-lg font-bold">{closedWinRate === null ? '—' : `${formatNumber(closedWinRate, 1)}%`}</p></div>
      </div>

      {message && <p className="rounded-xl border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300" role="status">{message}</p>}
      {errorMessage && <p className="rounded-xl border border-red-600/30 bg-red-500/10 px-3 py-2 text-sm text-red-300" role="alert">{errorMessage}</p>}

      <div className="card">
        <h3 className="font-bold mb-2">تحليلات الأداء التجريبي</h3>
        {analytics.closedTrades === 0 ? (
          <p className="text-sm text-slate-500">لا صفقات مغلقة بعد. ستظهر هنا منحنى رأس المال وعامل الربح والتراجع وسلاسل الفوز والخسارة بعد إغلاق أول صفقة.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs">
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">صفقات مغلقة / فوز</p>
                <p className="font-bold">{analytics.closedTrades} / {analytics.winRatePct ?? '—'}%</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">عامل الربح / التوقع</p>
                <p className="font-bold">{analytics.profitFactor ?? '—'} / {formatNumber(analytics.expectancy)} $</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">متوسط الربح / الخسارة</p>
                <p className="font-bold">{formatNumber(analytics.averageWin)} / {formatNumber(analytics.averageLoss)} $</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">أفضل / أسوأ صفقة</p>
                <p className="font-bold">{formatNumber(analytics.bestTradePnl)} / {formatNumber(analytics.worstTradePnl)} $</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">أقصى تراجع محقق</p>
                <p className="font-bold">{formatNumber(analytics.maxDrawdown)} $ ({formatNumber(analytics.maxDrawdownPct)}%)</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">عائد على الرصيد الابتدائي</p>
                <p className={`font-bold ${(analytics.returnOnStartingPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatNumber(analytics.returnOnStartingPct)}%</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">أطول سلسلة فوز / خسارة</p>
                <p className="font-bold">{analytics.longestWinStreak} / {analytics.longestLossStreak}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">السلسلة الحالية</p>
                <p className="font-bold">
                  {analytics.currentStreak.kind === 'win' ? `فوز × ${analytics.currentStreak.length}` :
                   analytics.currentStreak.kind === 'loss' ? `خسارة × ${analytics.currentStreak.length}` : '—'}
                </p>
              </div>
            </div>
            {equityValues.length > 1 && (
              <div className="mt-4">
                <p className="text-[11px] text-slate-500 mb-1">منحنى رأس المال المحقق (بعد كل صفقة مغلقة)</p>
                <svg viewBox="0 0 100 36" className="h-20 w-full rounded-xl bg-dark-950/60" role="img"
                  aria-label={`منحنى رأس المال التجريبي من ${equityValues[0]} إلى ${equityValues[equityValues.length - 1]} دولار`}>
                  <polyline points={equityPoints} fill="none"
                    stroke={equityValues[equityValues.length - 1] >= equityValues[0] ? '#10b981' : '#ef4444'}
                    strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
            )}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs text-center">
                <thead>
                  <tr className="text-slate-500">
                    <th className="p-1 text-right">الرمز</th><th className="p-1">صفقات</th>
                    <th className="p-1">فوز %</th><th className="p-1">إجمالي الربح/الخسارة</th><th className="p-1">توقع الصفقة</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.bySymbol.map((row) => (
                    <tr key={row.symbol} className="border-t border-dark-700">
                      <td className="p-1 text-right font-bold">{row.symbol}</td>
                      <td className="p-1">{row.trades}</td>
                      <td className="p-1">{formatNumber(row.winRatePct, 1)}</td>
                      <td className={`p-1 font-bold ${row.totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatNumber(row.totalPnl)} $</td>
                      <td className="p-1">{formatNumber(row.expectancy)} $</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-slate-600 mt-2">
                Long: {analytics.bySide.long.trades} صفقة ({formatNumber(analytics.bySide.long.totalPnl)} $) ·
                Short: {analytics.bySide.short.trades} صفقة ({formatNumber(analytics.bySide.short.totalPnl)} $).
                أداء تجريبي تاريخي، لا يضمن أي نتيجة مستقبلية.
              </p>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3 className="font-bold mb-2">مخاطر المحفظة التجريبية المفتوحة</h3>
        {portfolioRisk.openPositions === 0 ? (
          <p className="text-sm text-slate-500">لا صفقات مفتوحة. ستظهر هنا التعرض والتركيز والخسارة المخططة عند الوقوف بعد فتح أول صفقة.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs">
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">التعرض الإجمالي</p>
                <p className="font-bold">{formatNumber(portfolioRisk.grossExposure)} $ ({formatNumber(portfolioRisk.grossExposurePct)}%)</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">صافي الاتجاه (Long − Short)</p>
                <p className="font-bold">{formatNumber(portfolioRisk.netExposure)} $ ({formatNumber(portfolioRisk.netExposurePct)}%)</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">أكبر تركيز</p>
                <p className="font-bold">{portfolioRisk.largestSymbol} · {formatNumber(portfolioRisk.largestSharePct, 1)}%</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">مؤشر التركيز HHI / رموز فعّالة</p>
                <p className="font-bold">{portfolioRisk.concentrationHhi ?? '—'} / {formatNumber(portfolioRisk.effectiveSymbols, 1)}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">خسارة مخططة عند كل الوقوف</p>
                <p className="font-bold text-red-400">{formatNumber(portfolioRisk.plannedLossAtStops)} $ ({formatNumber(portfolioRisk.plannedLossPct)}%)</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">ربح مخطط عند كل الأهداف</p>
                <p className="font-bold text-emerald-400">{formatNumber(portfolioRisk.plannedGainAtTargets)} $</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">عائد/مخاطرة إجمالي مخطط</p>
                <p className="font-bold">{formatNumber(portfolioRisk.aggregateRewardRisk)}</p>
              </div>
              <div className="bg-dark-800 rounded-xl p-3">
                <p className="text-slate-500 mb-1">تغطية وقف الخسارة</p>
                <p className="font-bold">{portfolioRisk.positionsWithStop} من {portfolioRisk.openPositions} صفقة</p>
              </div>
            </div>
            {portfolioRisk.warnings.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-amber-300" role="alert">
                {portfolioRisk.warnings.map((warning) => <li key={warning}>⚠ {warning}</li>)}
              </ul>
            )}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs text-center">
                <thead>
                  <tr className="text-slate-500">
                    <th className="p-1 text-right">الرمز</th><th className="p-1">صفقات</th>
                    <th className="p-1">التعرض</th><th className="p-1">الحصة %</th>
                    <th className="p-1">Long / Short</th><th className="p-1">غير محقق</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolioRisk.bySymbol.map((row) => (
                    <tr key={row.symbol} className="border-t border-dark-700">
                      <td className="p-1 text-right font-bold">{row.symbol}</td>
                      <td className="p-1">{row.positions}</td>
                      <td className="p-1">{formatNumber(row.exposure)} $</td>
                      <td className="p-1">{formatNumber(row.sharePct, 1)}</td>
                      <td className="p-1">{formatNumber(row.longExposure)} / {formatNumber(row.shortExposure)} $</td>
                      <td className={`p-1 font-bold ${row.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatNumber(row.unrealizedPnl)} $</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-slate-600 mt-2">
                الخسارة/الربح المخططان محسوبان من سعر الدخول إلى الوقف/الهدف المسجلين قبل الرسوم والانزلاق،
                ولا يشملان الصفقات بلا وقف أو هدف. وصف للوضع الحالي فقط، لا توصية ولا ضمان.
              </p>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3 className="font-bold mb-2">حاسبة حجم الصفقة بالمخاطرة</h3>
        <p className="text-xs text-slate-500 mb-4">تحسب الحجم من المسافة إلى وقف الخسارة. مثال: مخاطرة 1% من الحساب تعني أن ضرب الوقف يخسر نحو 1% قبل الرسوم والانزلاق.</p>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="label" htmlFor="paper-risk-pct">المخاطرة من الحساب %</label>
            <input id="paper-risk-pct" className="input" type="number" min="0.01" max="10" step="0.1" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="paper-entry-price">سعر الدخول المخطط</label>
            <input id="paper-entry-price" className="input" type="number" min="0" step="any" value={entryPriceInput} onChange={(e) => setEntryPriceInput(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="paper-stop-price">سعر وقف الخسارة</label>
            <input id="paper-stop-price" className="input" type="number" min="0" step="any" value={stopPriceInput} onChange={(e) => setStopPriceInput(e.target.value)} />
          </div>
          <button
            type="button"
            className="btn-ghost"
            disabled={positionSize.errors.length > 0}
            onClick={() => setSize(String(Math.round(positionSize.notional * 100) / 100))}
          >
            استخدام الحجم المحسوب
          </button>
        </div>
        {positionSize.errors.length === 0 ? (
          <p className="text-sm text-slate-300 mt-3">
            مبلغ المخاطرة <b>{formatNumber(positionSize.riskAmount)} $</b> · الكمية <b dir="ltr">{positionSize.quantity}</b> ·
            الحجم الاسمي <b>{formatNumber(positionSize.notional)} $</b> · مسافة الوقف <b>{formatNumber(positionSize.stopDistancePct, 3)}%</b>
            {positionSize.notional > availableBalance && <span className="text-amber-300"> — الحجم أكبر من المتاح حاليًا، خفّض المخاطرة أو أغلق تعرضًا قائمًا.</span>}
          </p>
        ) : (
          <p className="text-xs text-slate-500 mt-3">أدخل سعر الدخول والوقف لعرض الحجم الآمن نسبيًا.</p>
        )}
      </div>

      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Bot size={18} className="text-emerald-400" /> فتح صفقة تجريبية</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="label" htmlFor="paper-symbol">الرمز</label>
            <input id="paper-symbol" className="input" dir="ltr" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
          </div>
          <div>
            <label className="label" htmlFor="paper-side">الاتجاه</label>
            <select id="paper-side" className="input" value={side} onChange={(e) => setSide(e.target.value as 'long' | 'short')}>
              <option value="long">شراء (Long)</option>
              <option value="short">بيع (Short)</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="paper-size">الحجم ($)</label>
            <input id="paper-size" className="input" type="number" min="0" step="any" value={size} onChange={(e) => setSize(e.target.value)} />
          </div>
          <button className="btn-primary" onClick={openPosition} disabled={busy}>{busy ? "جارٍ جلب السعر…" : "فتح الصفقة"}</button>
          <div>
            <label className="label" htmlFor="paper-stop-loss">وقف الخسارة (اختياري)</label>
            <input id="paper-stop-loss" className="input" type="number" min="0" step="any" value={stopLossInput} onChange={(e) => setStopLossInput(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="paper-take-profit">جني الربح (اختياري)</label>
            <input id="paper-take-profit" className="input" type="number" min="0" step="any" value={takeProfitInput} onChange={(e) => setTakeProfitInput(e.target.value)} />
          </div>
          <p className="text-[11px] text-slate-500 md:col-span-2">
            عند إدخال الوقف والهدف يتحقق محرك المخاطر من مخاطرة الصفقة والعائد مقابل المخاطرة قبل الفتح، وتُعاد البوابات نفسها داخل قاعدة البيانات.
          </p>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold">الصفقات</h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost text-xs" onClick={() => exportJournal('csv')} disabled={positions.length === 0}>
              <Download size={14} aria-hidden="true" /> تصدير CSV
            </button>
            <button type="button" className="btn-ghost text-xs" onClick={() => exportJournal('json')} disabled={positions.length === 0}>
              <Download size={14} aria-hidden="true" /> تصدير JSON
            </button>
            <button type="button" className="btn-ghost text-xs" onClick={refreshOpenPositions} disabled={refreshing || openPositions.length === 0}>
              <RefreshCw size={14} aria-hidden="true" />
              {refreshing ? 'جارٍ التحديث…' : 'تحديث الأسعار'}
            </button>
            <button type="button" className="btn-ghost text-xs" onClick={reset}>إعادة تعيين الحساب</button>
          </div>
        </div>
        {positions.length === 0 ? (
          <p className="text-sm text-slate-500">لا صفقات بعد.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-dark-700">
                <th className="text-right pb-2 px-2">الرمز</th>
                <th className="text-right pb-2 px-2">الاتجاه</th>
                <th className="text-right pb-2 px-2">الحجم</th>
                <th className="text-right pb-2 px-2">الدخول</th>
                <th className="text-right pb-2 px-2">السعر الحالي</th>
                <th className="text-right pb-2 px-2">العائد %</th>
                <th className="text-right pb-2 px-2">الربح/الخسارة</th>
                <th className="text-right pb-2 px-2">الحالة</th>
                <th className="text-right pb-2 px-2">ملاحظة اليوميات (محلية)</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {[...openPositions, ...closedPositions.slice(0, 30)].map((p) => (
                <tr key={p.id} className={`border-b border-dark-800 last:border-0 ${p.status === 'closed' ? 'opacity-50' : ''}`}>
                  <td className="py-2 px-2 font-bold">{p.symbol}</td>
                  <td className={`py-2 px-2 font-semibold ${p.side === 'long' ? 'text-emerald-400' : 'text-red-400'}`}>{p.side === 'long' ? 'Long' : 'Short'}</td>
                  <td className="py-2 px-2">{formatNumber(p.quantity)} $</td>
                  <td className="py-2 px-2">{formatNumber(p.entry_price)}</td>
                  <td className="py-2 px-2">{formatNumber(p.current_price)}</td>
                  <td className={`py-2 px-2 font-semibold ${p.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{p.quantity > 0 ? `${formatNumber((p.pnl / p.quantity) * 100)}%` : '—'}</td>
                  <td className={`py-2 px-2 font-bold ${p.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{p.pnl >= 0 ? '+' : ''}{formatNumber(p.pnl)} $</td>
                  <td className="py-2 px-2">
                    <span className={`badge ${p.status === 'open' ? 'bg-sky-500/15 text-sky-400' : 'bg-slate-500/15 text-slate-400'}`}>
                      {p.status === 'open' ? 'مفتوحة' : 'مغلقة'}
                    </span>
                  </td>
                  <td className="py-2 px-2 min-w-44">
                    <input
                      aria-label={`ملاحظة يوميات صفقة ${p.symbol}`}
                      className="input text-xs"
                      maxLength={MAX_NOTE_LENGTH}
                      placeholder="سبب الدخول/الخروج…"
                      value={journalNotes[p.id] ?? ''}
                      onChange={(e) => updateJournalNote(p.id, e.target.value)}
                    />
                  </td>
                  <td className="py-2 px-2">
                    {p.status === 'open' && (
                      <button className="text-xs text-emerald-400 hover:underline" onClick={() => closePosition(p)} disabled={busy}>إغلاق</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-[11px] text-slate-600 mt-3">
          ملاحظات اليوميات محفوظة في هذا المتصفح فقط ولا تُزامَن مع Supabase؛ لا تكتب فيها أسرارًا.
          التصدير يشمل الصفقات المحمّلة وملاحظاتها، مع حماية خلايا CSV من صيغ جداول البيانات.
        </p>
      </div>
    </div>
  );
}
