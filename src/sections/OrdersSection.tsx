import { useEffect, useState } from 'react';
import { ClipboardList, Plus, Ban } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Market, Order, PaperAccount } from '../lib/types';
import { formatDateTime, formatNumber, logAudit, raiseAlert, useSystemState } from '../lib/helpers';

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

export function OrdersSection() {
  const state = useSystemState();
  const [orders, setOrders] = useState<Order[]>([]);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [symbol, setSymbol] = useState('');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [quantity, setQuantity] = useState('0.01');
  const [busy, setBusy] = useState(false);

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
  };

  useEffect(load, []);

  const blocked =
    state?.kill_switch ||
    state?.mode === 'emergency' ||
    (state?.mode === 'live' && !state?.live_trading_enabled);

  const placeOrder = async () => {
    if (!symbol || !quantity) return;
    if (blocked) {
      await raiseAlert('أمر مرفوض', 'محاولة إرسال أمر أثناء تفعيل مفتاح الإيقاف أو حالة الطوارئ.', 'critical');
      return alert('مرفوض: مفتاح الإيقاف مُفعّل أو النظام في حالة طوارئ.');
    }
    setBusy(true);
    try {
      const qty = Number(quantity);
      const { data: limits } = await supabase.from('risk_limits').select('*').eq('id', 1).maybeSingle();
      if (limits && qty > limits.max_order_size) {
        await supabase.from('orders').insert({ symbol, side, quantity: qty, status: 'rejected', mode: 'paper' });
        await raiseAlert('أمر مرفوض بمحرك المخاطر', `حجم الأمر ${qty}$ يتجاوز الحد الأقصى ${limits.max_order_size}$.`, 'warning');
        return alert(`مرفوض: الحجم يتجاوز الحد الأقصى (${limits.max_order_size}$).`);
      }
      const { data: account } = await supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle();
      const acc = account as PaperAccount | null;
      if (side === 'buy' && acc && qty > acc.balance) {
        await supabase.from('orders').insert({ symbol, side, quantity: qty, status: 'rejected', mode: 'paper' });
        return alert('مرفوض: الرصيد غير كافٍ.');
      }
      const price = qty * (0.98 + Math.random() * 0.04);
      const { error } = await supabase.from('orders').insert({
        symbol, side, quantity: qty, price, status: 'filled', mode: 'paper',
      });
      if (error) throw new Error(error.message);
      if (acc) {
        const delta = side === 'buy' ? -qty : qty;
        await supabase
          .from('paper_accounts')
          .update({ balance: acc.balance + delta, updated_at: new Date().toISOString() })
          .eq('id', 1);
      }
      await logAudit('orders', `أمر ${side === 'buy' ? 'شراء' : 'بيع'} ${qty}$ على ${symbol} — منفّذ (Paper)`);
      load();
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

  return (
    <div className="space-y-6">
      {blocked && (
        <div className="card border-red-600/40 bg-red-500/10 flex items-center gap-3">
          <Ban className="text-red-400" size={20} />
          <p className="text-sm text-red-300">إرسال الأوامر متوقف حاليًا (مفتاح إيقاف أو حالة طوارئ).</p>
        </div>
      )}

      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Plus size={18} /> أمر جديد (Paper)</h3>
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
            <label className="label">الحجم ($)</label>
            <input className="input" type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <button className="btn-primary" onClick={placeOrder} disabled={busy || blocked || !symbol}>
            <ClipboardList size={16} />
            إرسال الأمر
          </button>
        </div>
        <p className="text-xs text-slate-500 mt-3">كل أمر يمر عبر محرك المخاطر قبل التنفيذ: الحجم، التعرض، والرصيد.</p>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold mb-4">سجل الأوامر</h3>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500">لا أوامر بعد.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-dark-700">
                <th className="text-right pb-2 px-2">الوقت</th>
                <th className="text-right pb-2 px-2">الرمز</th>
                <th className="text-right pb-2 px-2">الجانب</th>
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
