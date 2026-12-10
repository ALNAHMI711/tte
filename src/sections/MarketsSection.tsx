import { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, TrendingUp, TrendingDown } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Candle, Market } from '../lib/types';
import { formatNumber, logAudit } from '../lib/helpers';

const TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];

// Deterministic pseudo-random candle generator so the chart is stable per symbol.
function synthCandles(symbol: string, count = 40): Candle[] {
  let seed = [...symbol].reduce((a, c) => a + c.charCodeAt(0), 0);
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const now = Date.now();
  const candles: Candle[] = [];
  let price = 100 + rand() * 400;
  for (let i = count - 1; i >= 0; i--) {
    const open = price;
    const drift = (rand() - 0.48) * price * 0.04;
    const close = Math.max(1, open + drift);
    const high = Math.max(open, close) * (1 + rand() * 0.015);
    const low = Math.min(open, close) * (1 - rand() * 0.015);
    candles.push({
      id: `${symbol}-${i}`,
      symbol,
      timeframe: '1h',
      open, high, low, close,
      volume: 1000 + rand() * 9000,
      opened_at: new Date(now - i * 3600_000).toISOString(),
    });
    price = close;
  }
  return candles;
}

export function MarketsSection() {
  const [markets, setMarkets] = useState<Market[]>([]);
  const [symbol, setSymbol] = useState('');
  const [timeframe, setTimeframe] = useState('1h');
  const [selected, setSelected] = useState<Market | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('markets').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) {
        setMarkets(data as Market[]);
        if (data.length && !selected) setSelected((data as Market[])[0]);
      }
    });
  };

  useEffect(load, []);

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

  const candles = useMemo(() => (selected ? synthCandles(selected.symbol) : []), [selected]);
  const lastCandle = candles[candles.length - 1];
  const firstCandle = candles[0];
  const up = lastCandle && firstCandle && lastCandle.close >= firstCandle.open;

  const maxHigh = Math.max(...candles.map((c) => c.high), 1);
  const minLow = Math.min(...candles.map((c) => c.low), Infinity);
  const range = maxHigh - minLow || 1;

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
        </div>

        <div className="card lg:col-span-2">
          {!selected ? (
            <p className="text-sm text-slate-500">اختر رمزًا لعرض الشموع.</p>
          ) : (
            <>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-lg">{selected.symbol}</h3>
                  <p className="text-xs text-slate-500">إطار: {selected.timeframe} — بيانات عرض توضيحية</p>
                </div>
                <div className={`flex items-center gap-1 font-bold ${up ? 'text-emerald-400' : 'text-red-400'}`}>
                  {up ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                  {formatNumber(lastCandle?.close)}
                </div>
              </div>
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
              <div className="grid grid-cols-4 gap-3 mt-4 text-center text-xs">
                <div><p className="text-slate-500">افتتاح</p><p className="font-bold">{formatNumber(firstCandle?.open)}</p></div>
                <div><p className="text-slate-500">أعلى</p><p className="font-bold text-emerald-400">{formatNumber(maxHigh)}</p></div>
                <div><p className="text-slate-500">أدنى</p><p className="font-bold text-red-400">{formatNumber(minLow === Infinity ? null : minLow)}</p></div>
                <div><p className="text-slate-500">حجم آخر شمعة</p><p className="font-bold">{formatNumber(lastCandle?.volume, 0)}</p></div>
              </div>
              <button className="btn-ghost mt-4 text-xs" onClick={() => setSelected({ ...selected })}>
                <RefreshCw size={14} />
                تحديث الرسم
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
