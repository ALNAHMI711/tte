import { useEffect, useState } from 'react';
import { ClipboardList, Plus, Ban, RefreshCw, Rocket } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Market, Order, PaperAccount, PlatformPublic } from '../lib/types';
import { fetchMarketData, formatDateTime, formatNumber, logAudit, raiseAlert, useSystemState } from '../lib/helpers';
import { isValidSymbol, normalizeSymbol } from '../lib/trading';
import { callAdminPin } from '../components/SensitiveGate';

const STATUS_LABEL: Record<Order['status'], string> = {
  pending: 'معلّق',
  filled: 'منفّذ',
  cancelled: 'ملغى',
  rejected: 'مرفوض',
};

const STATUS_STYLE: Record<Order['status'], string> = {
  pending: 'bg-amber-500/15 text-amber-400',
  filled: 'bg-emerald-500/15 text-emerald-400',
  cancelled: 'bg-slate-500/15 text-slate-400',
  rejected: 'bg-red-500/15 text-red-400',
};

const TYPE_LABEL: Record<Order['order_type'], string> = {
  market: 'سوق',
  limit: 'محدد',
  stop: 'وقف',
};

async function placeLiveOrder(payload: {
  platform_id: string;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  order_type: 'market' | 'limit' | 'stop';
  limit_price?: number;
  stop_price?: number;
  admin_pin: string;
}): Promise<{ ok: boolean; pending?: boolean; message?: string; exchangeOrderId?: string; price?: number; error?: string }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { ok: false, error: 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى.' };
  const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/place-order`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, error: body.error ?? `فشل الإرسال (${response.status})` };
  }
  return body;
}

export function OrdersSection() {
  const state = useSystemState();
  const [orders, setOrders] = useState<Order[]>([]);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [livePlatforms, setLivePlatforms] = useState<PlatformPublic[]>([]);
  const [symbol, setSymbol] = useState('');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [orderType, setOrderType] = useState<'market' | 'limit' | 'stop'>('market');
  const [limitPrice, setLimitPrice] = useState('');
  const [liveStopPrice, setLiveStopPrice] = useState('');
  const [quantity, setQuantity] = useState('100');
  const [busy, setBusy] = useState(false);

  // Live form state
  const [mode, setMode] = useState<'paper' | 'live'>('paper');
  const [platformId, setPlatformId] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [liveMessage, setLiveMessage] = useState('');
  const [liveError, setLiveError] = useState('');
  const [checking, setChecking] = useState(false);

  const load = () => {
    supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(50).then(({ data }) => {
      if (data) setOrders(data as Order[]);
    });
    supabase.from('markets').select('*').eq('enabled', true).then(({ data }) => {
      if (data) {
        setMarkets(data as Market[]);
        setSymbol((prev) => prev || (data as Market[])[0]?.symbol || '');
      }
    });
    supabase
      .from('platforms')
      .select('id, name, api_key, environment, read_perm, trade_perm, withdraw_perm, connection_status, exchange, last_check_error, last_checked_at, created_at')
      .in('environment', ['live', 'testnet'])
      .eq('connection_status', 'connected')
      .eq('trade_perm', true)
      .then(({ data }) => {
        if (data) {
          // Prefer the testnet platform by default so the first execution is safe.
          const sorted = [...(data as PlatformPublic[])].sort(
            (a, b) => (a.environment === 'testnet' ? 0 : 1) - (b.environment === 'testnet' ? 0 : 1)
          );
          setLivePlatforms(sorted);
          setPlatformId((prev) => prev || sorted[0]?.id || '');
        }
      });
  };

  useEffect(load, []);

  const blocked =
    state?.kill_switch ||
    state?.mode === 'emergency' ||
    (mode === 'live' && !(state?.mode === 'live' && state?.live_trading_enabled));

  const placePaperOrder = async () => {
    const normalizedSymbol = normalizeSymbol(symbol);
    const qty = Number(quantity);
    if (!isValidSymbol(normalizedSymbol)) return alert('اختر رمزًا صحيحًا مثل BTCUSDT.');
    if (!Number.isFinite(qty) || qty <= 0) return alert('أدخل حجمًا أكبر من صفر.');
    if (orderType === 'limit' && (!Number.isFinite(Number(limitPrice)) || Number(limitPrice) <= 0)) {
      return alert('أمر Limit يتطلب سعرًا مستهدفًا صالحًا.');
    }

    setBusy(true);
    try {
      const [{ data: limits }, { data: account }, { data: openRows }] = await Promise.all([
        supabase.from('risk_limits').select('*').eq('id', 1).maybeSingle(),
        supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle(),
        supabase.from('paper_positions').select('quantity').eq('status', 'open'),
      ]);
      const acc = account as PaperAccount | null;
      const openExposure = (openRows ?? []).reduce(
        (total, row) => total + Number(row.quantity),
        0,
      );

      if (limits && qty > limits.max_order_size) {
        await supabase.from('orders').insert({
          symbol: normalizedSymbol,
          side,
          quantity: qty,
          status: 'rejected',
          mode: 'paper',
          order_type: orderType,
        });
        await raiseAlert(
          'أمر مرفوض بمحرك المخاطر',
          `حجم الأمر ${qty}$ يتجاوز الحد الأقصى ${limits.max_order_size}$.`,
          'warning',
        );
        return alert(`مرفوض: الحجم يتجاوز الحد الأقصى (${limits.max_order_size}$).`);
      }
      if (limits && openExposure + qty > limits.max_exposure) {
        return alert(`مرفوض: التعرض المفتوح بعد الأمر سيتجاوز الحد الأقصى (${limits.max_exposure}$).`);
      }
      if (side === 'buy' && acc && qty > acc.balance) {
        await supabase.from('orders').insert({
          symbol: normalizedSymbol,
          side,
          quantity: qty,
          status: 'rejected',
          mode: 'paper',
          order_type: orderType,
        });
        return alert('مرفوض: الرصيد غير كافٍ.');
      }

      const market = orderType === 'market'
        ? await fetchMarketData(normalizedSymbol, '1h')
        : null;
      const price = orderType === 'limit' ? Number(limitPrice) : market?.price;
      if (!price || price <= 0) {
        throw new Error(`تعذر جلب السعر الحقيقي للرمز ${normalizedSymbol}.`);
      }

      const { error } = await supabase.from('orders').insert({
        symbol: normalizedSymbol,
        side,
        quantity: qty,
        price,
        status: orderType === 'limit' ? 'pending' : 'filled',
        order_type: orderType,
        mode: 'paper',
      });
      if (error) throw new Error(error.message);

      if (acc && orderType === 'market') {
        const delta = side === 'buy' ? -qty : qty;
        await supabase
          .from('paper_accounts')
          .update({ balance: acc.balance + delta, updated_at: new Date().toISOString() })
          .eq('id', 1);
      }
      await logAudit(
        'orders',
        `أمر ${side === 'buy' ? 'شراء' : 'بيع'} ${qty}$ على ${normalizedSymbol} بسعر ${price} — ${orderType === 'limit' ? 'معلّق' : 'منفّذ'} (Paper)`,
      );
      load();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر إرسال الأمر التجريبي.');
    } finally {
      setBusy(false);
    }
  };
  const placeLiveOrderSafe = async () => {
    setLiveError(''); setLiveMessage('');
    if (!platformId || !symbol) {
      setLiveError('اختر المنصة والرمز أولًا.');
      return;
    }
    if (orderType === 'limit' && !limitPrice) {
      setLiveError('أمر Limit يتطلب سعرًا مستهدفًا.');
      return;
    }
    if (orderType === 'stop' && !liveStopPrice) {
      setLiveError('أمر Stop يتطلب سعر تفعّل.');
      return;
    }
    setBusy(true);
    try {
      const gate = await callAdminPin({ action: 'verify', pin: adminPin });
      if (!gate.ok) {
        setLiveError(gate.error ?? 'رمز التحقق غير صحيح.');
        return;
      }
      const result = await placeLiveOrder({
        platform_id: platformId,
        symbol,
        side,
        quantity: Number(quantity),
        order_type: orderType,
        limit_price: orderType === 'limit' ? Number(limitPrice) : undefined,
        stop_price: orderType === 'stop' ? Number(liveStopPrice) : undefined,
        admin_pin: adminPin,
      });
      if (!result.ok) {
        setLiveError(result.error ?? 'فشل إرسال الأمر.');
        return;
      }
      setLiveMessage(
        result.pending
          ? 'أُرسل الأمر وهو الآن معلّق على المنصة حتى بلوغ السعر المستهدف. تابع حالته من «متابعة الأوامر المعلّقة».'
          : `تم التنفيذ على المنصة — السعر التقريبي ${formatNumber(result.price)} $`
      );
      setAdminPin('');
      load();
    } catch {
      setLiveError('تعذر الاتصال بالخادم. أعد المحاولة.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (o: Order) => {
    if (o.status !== 'pending') return;
    await supabase.from('orders').update({ status: 'cancelled' }).eq('id', o.id);
    await logAudit('orders', `إلغاء الأمر على ${o.symbol}`, 'warning');
    load();
  };

  // Ask the server to poll Binance for every live Limit/Stop order still open.
  const checkPending = async () => {
    setChecking(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) { setLiveError('انتهت جلسة الدخول. سجّل الدخول مرة أخرى.'); return; }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/place-order`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check_pending' }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        const n = (body.updated ?? []).length;
        setLiveMessage(n > 0 ? `تم تحديث حالة ${n} أمر معلّق من المنصة.` : 'لا تغييرات — الأوامر المعلّقة ما زالت قائمة.');
        load();
      } else {
        setLiveError(body?.error ?? 'تعذر التحقق من الحالة.');
      }
    } catch {
      setLiveError('تعذر الاتصال بالخادم.');
    } finally {
      setChecking(false);
    }
  };

  const livePlatformsAll = livePlatforms;
  const hasTestnet = livePlatformsAll.some((p) => p.environment === 'testnet');
  const liveBlocked =
    state?.kill_switch ||
    state?.mode === 'emergency' ||
    // Testnet trading is allowed in any mode as long as live trading is enabled;
    // real-money trading requires live mode. If only testnet platforms exist,
    // don't hard-block the form — the server enforces the exact rules.
    !(state?.live_trading_enabled || state?.mode === 'live') && !hasTestnet;

  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        <button className={mode === 'paper' ? 'btn-primary' : 'btn-ghost'} onClick={() => { setMode('paper'); setLiveError(''); setLiveMessage(''); }}>
          <ClipboardList size={16} />
          Paper Trading
        </button>
        <button className={mode === 'live' ? 'btn-danger' : 'btn-ghost'} onClick={() => { setMode('live'); setLiveError(''); setLiveMessage(''); }}>
          <Rocket size={16} />
          تداول حقيقي
        </button>
      </div>

      {blocked && (
        <div className="card border-red-600/40 bg-red-500/10 flex items-center gap-3">
          <Ban className="text-red-400" size={20} />
          <p className="text-sm text-red-300">
            {mode === 'live'
              ? 'الأوامر الحقيقية متوقفة: يجب تفعيل Live Trading من قسمه أولًا، أو مفتاح الإيقاف يعمل.'
              : 'إرسال الأوامر متوقف حاليًا (مفتاح إيقاف أو حالة طوارئ).'}
          </p>
        </div>
      )}

      {mode === 'paper' ? (
        <div className="card">
          <h3 className="font-bold mb-4 flex items-center gap-2"><Plus size={18} /> أمر جديد (تجريبي)</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div>
              <label className="label">الرمز</label>
              <select className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
                {(markets.length ? markets.map((m) => m.symbol) : ['BTCUSDT']).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">الجانب</label>
              <select className="input" value={side} onChange={(e) => setSide(e.target.value as 'buy' | 'sell')}>
                <option value="buy">شراء</option>
                <option value="sell">بيع</option>
              </select>
            </div>
            <div>
              <label className="label">النوع</label>
              <select className="input" value={orderType} onChange={(e) => setOrderType(e.target.value as 'market' | 'limit')}>
                <option value="market">سوق (فوري)</option>
                <option value="limit">محدد (عند السعر)</option>
              </select>
            </div>
            <div>
              <label className="label">الحجم ($)</label>
              <input className="input" type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </div>
            {orderType === 'limit' && (
              <div>
                <label className="label">السعر المستهدف</label>
                <input className="input" type="number" step="0.01" placeholder="مثال: 95000" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} />
              </div>
            )}
            <button className="btn-primary" onClick={placePaperOrder} disabled={busy || blocked || !symbol || (orderType === 'limit' && !limitPrice)}>
              <ClipboardList size={16} />
              إرسال الأمر
            </button>
          </div>
          <p className="text-xs text-slate-500 mt-3">كل أمر يمر عبر محرك المخاطر قبل التنفيذ: الحجم، التعرض، والرصيد.</p>
        </div>
      ) : (
        <div className="card border-red-600/40">
          <h3 className="font-bold mb-4 flex items-center gap-2 text-red-400"><Rocket size={18} /> أمر حقيقي — أموال فعلية</h3>
          {liveBlocked ? (
            <p className="text-sm text-red-300">
              التداول الحقيقي غير مُفعّل. فعّله من قسم «Live Trading» — حتى للتجربة على Testnet.
            </p>
          ) : livePlatforms.length === 0 ? (
            <p className="text-sm text-amber-300">
              لا توجد منصة متصلة بصلاحية تداول. أضف منصة Binance واضغط «اختبار الاتصال» حتى تنجح.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
                <div>
                  <label className="label">المنصة</label>
                  <select className="input" value={platformId} onChange={(e) => setPlatformId(e.target.value)}>
                    {livePlatforms.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.environment === 'testnet' ? '(Testnet — أموال تجريبية)' : '(حساب حقيقي)'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">الرمز</label>
                  <select className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
                    {(markets.length ? markets.map((m) => m.symbol) : ['BTCUSDT']).map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label">الجانب</label>
                  <select className="input" value={side} onChange={(e) => setSide(e.target.value as 'buy' | 'sell')}>
                    <option value="buy">شراء</option>
                    <option value="sell">بيع</option>
                  </select>
                </div>
                <div>
                  <label className="label">النوع</label>
                  <select className="input" value={orderType} onChange={(e) => setOrderType(e.target.value as 'market' | 'limit' | 'stop')}>
                    <option value="market">سوق (فوري)</option>
                    <option value="limit">محدد (Limit)</option>
                    <option value="stop">وقف (Stop-Limit)</option>
                  </select>
                </div>
                <div>
                  <label className="label">الحجم (بالدولار)</label>
                  <input className="input" type="number" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                </div>
                {orderType === 'limit' && (
                  <div>
                    <label className="label">السعر المستهدف</label>
                    <input className="input" type="number" step="0.01" placeholder="مثال: 95000" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} />
                  </div>
                )}
                {orderType === 'stop' && (
                  <div>
                    <label className="label">سعر تفعّل الوقف</label>
                    <input className="input" type="number" step="0.01" placeholder="مثال: 90000" value={liveStopPrice} onChange={(e) => setLiveStopPrice(e.target.value)} />
                  </div>
                )}
              </div>
              <div className="mt-4 max-w-xs">
                <label className="label">رمز التحقق الإداري</label>
                <input
                  className="input text-center tracking-[0.4em] font-bold"
                  type="password"
                  inputMode="numeric"
                  placeholder="••••"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                />
              </div>
              {liveError && <p className="text-sm text-red-400 mt-3">{liveError}</p>}
              {liveMessage && <p className="text-sm text-emerald-400 mt-3">{liveMessage}</p>}
              <button
                className="btn-danger mt-4"
                onClick={placeLiveOrderSafe}
                disabled={
                  busy ||
                  !adminPin ||
                  !symbol ||
                  (orderType === 'limit' && !limitPrice) ||
                  (orderType === 'stop' && !liveStopPrice)
                }
              >
                <Rocket size={16} />
                إرسال أمر حقيقي الآن
              </button>
              <p className="text-xs text-slate-500 mt-3">
                الأوامر تُرسل إلى Binance: سوق (فوري)، محدّد (Limit يبقى معلّقًا حتى بلوغ السعر المستهدف)، أو وقف (Stop-Limit يُفعّل عند سعر التفعّل).
                الأوامر المعلّقة تُتابع حالتها تلقائيًا حتى التنفيذ أو الإلغاء. يمر كل أمر عبر محرك المخاطر، وكل محاولة تُسجَّل.
              </p>
            </>
          )}
        </div>
      )}

      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="font-bold">سجل الأوامر</h3>
          <button className="btn-ghost text-xs" onClick={checkPending} disabled={checking}>
            <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
            متابعة الأوامر المعلّقة
          </button>
        </div>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500">لا أوامر بعد.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-dark-700">
                <th className="text-right pb-2 px-2">الوقت</th>
                <th className="text-right pb-2 px-2">الرمز</th>
                <th className="text-right pb-2 px-2">الجانب</th>
                <th className="text-right pb-2 px-2">النوع</th>
                <th className="text-right pb-2 px-2">الحجم</th>
                <th className="text-right pb-2 px-2">السعر</th>
                <th className="text-right pb-2 px-2">النمط</th>
                <th className="text-right pb-2 px-2">الحالة</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="border-b border-dark-800 last:border-0">
                  <td className="py-2 px-2 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(o.created_at)}</td>
                  <td className="py-2 px-2 font-bold">{o.symbol}</td>
                  <td className={`py-2 px-2 font-semibold ${o.side === 'buy' ? 'text-emerald-400' : 'text-red-400'}`}>
                    {o.side === 'buy' ? 'شراء' : 'بيع'}
                  </td>
                  <td className="py-2 px-2 text-xs">{TYPE_LABEL[o.order_type]}</td>
                  <td className="py-2 px-2">{formatNumber(o.quantity)} $</td>
                  <td className="py-2 px-2">{formatNumber(o.price)}</td>
                  <td className="py-2 px-2"><span className={`badge ${o.mode === 'live' ? 'bg-red-500/15 text-red-400' : 'bg-sky-500/15 text-sky-400'}`}>{o.mode === 'live' ? 'حقيقي' : 'تجريبي'}</span></td>
                  <td className="py-2 px-2"><span className={`badge ${STATUS_STYLE[o.status]}`}>{STATUS_LABEL[o.status]}</span></td>
                  <td className="py-2 px-2">
                    {o.status === 'pending' && (
                      <button className="text-xs text-red-400 hover:underline" onClick={() => cancel(o)}>إلغاء</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
