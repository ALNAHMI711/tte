import { useEffect, useState } from 'react';
import { Bot, TrendingUp, TrendingDown } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PaperAccount, PaperPosition } from '../lib/types';
import { fetchMarketData, formatNumber, logAudit } from '../lib/helpers';
import { calculatePaperPnl, isValidSymbol, normalizeSymbol } from '../lib/trading';

export function PaperSection() {
  const [account, setAccount] = useState<PaperAccount | null>(null);
  const [positions, setPositions] = useState<PaperPosition[]>([]);
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [size, setSize] = useState('500');
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle().then(({ data }) => data && setAccount(data as PaperAccount));
    supabase.from('paper_positions').select('*').order('opened_at', { ascending: false }).limit(30).then(({ data }) => {
      if (data) setPositions(data as PaperPosition[]);
    });
  };

  useEffect(load, []);

  const openPosition = async () => {
    const normalizedSymbol = normalizeSymbol(symbol);
    const qty = Number(size);
    if (!isValidSymbol(normalizedSymbol)) return alert('أدخل رمزًا صحيحًا مثل BTCUSDT.');
    if (!Number.isFinite(qty) || qty <= 0) return alert('أدخل حجمًا أكبر من صفر.');

    setBusy(true);
    try {
      const [{ data: acc }, { data: openRows }, market] = await Promise.all([
        supabase.from('paper_accounts').select('*').eq('id', 1).maybeSingle(),
        supabase.from('paper_positions').select('quantity').eq('status', 'open'),
        fetchMarketData(normalizedSymbol, '1h'),
      ]);
      const account2 = acc as PaperAccount | null;
      const openExposure = (openRows ?? []).reduce(
        (total, row) => total + Number(row.quantity),
        0,
      );
      if (!account2) throw new Error('تعذر قراءة الحساب التجريبي.');
      if (openExposure + qty > account2.balance) {
        return alert('الحجم يتجاوز الرصيد المتاح بعد احتساب الصفقات المفتوحة.');
      }
      if (!market.price || market.price <= 0) {
        throw new Error(`تعذر جلب السعر الحقيقي للرمز ${normalizedSymbol}.`);
      }

      const { error } = await supabase.from('paper_positions').insert({
        symbol: normalizedSymbol,
        side,
        quantity: qty,
        entry_price: market.price,
        current_price: market.price,
        pnl: 0,
      });
      if (error) throw new Error(error.message);
      await logAudit(
        'paper',
        `فتح صفقة تجريبية ${side === 'long' ? 'شراء' : 'بيع'} على ${normalizedSymbol} بحجم ${qty}$ عند سعر ${market.price}`,
      );
      load();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر فتح الصفقة التجريبية.');
    } finally {
      setBusy(false);
    }
  };

  const closePosition = async (p: PaperPosition) => {
    if (p.status !== 'open') return;
    setBusy(true);
    try {
      const market = await fetchMarketData(p.symbol, '1h');
      if (!market.price || market.price <= 0) {
        throw new Error(`تعذر جلب السعر الحقيقي للرمز ${p.symbol}.`);
      }
      const pnl = calculatePaperPnl(p.side, p.quantity, p.entry_price, market.price);
      const { data: acc } = await supabase
        .from('paper_accounts')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      const account2 = acc as PaperAccount | null;
      if (!account2) throw new Error('تعذر قراءة الحساب التجريبي.');

      const { error: positionError } = await supabase
        .from('paper_positions')
        .update({
          status: 'closed',
          current_price: market.price,
          pnl,
          closed_at: new Date().toISOString(),
        })
        .eq('id', p.id)
        .eq('status', 'open');
      if (positionError) throw new Error(positionError.message);

      const { error: accountError } = await supabase
        .from('paper_accounts')
        .update({
          balance: account2.balance + pnl,
          equity: account2.equity + pnl,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);
      if (accountError) throw new Error(accountError.message);

      await logAudit(
        'paper',
        `إغلاق صفقة ${p.symbol} عند سعر ${market.price} بنتيجة ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}$`,
      );
      load();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر إغلاق الصفقة التجريبية.');
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    if (!confirm('إعادة تعيين الحساب التجريبي إلى 100,000$؟ ستُحذف الصفقات المفتوحة.')) return;
    await supabase.from('paper_accounts').update({ starting_balance: 100000, balance: 100000, equity: 100000, updated_at: new Date().toISOString() }).eq('id', 1);
    await supabase.from('paper_positions').delete().eq('status', 'open');
    await logAudit('paper', 'إعادة تعيين الحساب التجريبي', 'warning');
    load();
  };

  const openPositions = positions.filter((p) => p.status === 'open');
  const closedPositions = positions.filter((p) => p.status === 'closed');
  const pnl = account ? account.equity - account.starting_balance : 0;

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

      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Bot size={18} className="text-emerald-400" /> فتح صفقة تجريبية</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="label">الرمز</label>
            <input className="input" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
          </div>
          <div>
            <label className="label">الاتجاه</label>
            <select className="input" value={side} onChange={(e) => setSide(e.target.value as 'long' | 'short')}>
              <option value="long">شراء (Long)</option>
              <option value="short">بيع (Short)</option>
            </select>
          </div>
          <div>
            <label className="label">الحجم ($)</label>
            <input className="input" type="number" value={size} onChange={(e) => setSize(e.target.value)} />
          </div>
          <button className="btn-primary" onClick={openPosition} disabled={busy}>{busy ? "جارٍ جلب السعر…" : "فتح الصفقة"}</button>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold">الصفقات</h3>
          <button className="btn-ghost text-xs" onClick={reset}>إعادة تعيين الحساب</button>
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
                <th className="text-right pb-2 px-2">السعر الحالي</th>
                <th className="text-right pb-2 px-2">الربح/الخسارة</th>
                <th className="text-right pb-2 px-2">الحالة</th>
                <th className="pb-2"></th>
              </tr>
            </thead>
            <tbody>
              {[...openPositions, ...closedPositions].map((p) => (
                <tr key={p.id} className={`border-b border-dark-800 last:border-0 ${p.status === 'closed' ? 'opacity-50' : ''}`}>
                  <td className="py-2 px-2 font-bold">{p.symbol}</td>
                  <td className={`py-2 px-2 font-semibold ${p.side === 'long' ? 'text-emerald-400' : 'text-red-400'}`}>{p.side === 'long' ? 'Long' : 'Short'}</td>
                  <td className="py-2 px-2">{formatNumber(p.quantity)} $</td>
                  <td className="py-2 px-2">{formatNumber(p.current_price)}</td>
                  <td className={`py-2 px-2 font-bold ${p.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{p.pnl >= 0 ? '+' : ''}{formatNumber(p.pnl)} $</td>
                  <td className="py-2 px-2">
                    <span className={`badge ${p.status === 'open' ? 'bg-sky-500/15 text-sky-400' : 'bg-slate-500/15 text-slate-400'}`}>
                      {p.status === 'open' ? 'مفتوحة' : 'مغلقة'}
                    </span>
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
      </div>
    </div>
  );
}
