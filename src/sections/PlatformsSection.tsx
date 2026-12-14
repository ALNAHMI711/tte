import { useEffect, useState } from 'react';
import { KeyRound, PlugZap, Trash2, Plus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { PlatformPublic } from '../lib/types';
import { formatDateTime, logAudit } from '../lib/helpers';
const STATUS_STYLE: Record<PlatformPublic['connection_status'], string> = {
  connected: 'bg-emerald-500/15 text-emerald-400',
  disconnected: 'bg-slate-500/15 text-slate-400',
  error: 'bg-red-500/15 text-red-400',
  testing: 'bg-amber-500/15 text-amber-400',
};

const STATUS_LABEL: Record<PlatformPublic['connection_status'], string> = {
  connected: 'متصل',
  disconnected: 'غير متصل',
  error: 'خطأ',
  testing: 'جارٍ الاختبار…',
};

export function PlatformsSection() {
  const [platforms, setPlatforms] = useState<PlatformPublic[]>([]);
  const [name, setName] = useState('');
  const [exchange, setExchange] = useState<'binance' | 'manual'>('binance');
  const [environment, setEnvironment] = useState<'testnet' | 'live'>('testnet');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [tradePerm, setTradePerm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => {
    supabase.from('platforms').select('id, name, api_key, environment, read_perm, trade_perm, withdraw_perm, connection_status, exchange, last_check_error, last_checked_at, created_at').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) setPlatforms(data as PlatformPublic[]);
    });
  };

  useEffect(load, []);

  const addPlatform = async () => {
    if (!name.trim()) return;
    if (Boolean(apiKey.trim()) !== Boolean(apiSecret.trim())) {
      return alert('أدخل API Key وAPI Secret معًا، أو اتركهما فارغين للتسجيل اليدوي.');
    }
    setBusy(true);
    const { error } = await supabase.from('platforms').insert({
      name: name.trim(),
      exchange,
      environment,
      api_key: apiKey.trim() || null,
      api_secret: apiSecret.trim() || null,
      trade_perm: tradePerm,
      connection_status: 'disconnected',
    });
    setBusy(false);
    if (error) return alert('تعذر إضافة المنصة: ' + error.message);
    await logAudit('platforms', `تمت إضافة منصة: ${name.trim()} (${environment === 'live' ? 'حقيقية' : 'تجريبية'})`, 'critical');
    setName(''); setApiKey(''); setApiSecret(''); setTradePerm(false); setExchange('binance');
    load();
  };

  const removePlatform = async (p: PlatformPublic) => {
    if (!confirm(`حذف المنصة «${p.name}» نهائيًا؟`)) return;
    await supabase.from('platforms').delete().eq('id', p.id);
    await logAudit('platforms', `تم حذف منصة: ${p.name}`, 'warning');
    load();
  };

  const testConnection = async (p: PlatformPublic) => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error('انتهت جلسة الدخول. سجّل الدخول مرة أخرى.');
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/platform-verify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ platform_id: p.id }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(body.error ?? `فشل الفحص (${response.status})`);
      }
    } catch {
      alert('تعذر الاتصال بخادم الفحص. أعد المحاولة.');
    }
    load();
  };

  const togglePerm = async (p: PlatformPublic, field: 'read_perm' | 'trade_perm') => {
    await supabase.from('platforms').update({ [field]: !p[field] }).eq('id', p.id);
    await logAudit('platforms', `تغيير صلاحية ${field === 'read_perm' ? 'القراءة' : 'التداول'} للمنصة ${p.name}`, 'warning');
    load();
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Plus size={18} /> إضافة منصة جديدة</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label">اسم المنصة</label>
            <input className="input" placeholder="مثال: Binance" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="label">المنصة</label>
            <select className="input" value={exchange} onChange={(e) => setExchange(e.target.value as 'binance' | 'manual')}>
              <option value="binance">Binance (فحص حقيقي للمفاتيح)</option>
              <option value="manual">أخرى (تسجيل يدوي)</option>
            </select>
          </div>
          <div>
            <label className="label">نوع البيئة</label>
            <select className="input" value={environment} onChange={(e) => setEnvironment(e.target.value as 'testnet' | 'live')}>
              <option value="testnet">Testnet (تجريبية)</option>
              <option value="live">Live (حقيقية)</option>
            </select>
          </div>
          <div>
            <label className="label">API Key</label>
            <input className="input" placeholder="المفتاح العام" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          </div>
          <div>
            <label className="label">API Secret</label>
            <input className="input" type="password" placeholder="السر — لن يُعرض مرة أخرى" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} />
          </div>
        </div>
        <label className="flex items-center gap-2 mt-4 text-sm text-slate-300 cursor-pointer">
          <input type="checkbox" checked={tradePerm} onChange={(e) => setTradePerm(e.target.checked)} className="accent-emerald-500" />
          منح صلاحية التداول (صلاحية السحب غير متاحة أبدًا)
        </label>
        <button className="btn-primary mt-4" onClick={addPlatform} disabled={busy || !name.trim()}>
          <KeyRound size={16} />
          إضافة المنصة
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {platforms.map((p) => (
          <div key={p.id} className="card">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="font-bold">{p.name}</h4>
                <span className={`badge ${p.environment === 'live' ? 'bg-red-500/15 text-red-400' : 'bg-sky-500/15 text-sky-400'}`}>
                  {p.environment === 'live' ? 'حقيقية' : 'تجريبية'}
                </span>
              </div>
              <span className={`badge ${STATUS_STYLE[p.connection_status]}`}>{STATUS_LABEL[p.connection_status]}</span>
            </div>
            <div className="text-xs text-slate-400 space-y-1 mb-4">
              <p>API Key: {p.api_key ? `${p.api_key.slice(0, 4)}••••${p.api_key.slice(-2)}` : 'غير مُدخل'}</p>
              <p>آخر فحص: {p.last_checked_at ? formatDateTime(p.last_checked_at) : 'لم يُفحص بعد'}</p>
              {p.connection_status === 'error' && p.last_check_error && (
                <p className="text-red-400">{p.last_check_error}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2 text-xs mb-4">
              <button className={`badge cursor-pointer ${p.read_perm ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-600/30 text-slate-400'}`} onClick={() => togglePerm(p, 'read_perm')}>
                قراءة {p.read_perm ? '✓' : '✗'}
              </button>
              <button className={`badge cursor-pointer ${p.trade_perm ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-600/30 text-slate-400'}`} onClick={() => togglePerm(p, 'trade_perm')}>
                تداول {p.trade_perm ? '✓' : '✗'}
              </button>
              <span className="badge bg-red-500/10 text-red-400/70 cursor-not-allowed">سحب ✗ (ممنوع دائمًا)</span>
            </div>
            <div className="flex gap-2">
              <button className="btn-ghost flex-1 text-xs" onClick={() => testConnection(p)} disabled={p.connection_status === 'testing'}>
                <PlugZap size={14} />
                اختبار الاتصال
              </button>
              <button className="btn-danger text-xs px-3" onClick={() => removePlatform(p)}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {platforms.length === 0 && (
        <div className="card text-center text-slate-500 text-sm">لا منصات مضافة بعد. أضف منصتك الأولى بالأعلى.</div>
      )}

      <div className="card border-amber-600/30 bg-amber-500/5">
        <p className="text-sm text-amber-300">
          تحذير أمني: لا تُدخل أبدًا Seed Phrase أو Private Key لمحفظة غير وصائية في لوحة النظام. المفاتيح هنا بدون صلاحية سحب فقط.
        </p>
      </div>
    </div>
  );
}
