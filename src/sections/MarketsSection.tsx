import { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, TrendingUp, TrendingDown, Bell, BellOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Market, MarketDataResponse, OrderBookLevel, PriceAlert } from '../lib/types';
import { formatNumber, logAudit } from '../lib/helpers';

const TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];

export function MarketsSection() {
  const [markets, setMarkets] = useState<Market[]>([]);
  const [symbol, setSymbol] = useState('');
  const [timeframe, setTimeframe] = useState('1h');
  const [selected, setSelected] = useState<Market | null>(null);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<MarketDataResponse | null>(null);
  const [liveBusy, setLiveBusy] = useState(false);

  // Price alerts
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [alertCondition, setAlertCondition] = useState<'above' | 'below'>('above');
  const [alertPrice, setAlertPrice] = useState('');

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
    if (!target) return;
    setLiveBusy(true);
    try {
      const params = new URLSearchParams({ symbol: target, timeframe: tf ?? selected?.timeframe ?? '1h' });
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/market-data?${params}`);
      const body = await res.json().catch(() => null);
      if (res.ok && body && !body.error) {
        setLive(body as MarketDataResponse);
      } else {
        setLive(null);
      }
    } catch {
      setLive(null);
    } finally {
      setLiveBusy(false);
    }
  };

  useEffect(load, []);
  useEffect(loadAlerts, []);
  useEffect(() => {
    if (selected) refreshLive(selected.symbol, selected.timeframe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.timeframe]);

  // Auto-refresh live market data every 30 seconds for the selected symbol.
  useEffect(() => {
    if (!selected) return;
    const timer = setInterval(() => {
      refreshLive(selected.symbol, selected.timeframe);
    }, 30_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.timeframe]);

  const addMarket = async () => {
    if (!symbol.trim()) return;
    setBusy(true);
    const { error } = await supabase.from('markets').insert({ symbol: symbol.trim().toUpperCase(), timeframe });
    setBusy(false);
    if (error) return alert('تعذر إضافة الرمز: ' + error.message);
    await logAudit('markets', `تمت متابعة رمز جديد: ${symbol.trim().toUpperCase()}`);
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

  const candles = useMemo(() => {
    if (live?.klines && live.klines.length > 0) {
      return live.klines.map((k, i) => ({ ...k, id: `live-${i}` }));
    }
    return [];
  }, [live]);

  const lastCandle = candles[candles.length - 1];
  const firstCandle = candles[0];
  const up = lastCandle && firstCandle && lastCandle.close >= firstCandle.open;
  const price = live?.price ?? lastCandle?.close ?? null;

  const maxHigh = Math.max(...candles.map((c) => c.high), 1);
  const minLow = Math.min(...candles.map((c) => c.low), Infinity);
  const range = maxHigh - minLow || 1;
  const ind = live?.indicators;
  const book = live?.order_book;

  const renderBookSide = (levels: OrderBookLevel[], isBid: boolean) => {
    const maxQty = Math.max(...levels.map((l) => l.quantity), 0.000001);
    return (
      <div className="space-y-1">
        {levels.slice(0, 5).map((l, i) => (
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
            <label className="label">الرمز / الزوج</label>
            <input className="input" placeholder="مثال: BTCUSDT" value={symbol} onChange={(e) => setSymbol(e.target.value)} />
          </div>
          <div>
            <label className="label">الإطار الزمني</label>
            <select className="input" value={timeframe} onChange={(e) => setTimeframe(e.target.value)}>
              {TIMEFRAMES.map((tf) => <option key={tf} value={tf}>{tf}</option>)}
            </select>
          </div>
          <button className="btn-primary" onClick={addMarket} disabled={busy || !symbol.trim()}>إضافة</button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card lg:col-span-1">
          <h3 className="font-bold mb-3">الرموز المتابَعة</h3>
          {markets.length === 0 ? (
            <p className="text-sm text-slate-500">لا رموز بعد.</p>
          ) : (
            <ul className="space-y-2">
              {markets.map((m) => (
                <li
                  key={m.id}
                  className={`flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer border transition-colors ${
                    selected?.id === m.id ? 'bg-dark-700 border-emerald-500/40' : 'bg-dark-800 border-dark-600 hover:border-dark-600/80'
                  }`}
                  onClick={() => setSelected(m)}
                >
                  <div>
                    <p className="font-bold text-sm">{m.symbol}</p>
                    <p className="text-[11px] text-slate-500">{m.timeframe}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      className={`badge ${m.enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-600/30 text-slate-400'}`}
                      onClick={(e) => { e.stopPropagation(); toggleEnabled(m); }}
                    >
                      {m.enabled ? 'مُتابَع' : 'موقوف'}
                    </button>
                    <button className="text-red-400/70 hover:text-red-400 text-xs" onClick={(e) => { e.stopPropagation(); removeMarket(m); }}>حذف</button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-6 pt-4 border-t border-dark-700">
            <h4 className="font-bold text-sm mb-3 flex items-center gap-2"><Bell size={14} className="text-amber-400" /> تنبيهات الأسعار</h4>
            {selected && (
              <div className="flex gap-2 mb-2">
                <select className="input !w-auto text-xs" value={alertCondition} onChange={(e) => setAlertCondition(e.target.value as 'above' | 'below')}>
                  <option value="above">فوق</option>
                  <option value="below">تحت</option>
                </select>
                <input className="input text-xs" type="number" placeholder="السعر" value={alertPrice} onChange={(e) => setAlertPrice(e.target.value)} />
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
                    <button className="text-red-400/70 hover:text-red-400" onClick={() => removeAlert(a)}>×</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-slate-600 mt-2">تُفحص التنبيهات مقابل السعر الحقيقي عند كل تحديث للبيانات.</p>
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
              {candles.length === 0 ? (
                <div className="h-48 flex items-center justify-center text-sm text-slate-500">
                  {liveBusy ? 'جارٍ جلب البيانات…' : 'تعذر جلب بيانات السوق الحقيقية. تأكد من اتصال الإنترنت أو أعد المحاولة.'}
                </div>
              ) : (
                <div className="flex items-end gap-1 h-48">
                  {candles.map((c) => {
                    const top = ((maxHigh - c.high) / range) * 100;
                    const height = Math.max(((c.high - c.low) / range) * 100, 2);
                    const bodyTop = ((maxHigh - Math.max(c.open, c.close)) / range) * 100;
                    const bodyHeight = Math.max((Math.abs(c.close - c.open) / range) * 100, 1.5);
                    const green = c.close >= c.open;
                    return (
                      <div key={c.id} className="relative flex-1 h-full min-w-[3px]" title={`O:${formatNumber(c.open)} C:${formatNumber(c.close)}`}>
                        <div className="absolute inset-x-[45%] bg-slate-500" style={{ top: `${top}%`, height: `${height}%` }} />
                        <div
                          className={`absolute inset-x-0 rounded-[1px] ${green ? 'bg-emerald-500' : 'bg-red-500'}`}
                          style={{ top: `${bodyTop}%`, height: `${bodyHeight}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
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
