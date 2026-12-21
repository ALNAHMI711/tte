import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, TrendingUp, TrendingDown, Bell, BellOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Market, MarketDataResponse, OrderBookLevel, PriceAlert } from '../lib/types';
import { fetchMarketData, formatDateTime, formatNumber, logAudit } from '../lib/helpers';
import { isValidSymbol, normalizeSymbol } from '../lib/trading';
import { CandleChart } from '../components/CandleChart';
import {
  BinanceLiveStream,
  depthStreamName,
  klineStreamName,
  tickerStreamName,
  tradeStreamName,
  type LiveDepth,
  type LiveStreamStatus,
  type LiveTicker,
  type LiveTrade,
} from '../lib/liveStream';
import { mergeTape, summarizeDepth, summarizeTape } from '../lib/marketMicrostructure';
import {
  applyWatchOrder,
  createLocalAlert,
  evaluateLocalAlerts,
  loadLocalAlerts,
  loadWatchOrder,
  moveWatchSymbol,
  saveLocalAlerts,
  saveWatchOrder,
  type LocalPriceAlert,
} from '../lib/localMarketPrefs';
import { summarizeScreener } from '../lib/marketScreener';
import {
  summarizeTimeframe,
  timeframeAlignment,
  type TimeframeSummary,
} from '../lib/multiTimeframe';

const ProChart = lazy(() => import('../components/ProChart'));
import {
  adxSeries,
  atrSeries,
  detectCandlePattern,
  emaSeries,
  lastValue,
  rocSeries,
  stochasticSeries,
  summarizeCandles,
  vwapSeries,
} from '../lib/indicators';
import {
  cciSeries,
  detectAdvancedPattern,
  donchianSeries,
  fibonacciLevels,
  ichimokuSeries,
  keltnerSeries,
  obvSeries,
  pivotPoints,
  superTrendSeries,
  williamsRSeries,
} from '../lib/advancedIndicators';

const TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];

export function MarketsSection() {
  const [markets, setMarkets] = useState<Market[]>([]);
  const [symbol, setSymbol] = useState('');
  const [timeframe, setTimeframe] = useState('1h');
  const [selected, setSelected] = useState<Market | null>(null);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<MarketDataResponse | null>(null);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<string | null>(null);
  const liveRequestInFlight = useRef(false);
  // Public Binance WebSocket: live tickers for the watchlist plus the
  // selected symbol's forming candle. REST polling stays as fallback.
  const [tickers, setTickers] = useState<Record<string, LiveTicker>>({});
  const [streamStatus, setStreamStatus] = useState<LiveStreamStatus>('closed');
  const [chartMode, setChartMode] = useState<'svg' | 'pro'>('svg');
  const lastKlineAppliedAt = useRef(0);
  // Live partial-book depth + aggregate-trade tape for the selected symbol.
  // Frames are buffered in refs and flushed about once a second so a busy
  // symbol cannot re-render the whole panel on every 100ms depth frame.
  const [liveDepth, setLiveDepth] = useState<LiveDepth | null>(null);
  const [tape, setTape] = useState<LiveTrade[]>([]);
  const depthBufferRef = useRef<LiveDepth | null>(null);
  const tapeBufferRef = useRef<LiveTrade[]>([]);
  const lastMicroFlushAt = useRef(0);
  const [watchQuery, setWatchQuery] = useState('');
  const [watchSort, setWatchSort] = useState<'recent' | 'change' | 'price' | 'name' | 'custom'>('recent');
  const [watchOrder, setWatchOrder] = useState<string[]>(() => loadWatchOrder(typeof window === 'undefined' ? null : window.localStorage));
  const [mtfRows, setMtfRows] = useState<TimeframeSummary[]>([]);
  const [mtfBusy, setMtfBusy] = useState(false);
  const [mtfError, setMtfError] = useState('');
  const [mtfSymbol, setMtfSymbol] = useState('');

  // Price alerts
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [alertCondition, setAlertCondition] = useState<'above' | 'below'>('above');
  const [alertPrice, setAlertPrice] = useState('');
  // Browser-local alerts: fire from the public ticker stream while this
  // page is open. Notifications only after an explicit permission click.
  const [localAlerts, setLocalAlerts] = useState<LocalPriceAlert[]>(() => (
    loadLocalAlerts(typeof window === 'undefined' ? null : window.localStorage)
  ));
  const [localAlertCondition, setLocalAlertCondition] = useState<'above' | 'below'>('above');
  const [localAlertPrice, setLocalAlertPrice] = useState('');
  const [localAlertNotice, setLocalAlertNotice] = useState('');
  const [notifPermission, setNotifPermission] = useState<string>(() => (
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  ));
  const lastPricesRef = useRef<Record<string, number>>({});

  const load = () => {
    supabase.from('markets').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) {
        setMarkets(data as Market[]);
        setSelected((prev) => prev ?? (data as Market[])[0] ?? null);
      }
    });
  };

  const loadAlerts = () => {
    supabase.from('price_alerts').select('*').order('created_at', { ascending: false }).limit(20).then(({ data }) => {
      if (data) setAlerts(data as PriceAlert[]);
    });
  };

  const refreshLive = async (sym?: string, tf?: string) => {
    const target = sym ?? selected?.symbol;
    if (!target || liveRequestInFlight.current) return;
    liveRequestInFlight.current = true;
    setLiveBusy(true);
    try {
      const next = await fetchMarketData(target, tf ?? selected?.timeframe ?? '1h');
      setLive(next);
      setLiveError('');
      setLiveUpdatedAt(new Date().toISOString());
    } catch (error) {
      // Keep the last successful snapshot visible, clearly marked as stale,
      // instead of blanking the chart on a transient network failure.
      setLiveError(error instanceof Error ? error.message : 'تعذر تحديث بيانات السوق.');
    } finally {
      liveRequestInFlight.current = false;
      setLiveBusy(false);
    }
  };

  useEffect(load, []);
  useEffect(loadAlerts, []);
  useEffect(() => {
    // Never present one symbol's snapshot as another symbol's stale data.
    setLive(null);
    setLiveError('');
    setLiveUpdatedAt(null);
    setLiveDepth(null);
    setTape([]);
    depthBufferRef.current = null;
    tapeBufferRef.current = [];
    setMtfRows([]);
    setMtfError('');
    setMtfSymbol('');
    if (selected) refreshLive(selected.symbol, selected.timeframe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.timeframe]);

  // Auto-refresh live market data every 30 seconds for the selected symbol.
  useEffect(() => {
    if (!selected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshLive(selected.symbol, selected.timeframe);
      }
    }, 30_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.timeframe]);

  // Evaluate browser-local alerts against live ticker prices (crossing
  // semantics in localMarketPrefs). Previous prices live in a ref so
  // evaluation does not re-render or write storage on every tick.
  useEffect(() => {
    const prices: Record<string, number> = {};
    for (const [sym, ticker] of Object.entries(tickers)) prices[sym] = ticker.price;
    if (Object.keys(prices).length === 0) return;
    const forEval = localAlerts.map((a) => ({
      ...a,
      lastPrice: lastPricesRef.current[a.symbol] ?? a.lastPrice,
    }));
    const { alerts: next, triggered } = evaluateLocalAlerts(forEval, prices, Date.now());
    lastPricesRef.current = { ...lastPricesRef.current, ...prices };
    if (triggered.length === 0) return;
    setLocalAlerts(next);
    saveLocalAlerts(window.localStorage, next);
    const text = triggered
      .map((a) => `${a.symbol} ${a.condition === 'above' ? 'تجاوز' : 'نزل تحت'} ${a.targetPrice}`)
      .join(' · ');
    setLocalAlertNotice(`تحقق تنبيه محلي: ${text}`);
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('تنبيه سعر — صعود', { body: text });
      } catch {
        // In-page notice above remains the fallback.
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickers]);

  const watchedSymbols = markets.filter((m) => m.enabled).map((m) => m.symbol).join(',');
  useEffect(() => {
    const streams = watchedSymbols
      ? watchedSymbols.split(',').map((sym) => tickerStreamName(sym)).filter((name): name is string => name !== null)
      : [];
    if (selected) {
      const kline = klineStreamName(selected.symbol, selected.timeframe);
      if (kline && !streams.includes(kline)) streams.push(kline);
      if (!streams.some((name) => name.startsWith(`${selected.symbol.toLowerCase()}@miniTicker`))) {
        const ticker = tickerStreamName(selected.symbol);
        if (ticker) streams.push(ticker);
      }
      const depth = depthStreamName(selected.symbol);
      if (depth) streams.push(depth);
      const trades = tradeStreamName(selected.symbol);
      if (trades) streams.push(trades);
    }
    if (streams.length === 0) {
      setStreamStatus('closed');
      return;
    }
    const stream = new BinanceLiveStream({
      streams,
      onStatus: setStreamStatus,
      onMessage: (message) => {
        if (document.visibilityState !== 'visible') return;
        if (message.type === 'ticker') {
          setTickers((prev) => ({ ...prev, [message.ticker.symbol]: message.ticker }));
          return;
        }
        if (message.type === 'depth' || message.type === 'trade') {
          if (selected && message.type === 'depth' && message.depth.symbol === selected.symbol) {
            depthBufferRef.current = message.depth;
          }
          if (selected && message.type === 'trade' && message.trade.symbol === selected.symbol) {
            tapeBufferRef.current = mergeTape(tapeBufferRef.current, [message.trade], 40);
          }
          const nowMs = Date.now();
          if (nowMs - lastMicroFlushAt.current >= 1_000) {
            lastMicroFlushAt.current = nowMs;
            if (depthBufferRef.current) setLiveDepth(depthBufferRef.current);
            setTape(tapeBufferRef.current);
          }
          return;
        }
        // Throttle candle merges: indicators recompute from candles, so
        // applying every 250ms frame would churn the whole panel.
        const now = Date.now();
        if (now - lastKlineAppliedAt.current < 2_000 && !message.kline.isClosed) return;
        lastKlineAppliedAt.current = now;
        const incoming = message.kline;
        setLive((prev) => {
          if (!prev || prev.symbol !== incoming.symbol || prev.timeframe !== incoming.timeframe) return prev;
          const klines = [...(prev.klines ?? [])];
          const last = klines[klines.length - 1];
          const candle = {
            open: incoming.open, high: incoming.high, low: incoming.low,
            close: incoming.close, volume: incoming.volume, opened_at: incoming.openedAt,
          };
          if (last && last.opened_at === incoming.openedAt) klines[klines.length - 1] = candle;
          else if (!last || incoming.openedAt > last.opened_at) klines.push(candle);
          else return prev;
          return { ...prev, price: incoming.close, klines: klines.slice(-500) };
        });
        setLiveUpdatedAt(new Date().toISOString());
      },
    });
    stream.start();
    return () => stream.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedSymbols, selected?.id, selected?.timeframe]);

  const addMarket = async () => {
    const normalized = normalizeSymbol(symbol);
    if (!isValidSymbol(normalized)) return alert('أدخل رمزًا صحيحًا مثل BTCUSDT.');
    setBusy(true);
    const { error } = await supabase.from('markets').insert({ symbol: normalized, timeframe });
    setBusy(false);
    if (error) return alert('تعذر إضافة الرمز: ' + error.message);
    await logAudit('markets', `تمت متابعة رمز جديد: ${normalized}`);
    setSymbol('');
    load();
  };

  const toggleEnabled = async (m: Market) => {
    await supabase.from('markets').update({ enabled: !m.enabled }).eq('id', m.id);
    load();
  };

  const removeMarket = async (m: Market) => {
    if (!confirm(`إيقاف متابعة ${m.symbol}؟`)) return;
    await supabase.from('markets').delete().eq('id', m.id);
    if (selected?.id === m.id) setSelected(null);
    load();
  };

  const addAlert = async () => {
    const target = Number(alertPrice);
    if (!selected || !Number.isFinite(target) || target <= 0) return;
    const { error } = await supabase.from('price_alerts').insert({
      symbol: selected.symbol,
      condition: alertCondition,
      target_price: target,
    });
    if (error) return alert('تعذر إنشاء التنبيه: ' + error.message);
    await logAudit('markets', `تنبيه سعر جديد على ${selected.symbol} ${alertCondition === 'above' ? 'فوق' : 'تحت'} ${target}`);
    setAlertPrice('');
    loadAlerts();
  };

  const removeAlert = async (a: PriceAlert) => {
    await supabase.from('price_alerts').delete().eq('id', a.id);
    loadAlerts();
  };

  const addLocalAlert = () => {
    if (!selected) return;
    const alert = createLocalAlert(
      selected.symbol,
      localAlertCondition,
      Number(localAlertPrice),
      tickers[selected.symbol]?.price ?? live?.price ?? null,
      Date.now(),
      `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    if (!alert) {
      setLocalAlertNotice('أدخل سعر تنبيه محلي صحيحًا أكبر من صفر.');
      return;
    }
    const next = [alert, ...localAlerts].slice(0, 50);
    setLocalAlerts(next);
    saveLocalAlerts(window.localStorage, next);
    setLocalAlertPrice('');
    setLocalAlertNotice(`أُنشئ تنبيه هذا المتصفح على ${alert.symbol}. يعمل فقط والصفحة مفتوحة والبث متصل.`);
  };

  const removeLocalAlert = (id: string) => {
    const next = localAlerts.filter((a) => a.id !== id);
    setLocalAlerts(next);
    saveLocalAlerts(window.localStorage, next);
  };

  const requestNotifications = async () => {
    if (!('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    try {
      setNotifPermission(await Notification.requestPermission());
    } catch {
      setNotifPermission(Notification.permission);
    }
  };

  const moveMarket = (symbolToMove: string, direction: -1 | 1) => {
    const displayed = applyWatchOrder(markets, watchOrder).map((m) => m.symbol);
    const next = moveWatchSymbol(displayed, symbolToMove, direction);
    setWatchOrder(next);
    saveWatchOrder(window.localStorage, next);
    setWatchSort('custom');
  };

  const candles = useMemo(() => {
    if (live?.klines && live.klines.length > 0) {
      return live.klines.map((k, i) => ({ ...k, id: `live-${i}` }));
    }
    return [];
  }, [live]);

  const lastCandle = candles[candles.length - 1];
  const firstCandle = candles[0];
  const up = lastCandle && firstCandle && lastCandle.close >= firstCandle.open;
  const streamTicker = selected ? tickers[selected.symbol] : undefined;
  const price = streamTicker?.price ?? live?.price ?? lastCandle?.close ?? null;

  const maxHigh = Math.max(...candles.map((c) => c.high), 1);
  const minLow = Math.min(...candles.map((c) => c.low), Infinity);
  const ind = live?.indicators;
  const book = live?.order_book;
  const candleSummary = useMemo(() => summarizeCandles(candles), [candles]);
  const candlePattern = useMemo(() => detectAdvancedPattern(candles) ?? detectCandlePattern(candles), [candles]);
  const localIndicators = useMemo(() => {
    const closes = candles.map((candle) => candle.close);
    const stochastic = stochasticSeries(candles);
    const adx = adxSeries(candles, 14);
    const superTrend = superTrendSeries(candles);
    const ichimoku = ichimokuSeries(candles);
    return {
      ema9: lastValue(emaSeries(closes, 9)),
      ema21: lastValue(emaSeries(closes, 21)),
      atr14: lastValue(atrSeries(candles, 14)),
      vwap: lastValue(vwapSeries(candles)),
      stochasticK: lastValue(stochastic.k),
      stochasticD: lastValue(stochastic.d),
      adx14: lastValue(adx.adx),
      plusDi: lastValue(adx.plusDi),
      minusDi: lastValue(adx.minusDi),
      roc12: lastValue(rocSeries(closes, 12)),
      superTrend: lastValue(superTrend.value),
      superTrendDirection: lastValue(superTrend.direction),
      ichimokuTop: lastValue(ichimoku.cloudTop),
      ichimokuBottom: lastValue(ichimoku.cloudBottom),
      donchianUpper: lastValue(donchianSeries(candles).upper),
      donchianLower: lastValue(donchianSeries(candles).lower),
      keltnerUpper: lastValue(keltnerSeries(candles).upper),
      keltnerLower: lastValue(keltnerSeries(candles).lower),
      cci20: lastValue(cciSeries(candles, 20)),
      williamsR14: lastValue(williamsRSeries(candles, 14)),
      obv: lastValue(obvSeries(candles)),
      pivots: pivotPoints(candles[candles.length - 2]),
      fibonacci: fibonacciLevels(
        Math.max(...candles.slice(-50).map((c) => c.high), 0),
        Math.min(...candles.slice(-50).map((c) => c.low), Infinity),
      ),
    };
  }, [candles]);

  const loadMultiTimeframe = async () => {
    if (!selected || mtfBusy) return;
    setMtfBusy(true);
    setMtfError('');
    try {
      const frames = ['15m', '1h', '4h', '1d'];
      const rows = await Promise.all(frames.map(async (frame) => {
        const data = await fetchMarketData(selected.symbol, frame, 120);
        return summarizeTimeframe(frame, data.klines ?? []);
      }));
      setMtfRows(rows);
      setMtfSymbol(selected.symbol);
    } catch (error) {
      setMtfError(error instanceof Error ? error.message : 'تعذر جلب تحليل الأطر الزمنية.');
    } finally {
      setMtfBusy(false);
    }
  };

  const screener = summarizeScreener(markets.map((m) => m.symbol), tickers);
  const depthSummary = liveDepth && selected && liveDepth.symbol === selected.symbol
    ? summarizeDepth(liveDepth, 10)
    : null;
  const tapeSummary = summarizeTape(tape);
  const visibleMarkets = (watchSort === 'custom' ? applyWatchOrder(markets, watchOrder) : markets)
    .filter((m) => m.symbol.includes(watchQuery.trim().toUpperCase()))
    .sort((a, b) => {
      if (watchSort === 'name') return a.symbol.localeCompare(b.symbol);
      if (watchSort === 'price') return (tickers[b.symbol]?.price ?? -1) - (tickers[a.symbol]?.price ?? -1);
      if (watchSort === 'change') {
        return (tickers[b.symbol]?.changePct24h ?? -Infinity) - (tickers[a.symbol]?.changePct24h ?? -Infinity);
      }
      return 0;
    });

  const renderBookSide = (levels: OrderBookLevel[], isBid: boolean) => {
    const maxQty = Math.max(...levels.map((l) => l.quantity), 0.000001);
    return (
      <div className="space-y-1">
        {levels.slice(0, 10).map((l, i) => (
          <div key={`${l.price}-${i}`} className="relative rounded px-2 py-0.5 flex justify-between text-[11px] overflow-hidden">
            <div
              className={`absolute inset-y-0 ${isBid ? 'right-0 bg-emerald-500/10' : 'right-0 bg-red-500/10'}`}
              style={{ width: `${(l.quantity / maxQty) * 100}%` }}
            />
            <span className={`relative font-bold ${isBid ? 'text-emerald-400' : 'text-red-400'}`}>{formatNumber(l.price, l.price < 10 ? 4 : 2)}</span>
            <span className="relative text-slate-400">{formatNumber(l.quantity, 4)}</span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Plus size={18} /> متابعة رمز جديد</h3>
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-40">
            <label className="label" htmlFor="market-symbol">الرمز / الزوج</label>
            <input id="market-symbol" className="input" placeholder="مثال: BTCUSDT" dir="ltr" autoCapitalize="characters" autoComplete="off" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
          </div>
          <div>
            <label className="label" htmlFor="market-timeframe">الإطار الزمني</label>
            <select id="market-timeframe" className="input" value={timeframe} onChange={(e) => setTimeframe(e.target.value)}>
              {TIMEFRAMES.map((tf) => <option key={tf} value={tf}>{tf}</option>)}
            </select>
          </div>
          <button className="btn-primary" onClick={addMarket} disabled={busy || !symbol.trim()}>إضافة</button>
        </div>
      </div>

      {markets.length >= 2 && (
        <div className="card">
          <h3 className="font-bold mb-1">ماسح قائمة المراقبة (وصفي)</h3>
          <p className="text-[11px] text-slate-500 mb-3">
            ملخص ما حدث في آخر 24 ساعة لرموزك المتابَعة من البث اللحظي
            الحالي، دون طلبات إضافية. قراءة وصفية فقط، ليست إشارة أو توصية.
          </p>
          {screener.covered === 0 ? (
            <p className="text-sm text-slate-500">بانتظار بيانات البث اللحظي لرموزك…</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm mb-4">
                <div className="rounded-xl bg-dark-800 px-3 py-2">
                  <dt className="text-[11px] text-slate-500">اتساع السوق</dt>
                  <dd className="font-bold">
                    <span className="text-emerald-400">{screener.advancing} صاعد</span>
                    {' · '}
                    <span className="text-red-400">{screener.declining} هابط</span>
                    {screener.unchanged > 0 && ` · ${screener.unchanged} ثابت`}
                  </dd>
                </div>
                <div className="rounded-xl bg-dark-800 px-3 py-2">
                  <dt className="text-[11px] text-slate-500">متوسط / وسيط التغير</dt>
                  <dd className="font-bold" dir="ltr">
                    {formatNumber(screener.meanChangePct)}% / {formatNumber(screener.medianChangePct)}%
                  </dd>
                </div>
                <div className="rounded-xl bg-dark-800 px-3 py-2">
                  <dt className="text-[11px] text-slate-500">قرب قمة / قاع 24 ساعة</dt>
                  <dd className="font-bold">{screener.nearHigh} / {screener.nearLow}</dd>
                </div>
                <div className="rounded-xl bg-dark-800 px-3 py-2">
                  <dt className="text-[11px] text-slate-500">تغطية البث</dt>
                  <dd className="font-bold">{screener.covered} من {screener.watched} رمزًا</dd>
                </div>
              </dl>
              <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2" aria-label="خريطة حرارية لتغير 24 ساعة">
                {screener.rows.map((row) => {
                  const intensity = Math.min(0.45, Math.abs(row.changePct24h) / 20);
                  const market = markets.find((m) => m.symbol === row.symbol);
                  return (
                    <li key={row.symbol}>
                      <button
                        type="button"
                        disabled={!market}
                        onClick={() => market && setSelected(market)}
                        aria-label={`عرض ${row.symbol}: تغير 24 ساعة ${formatNumber(row.changePct24h)} بالمئة`}
                        className="w-full rounded-xl border border-dark-600 px-3 py-2 text-right disabled:opacity-60"
                        style={{
                          backgroundColor: row.changePct24h >= 0
                            ? `rgba(16, 185, 129, ${0.08 + intensity})`
                            : `rgba(239, 68, 68, ${0.08 + intensity})`,
                        }}
                      >
                        <span className="block font-bold text-sm">{row.symbol}</span>
                        <span className="block text-[11px]" dir="ltr">
                          {formatNumber(row.price, row.price < 10 ? 4 : 2)}{' '}
                          <span className={row.changePct24h >= 0 ? 'text-emerald-300' : 'text-red-300'}>
                            {row.changePct24h >= 0 ? '+' : ''}{formatNumber(row.changePct24h)}%
                          </span>
                        </span>
                        <span className="block text-[10px] text-slate-400">
                          موضع النطاق {row.rangePositionPct === null ? '—' : `${formatNumber(row.rangePositionPct, 0)}%`}
                          {' · '}مدى {row.rangePct === null ? '—' : `${formatNumber(row.rangePct)}%`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card lg:col-span-1">
          <h3 className="font-bold mb-3">الرموز المتابَعة</h3>
          {markets.length > 1 && (
            <div className="flex gap-2 mb-3">
              <input
                aria-label="بحث في الرموز المتابعة"
                className="input text-xs"
                placeholder="بحث رمز…"
                dir="ltr"
                value={watchQuery}
                onChange={(e) => setWatchQuery(e.target.value.toUpperCase())}
              />
              <select
                aria-label="فرز الرموز المتابعة"
                className="input !w-auto text-xs"
                value={watchSort}
                onChange={(e) => setWatchSort(e.target.value as typeof watchSort)}
              >
                <option value="recent">الأحدث</option>
                <option value="change">تغير 24 ساعة</option>
                <option value="price">السعر</option>
                <option value="name">الاسم</option>
                <option value="custom">ترتيبي المخصص</option>
              </select>
            </div>
          )}
          {markets.length === 0 ? (
            <p className="text-sm text-slate-500">لا رموز بعد.</p>
          ) : (
            <ul className="space-y-2">
              {visibleMarkets.length === 0 && (
                <li className="text-xs text-slate-500">لا رمز مطابق لبحثك.</li>
              )}
              {visibleMarkets.map((m) => (
                <li
                  key={m.id}
                  className={`flex items-center justify-between rounded-xl px-3 py-2 border transition-colors ${
                    selected?.id === m.id ? 'bg-dark-700 border-emerald-500/40' : 'bg-dark-800 border-dark-600 hover:border-dark-600/80'
                  }`}
                >
                  <button
                    type="button"
                    className="flex-1 text-right"
                    onClick={() => setSelected(m)}
                    aria-current={selected?.id === m.id ? 'true' : undefined}
                    aria-label={`عرض ${m.symbol} على إطار ${m.timeframe}`}
                  >
                    <span className="block font-bold text-sm">{m.symbol}</span>
                    <span className="block text-[11px] text-slate-500">{m.timeframe}</span>
                    {tickers[m.symbol] && (
                      <span className="block text-[11px]" dir="ltr">
                        {formatNumber(tickers[m.symbol].price, tickers[m.symbol].price < 10 ? 4 : 2)}{' '}
                        <span className={tickers[m.symbol].changePct24h >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                          {tickers[m.symbol].changePct24h >= 0 ? '+' : ''}{formatNumber(tickers[m.symbol].changePct24h)}%
                        </span>
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className={`badge ${m.enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-600/30 text-slate-400'}`}
                      onClick={() => toggleEnabled(m)}
                      aria-pressed={m.enabled}
                      aria-label={`${m.enabled ? 'إيقاف' : 'تفعيل'} متابعة ${m.symbol}`}
                    >
                      {m.enabled ? 'مُتابَع' : 'موقوف'}
                    </button>
                    <span className="flex flex-col leading-none">
                      <button type="button" className="text-slate-400 hover:text-slate-200 text-[10px] px-1" onClick={() => moveMarket(m.symbol, -1)} aria-label={`نقل ${m.symbol} لأعلى في ترتيبي`}>▲</button>
                      <button type="button" className="text-slate-400 hover:text-slate-200 text-[10px] px-1" onClick={() => moveMarket(m.symbol, 1)} aria-label={`نقل ${m.symbol} لأسفل في ترتيبي`}>▼</button>
                    </span>
                    <button type="button" className="text-red-400/70 hover:text-red-400 text-xs" onClick={() => removeMarket(m)} aria-label={`حذف متابعة ${m.symbol}`}>حذف</button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-6 pt-4 border-t border-dark-700">
            <h4 className="font-bold text-sm mb-3 flex items-center gap-2"><Bell size={14} className="text-amber-400" /> تنبيهات الأسعار</h4>
            {selected && (
              <div className="flex gap-2 mb-2">
                <select aria-label="شرط تنبيه السعر" className="input !w-auto text-xs" value={alertCondition} onChange={(e) => setAlertCondition(e.target.value as 'above' | 'below')}>
                  <option value="above">فوق</option>
                  <option value="below">تحت</option>
                </select>
                <input aria-label="سعر التنبيه" className="input text-xs" type="number" min="0" step="any" placeholder="السعر" value={alertPrice} onChange={(e) => setAlertPrice(e.target.value)} />
                <button className="btn-primary text-xs px-3" onClick={addAlert} disabled={!alertPrice}>تأكيد</button>
              </div>
            )}
            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500">لا تنبيهات. اختر رمزًا وأدخل سعرًا.</p>
            ) : (
              <ul className="space-y-1.5">
                {alerts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between text-xs bg-dark-800 rounded-lg px-2.5 py-1.5">
                    <div className="flex items-center gap-1.5">
                      {a.active ? <Bell size={12} className="text-amber-400" /> : <BellOff size={12} className="text-slate-600" />}
                      <span className="font-bold">{a.symbol}</span>
                      <span className="text-slate-400">{a.condition === 'above' ? 'فوق' : 'تحت'} {a.target_price}</span>
                      {!a.active && a.triggered_at && <span className="badge bg-emerald-500/15 text-emerald-400">تحقّق</span>}
                    </div>
                    <button type="button" className="text-red-400/70 hover:text-red-400" onClick={() => removeAlert(a)} aria-label={`حذف تنبيه ${a.symbol}`}>×</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-slate-600 mt-2">تُفحص التنبيهات مقابل السعر الحقيقي عند كل تحديث للبيانات.</p>

            <h4 className="font-bold text-sm mt-5 mb-2">تنبيهات هذا المتصفح</h4>
            <p className="text-[11px] text-slate-500 mb-2">
              محلية فقط، تعمل من البث اللحظي والصفحة مفتوحة، وتتحقق عند عبور السعر للهدف مرة واحدة.
              لا تُرسل إلى Supabase.
            </p>
            {localAlertNotice && (
              <p className="mb-2 rounded-xl border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200" role="status">
                {localAlertNotice}
              </p>
            )}
            {selected && (
              <div className="flex gap-2 mb-2">
                <select aria-label="شرط التنبيه المحلي" className="input !w-auto text-xs" value={localAlertCondition} onChange={(e) => setLocalAlertCondition(e.target.value as 'above' | 'below')}>
                  <option value="above">يعبُر فوق</option>
                  <option value="below">يعبُر تحت</option>
                </select>
                <input aria-label="سعر التنبيه المحلي" className="input text-xs" type="number" min="0" step="any" placeholder="السعر" value={localAlertPrice} onChange={(e) => setLocalAlertPrice(e.target.value)} />
                <button className="btn-ghost text-xs px-3" onClick={addLocalAlert} disabled={!localAlertPrice}>إنشاء</button>
              </div>
            )}
            {localAlerts.length === 0 ? (
              <p className="text-xs text-slate-500">لا تنبيهات محلية بعد.</p>
            ) : (
              <ul className="space-y-1.5">
                {localAlerts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between text-xs bg-dark-800 rounded-lg px-2.5 py-1.5">
                    <div className="flex items-center gap-1.5">
                      {a.triggeredAt ? <Bell size={12} className="text-emerald-400" /> : <Bell size={12} className="text-sky-400" />}
                      <span className="font-bold">{a.symbol}</span>
                      <span className="text-slate-400">{a.condition === 'above' ? 'يعبُر فوق' : 'يعبُر تحت'} {a.targetPrice}</span>
                      {a.triggeredAt && <span className="badge bg-emerald-500/15 text-emerald-400">تحقّق</span>}
                    </div>
                    <button type="button" className="text-red-400/70 hover:text-red-400" onClick={() => removeLocalAlert(a.id)} aria-label={`حذف التنبيه المحلي ${a.symbol}`}>×</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              {notifPermission === 'granted' ? (
                <p className="text-[11px] text-emerald-400">إشعارات المتصفح مفعّلة للتنبيهات المحلية.</p>
              ) : notifPermission === 'unsupported' ? (
                <p className="text-[11px] text-slate-500">هذا المتصفح لا يدعم الإشعارات؛ ستظهر التنبيهات داخل الصفحة.</p>
              ) : notifPermission === 'denied' ? (
                <p className="text-[11px] text-slate-500">إشعارات المتصفح محظورة من إعدادات المتصفح؛ ستظهر التنبيهات داخل الصفحة.</p>
              ) : (
                <button type="button" className="btn-ghost text-xs" onClick={requestNotifications}>
                  تفعيل إشعارات المتصفح للتنبيهات المحلية
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="card lg:col-span-2">
          {!selected ? (
            <p className="text-sm text-slate-500">اختر رمزًا لعرض الشموع.</p>
          ) : (
            <>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-lg">{selected.symbol}</h3>
                  <p className="text-xs text-slate-500">
                    إطار: {selected.timeframe} — {live?.price != null ? 'بيانات حقيقية من Binance' : liveBusy ? 'جارٍ جلب البيانات…' : 'تعذر جلب البيانات الحقيقية'}
                  </p>
                </div>
                <div className={`flex items-center gap-1 font-bold text-lg ${up ? 'text-emerald-400' : 'text-red-400'}`}>
                  {up ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                  {formatNumber(price, price !== null && price < 10 ? 4 : 2)} $
                </div>
              </div>
              {liveError && (
                <p className="mb-3 rounded-xl border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300" role="alert">
                  تعذر التحديث الآن: {liveError}
                  {liveUpdatedAt ? ` — المعروض آخر بيانات ناجحة بتاريخ ${formatDateTime(liveUpdatedAt)}.` : ''}
                </p>
              )}
              {!liveError && liveUpdatedAt && (
                <p className="mb-3 text-[11px] text-slate-500">آخر تحديث ناجح: {formatDateTime(liveUpdatedAt)}</p>
              )}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`badge ${streamStatus === 'open' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'}`}
                  role="status"
                >
                  {streamStatus === 'open'
                    ? 'بث لحظي متصل (Binance عام، بلا مفاتيح)'
                    : streamStatus === 'closed'
                      ? 'البث اللحظي متوقف — التحديث كل 30 ثانية'
                      : 'جارٍ إعادة اتصال البث اللحظي — التحديث كل 30 ثانية بديلًا'}
                </span>
                <div className="flex gap-2" role="group" aria-label="نوع الرسم">
                  <button
                    type="button"
                    className={chartMode === 'svg' ? 'btn-primary text-xs' : 'btn-ghost text-xs'}
                    onClick={() => setChartMode('svg')}
                    aria-pressed={chartMode === 'svg'}
                  >
                    رسم أساسي + أدوات رسم
                  </button>
                  <button
                    type="button"
                    className={chartMode === 'pro' ? 'btn-primary text-xs' : 'btn-ghost text-xs'}
                    onClick={() => setChartMode('pro')}
                    aria-pressed={chartMode === 'pro'}
                  >
                    رسم احترافي
                  </button>
                </div>
              </div>
              {candles.length === 0 ? (
                <div className="h-48 flex items-center justify-center text-sm text-slate-500">
                  {liveBusy ? 'جارٍ جلب البيانات…' : 'تعذر جلب بيانات السوق الحقيقية. تأكد من اتصال الإنترنت أو أعد المحاولة.'}
                </div>
              ) : chartMode === 'pro' ? (
                <Suspense fallback={<div className="h-48 flex items-center justify-center text-sm text-slate-500">جارٍ تحميل الرسم الاحترافي…</div>}>
                  <ProChart candles={candles} symbol={selected.symbol} />
                </Suspense>
              ) : (
                <CandleChart candles={candles} symbol={selected.symbol} timeframe={selected.timeframe} />
              )}
              {candles.length > 0 && (
                <details className="mt-4 text-xs">
                  <summary className="cursor-pointer font-semibold text-slate-300">جدول آخر 10 شموع (بديل نصي للرسم)</summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-center">
                      <thead>
                        <tr className="text-slate-500">
                          <th className="p-1">الوقت</th><th className="p-1">افتتاح</th><th className="p-1">أعلى</th>
                          <th className="p-1">أدنى</th><th className="p-1">إغلاق</th><th className="p-1">حجم</th>
                        </tr>
                      </thead>
                      <tbody>
                        {candles.slice(-10).map((c) => (
                          <tr key={`table-${c.id}`} className="border-t border-dark-700">
                            <td className="p-1">{formatDateTime(c.opened_at)}</td>
                            <td className="p-1">{formatNumber(c.open)}</td>
                            <td className="p-1">{formatNumber(c.high)}</td>
                            <td className="p-1">{formatNumber(c.low)}</td>
                            <td className="p-1">{formatNumber(c.close)}</td>
                            <td className="p-1">{formatNumber(c.volume, 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
              <div className="grid grid-cols-4 gap-3 mt-4 text-center text-xs">
                <div><p className="text-slate-500">افتتاح</p><p className="font-bold">{formatNumber(firstCandle?.open)}</p></div>
                <div><p className="text-slate-500">أعلى</p><p className="font-bold text-emerald-400">{formatNumber(maxHigh)}</p></div>
                <div><p className="text-slate-500">أدنى</p><p className="font-bold text-red-400">{formatNumber(minLow === Infinity ? null : minLow)}</p></div>
                <div><p className="text-slate-500">حجم آخر شمعة</p><p className="font-bold">{formatNumber(lastCandle?.volume, 0)}</p></div>
              </div>

              <div className="mt-5 pt-4 border-t border-dark-700">
                <h4 className="label">المؤشرات الفنية (محسوبة من بيانات Binance الحقيقية)</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs">
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">RSI (14)</p>
                    <p className={`font-bold ${(ind?.rsi14 ?? 50) >= 70 ? 'text-red-400' : (ind?.rsi14 ?? 50) <= 30 ? 'text-emerald-400' : ''}`}>
                      {formatNumber(ind?.rsi14 ?? null, 1)}
                    </p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">SMA 20 / 50</p>
                    <p className="font-bold">{formatNumber(ind?.sma20 ?? null, 2)} / {formatNumber(ind?.sma50 ?? null, 2)}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">MACD / Signal</p>
                    <p className={`font-bold ${(ind?.macd ?? 0) > (ind?.macd_signal ?? 0) ? 'text-emerald-400' : 'text-red-400'}`}>
                      {formatNumber(ind?.macd ?? null, 2)} / {formatNumber(ind?.macd_signal ?? null, 2)}
                    </p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">Bollinger (عليا/سفلى)</p>
                    <p className="font-bold">{formatNumber(ind?.bollinger?.upper ?? null, 2)} / {formatNumber(ind?.bollinger?.lower ?? null, 2)}</p>
                  </div>
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-dark-700">
                <h4 className="label">تحليل الشموع المحلي (محسوب من الشموع المعروضة)</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs">
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">الاتجاه EMA 9/21</p>
                    <p className="font-bold">{candleSummary.trend}</p>
                    <p className="text-slate-500 mt-1">{formatNumber(localIndicators.ema9)} / {formatNumber(localIndicators.ema21)}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">ATR 14 / التقلب</p>
                    <p className="font-bold">{formatNumber(localIndicators.atr14, 4)}</p>
                    <p className="text-slate-500 mt-1">{formatNumber(candleSummary.volatilityPct, 3)}% لكل شمعة</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">VWAP / Stochastic</p>
                    <p className="font-bold">{formatNumber(localIndicators.vwap)}</p>
                    <p className="text-slate-500 mt-1">K {formatNumber(localIndicators.stochasticK, 1)} · D {formatNumber(localIndicators.stochasticD, 1)}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">حجم آخر شمعة</p>
                    <p className="font-bold">{formatNumber(candleSummary.volumeRatio, 2)}× المتوسط</p>
                    <p className="text-slate-500 mt-1">تغير النطاق {formatNumber(candleSummary.changePct, 2)}%</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">دعم آخر 50 شمعة</p>
                    <p className="font-bold text-emerald-400">{formatNumber(candleSummary.support)}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">مقاومة آخر 50 شمعة</p>
                    <p className="font-bold text-red-400">{formatNumber(candleSummary.resistance)}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">ADX 14 / قوة الاتجاه</p>
                    <p className="font-bold">{formatNumber(localIndicators.adx14, 1)}</p>
                    <p className="text-slate-500 mt-1">
                      +DI {formatNumber(localIndicators.plusDi, 1)} · −DI {formatNumber(localIndicators.minusDi, 1)}
                      {localIndicators.adx14 !== null && (localIndicators.adx14 >= 25 ? ' — اتجاه قوي نسبيًا' : ' — اتجاه ضعيف/جانبي غالبًا')}
                    </p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">ROC 12 / زخم السعر</p>
                    <p className={`font-bold ${(localIndicators.roc12 ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {localIndicators.roc12 === null ? '—' : `${formatNumber(localIndicators.roc12, 2)}%`}
                    </p>
                    <p className="text-slate-500 mt-1">تغير الإغلاق مقارنة قبل 12 شمعة</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">Supertrend 10×3</p>
                    <p className="font-bold">{formatNumber(localIndicators.superTrend)}</p>
                    <p className="text-slate-500 mt-1">{localIndicators.superTrendDirection === 1 ? 'نظام صاعد' : localIndicators.superTrendDirection === -1 ? 'نظام هابط' : 'بيانات غير كافية'}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">سحابة إيشيموكو</p>
                    <p className="font-bold">{formatNumber(localIndicators.ichimokuBottom)} – {formatNumber(localIndicators.ichimokuTop)}</p>
                    <p className="text-slate-500 mt-1">أدنى/أعلى السحابة الحالية</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">قناة دونشيان 20</p>
                    <p className="font-bold">{formatNumber(localIndicators.donchianLower)} – {formatNumber(localIndicators.donchianUpper)}</p>
                    <p className="text-slate-500 mt-1">نطاق أعلى/أدنى 20 شمعة</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">قناة كيلتنر 20</p>
                    <p className="font-bold">{formatNumber(localIndicators.keltnerLower)} – {formatNumber(localIndicators.keltnerUpper)}</p>
                    <p className="text-slate-500 mt-1">EMA ± ضعف ATR</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">CCI 20 / Williams %R</p>
                    <p className="font-bold">{formatNumber(localIndicators.cci20, 1)} / {formatNumber(localIndicators.williamsR14, 1)}</p>
                    <p className="text-slate-500 mt-1">مؤشرا زخم وصفيان</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">OBV / حجم متوازن</p>
                    <p className="font-bold">{formatNumber(localIndicators.obv, 0)}</p>
                    <p className="text-slate-500 mt-1">تراكم الحجم باتجاه الإغلاق</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">نقاط الارتكاز (الشمعة السابقة)</p>
                    <p className="font-bold">P {formatNumber(localIndicators.pivots?.pivot ?? null)}</p>
                    <p className="text-slate-500 mt-1">R1 {formatNumber(localIndicators.pivots?.r1 ?? null)} · S1 {formatNumber(localIndicators.pivots?.s1 ?? null)}</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3">
                    <p className="text-slate-500 mb-1">فيبوناتشي 38.2/50/61.8%</p>
                    <p className="font-bold">{localIndicators.fibonacci.filter((l) => [0.382, 0.5, 0.618].includes(l.ratio)).map((l) => formatNumber(l.price)).join(' · ') || '—'}</p>
                    <p className="text-slate-500 mt-1">من نطاق آخر 50 شمعة</p>
                  </div>
                  <div className="bg-dark-800 rounded-xl p-3 md:col-span-2">
                    <p className="text-slate-500 mb-1">نمط الشموع</p>
                    <p className="font-bold">{candlePattern ? `${candlePattern.name} — ${candlePattern.bias}` : '—'}</p>
                    {candlePattern && <p className="text-slate-500 mt-1">{candlePattern.explanation}</p>}
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 mt-2">هذه قراءات وصفية من بيانات تاريخية، وليست توصية شراء أو بيع.</p>
              </div>

              <div className="mt-5 pt-4 border-t border-dark-700">
                <h4 className="label">دفتر الأوامر والسبريد (بيانات حقيقية من Binance)</h4>
                {book && book.best_bid != null && book.best_ask != null ? (
                  <>
                    <div className="grid grid-cols-3 gap-3 text-center text-xs mb-3">
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">أفضل عرض (شراء)</p>
                        <p className="font-bold text-emerald-400">{formatNumber(book.best_bid, book.best_bid < 10 ? 4 : 2)}</p>
                      </div>
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">السبريد</p>
                        <p className="font-bold">{book.spread_pct != null ? `${formatNumber(book.spread_pct, 3)} %` : '—'}</p>
                      </div>
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">أفضل طلب (بيع)</p>
                        <p className="font-bold text-red-400">{formatNumber(book.best_ask, book.best_ask < 10 ? 4 : 2)}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <p className="text-slate-500 mb-1.5">أوامر الشراء (Bids)</p>
                        {renderBookSide(book.bids, true)}
                      </div>
                      <div>
                        <p className="text-slate-500 mb-1.5">أوامر البيع (Asks)</p>
                        {renderBookSide(book.asks, false)}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">تعذر جلب دفتر الأوامر حاليًا.</p>
                )}
              </div>

              <div className="mt-5 pt-4 border-t border-dark-700">
                <h4 className="label">عمق لحظي وشريط صفقات (Binance عام، قراءة فقط)</h4>
                {depthSummary && liveDepth ? (
                  <>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center text-xs mb-3">
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">السعر الأوسط / السبريد</p>
                        <p className="font-bold">{formatNumber(depthSummary.midPrice, depthSummary.midPrice < 10 ? 4 : 2)}</p>
                        <p className="text-slate-500 mt-1">{formatNumber(depthSummary.spreadPct, 4)}%</p>
                      </div>
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">سيولة شراء ظاهرة (10 مستويات)</p>
                        <p className="font-bold text-emerald-400">{formatNumber(depthSummary.bidNotional, 0)} $</p>
                      </div>
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">سيولة بيع ظاهرة (10 مستويات)</p>
                        <p className="font-bold text-red-400">{formatNumber(depthSummary.askNotional, 0)} $</p>
                      </div>
                      <div className="bg-dark-800 rounded-xl p-3">
                        <p className="text-slate-500 mb-1">اختلال العمق الظاهر</p>
                        <p className={`font-bold ${depthSummary.imbalance >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {depthSummary.imbalance >= 0 ? '+' : ''}{formatNumber(depthSummary.imbalance * 100, 1)}%
                        </p>
                        <p className="text-slate-500 mt-1">موجب يعني شراءً ظاهرًا أكبر الآن</p>
                      </div>
                    </div>
                    <div
                      className="flex h-2 overflow-hidden rounded-full bg-red-500/40 mb-3"
                      role="img"
                      aria-label={`نسبة سيولة الشراء الظاهرة ${formatNumber(((depthSummary.imbalance + 1) / 2) * 100, 0)} بالمئة`}
                    >
                      <div className="bg-emerald-500/70" style={{ width: `${((depthSummary.imbalance + 1) / 2) * 100}%` }} />
                    </div>
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <p className="text-slate-500 mb-1.5">أعمق أوامر شراء لحظية</p>
                        {renderBookSide(liveDepth.bids.slice(0, 10), true)}
                      </div>
                      <div>
                        <p className="text-slate-500 mb-1.5">أعمق أوامر بيع لحظية</p>
                        {renderBookSide(liveDepth.asks.slice(0, 10), false)}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    {streamStatus === 'open'
                      ? 'جارٍ استقبال عمق دفتر الأوامر اللحظي…'
                      : 'العمق اللحظي غير متاح الآن؛ دفتر الأوامر أعلاه من آخر تحديث REST.'}
                  </p>
                )}
                {tape.length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs text-slate-400 mb-2">
                      آخر {tapeSummary.trades} صفقة مجمعة: شراء مبادر {formatNumber(tapeSummary.buyNotional, 0)} $
                      {' '}· بيع مبادر {formatNumber(tapeSummary.sellNotional, 0)} $
                      {tapeSummary.buyShare !== null && ` · حصة الشراء ${formatNumber(tapeSummary.buyShare * 100, 0)}%`}
                      {tapeSummary.vwap !== null && ` · متوسط مرجح ${formatNumber(tapeSummary.vwap, tapeSummary.vwap < 10 ? 4 : 2)}`}
                    </p>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]" dir="ltr">
                      {[...tape].reverse().slice(0, 12).map((trade) => (
                        <li key={trade.aggregateId} className="flex justify-between rounded-lg bg-dark-800 px-2.5 py-1.5">
                          <span className={trade.side === 'buy' ? 'font-bold text-emerald-400' : 'font-bold text-red-400'}>
                            {trade.side === 'buy' ? 'BUY' : 'SELL'} {formatNumber(trade.price, trade.price < 10 ? 4 : 2)}
                          </span>
                          <span className="text-slate-400">{formatNumber(trade.quantity, 5)}</span>
                          <span className="text-slate-500">{new Date(trade.tradeTime).toLocaleTimeString('ar', { numberingSystem: 'latn' })}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-[11px] text-slate-600 mt-2">
                  العمق الظاهر لقطة لحظية قد تتغير أو تُلغى أوامرها؛ وصفي فقط وليس إشارة تداول.
                </p>
              </div>

              <div className="mt-5 pt-4 border-t border-dark-700">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h4 className="label !mb-0">تحليل متعدد الأطر الزمنية (شموع مغلقة)</h4>
                  <button type="button" className="btn-ghost text-xs" onClick={loadMultiTimeframe} disabled={mtfBusy}>
                    {mtfBusy ? 'جارٍ الجلب…' : mtfRows.length ? 'تحديث الأطر' : 'جلب 15m / 1h / 4h / 1d'}
                  </button>
                </div>
                {mtfError && (
                  <p className="mb-2 rounded-xl border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300" role="alert">
                    {mtfError}
                  </p>
                )}
                {mtfRows.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    عند الطلب فقط، حتى لا نستهلك طلبات بيانات بلا حاجة. يعرض اتجاه EMA وRSI وADX والدعم/المقاومة لكل إطار.
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-slate-300 mb-2">
                      {mtfSymbol}: {timeframeAlignment(mtfRows).label}
                      {' '}(صاعد {timeframeAlignment(mtfRows).up} · هابط {timeframeAlignment(mtfRows).down} · جانبي {timeframeAlignment(mtfRows).sideways})
                    </p>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-center">
                        <thead>
                          <tr className="text-slate-500">
                            <th className="p-1">الإطار</th><th className="p-1">الاتجاه</th>
                            <th className="p-1">RSI</th><th className="p-1">ADX</th>
                            <th className="p-1">ROC 12</th><th className="p-1">دعم</th><th className="p-1">مقاومة</th>
                          </tr>
                        </thead>
                        <tbody>
                          {mtfRows.map((row) => (
                            <tr key={row.timeframe} className="border-t border-dark-700">
                              <td className="p-1 font-bold" dir="ltr">{row.timeframe}</td>
                              <td className={`p-1 font-bold ${row.trend === 'صاعد' ? 'text-emerald-400' : row.trend === 'هابط' ? 'text-red-400' : 'text-slate-300'}`}>{row.trend}</td>
                              <td className="p-1">{formatNumber(row.rsi14, 1)}</td>
                              <td className="p-1">{formatNumber(row.adx14, 1)}</td>
                              <td className="p-1">{row.roc12 === null ? '—' : `${formatNumber(row.roc12, 2)}%`}</td>
                              <td className="p-1">{formatNumber(row.support)}</td>
                              <td className="p-1">{formatNumber(row.resistance)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-2">توافق الأطر وصف للسياق الحالي، وليس توصية شراء أو بيع.</p>
                  </>
                )}
              </div>

              <button className="btn-ghost mt-4 text-xs" onClick={() => refreshLive()} disabled={liveBusy}>
                <RefreshCw size={14} />
                تحديث البيانات الحقيقية
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
