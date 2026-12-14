import { useEffect, useState, type ReactNode } from 'react';
import { ShieldCheck, Lock, KeyRound } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { logAudit } from '../lib/helpers';

interface SensitiveGateProps {
  children: ReactNode;
  sectionName: string;
}

export async function callAdminPin(payload: {
  action: 'status' | 'verify' | 'change' | 'setup';
  pin?: string;
  current_pin?: string;
  new_pin?: string;
}): Promise<{ ok: boolean; error?: string; setupRequired?: boolean }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { ok: false, error: 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى.' };
  const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-pin`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false,
      error: body.error ?? `فشل التحقق (${response.status})`,
      setupRequired: body.setup_required === true,
    };
  }
  return { ok: true };
}

export function SensitiveGate({ children, sectionName }: SensitiveGateProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [confirmPin, setConfirmPin] = useState('');

  useEffect(() => {
    callAdminPin({ action: 'status' })
      .then((result) => {
        if (result.setupRequired) setSetupRequired(true);
      })
      .catch(() => {});
  }, []);

  if (unlocked) return <>{children}</>;

  const verify = async () => {
    setBusy(true);
    setError('');
    try {
      if (setupRequired) {
        if (!/^\d{4,8}$/.test(pin)) {
          setError('اختر رمزًا من 4 إلى 8 أرقام.');
          return;
        }
        if (pin !== confirmPin) {
          setError('الرمز الجديد وتأكيده غير متطابقين.');
          return;
        }
        const setup = await callAdminPin({ action: 'setup', new_pin: pin });
        if (!setup.ok) {
          setError(setup.error ?? 'تعذر إنشاء رمز التحقق.');
          return;
        }
        setUnlocked(true);
        return;
      }

      const result = await callAdminPin({ action: 'verify', pin });
      if (!result.ok) {
        if (result.setupRequired) {
          setSetupRequired(true);
          setPin('');
          setError('لا يوجد رمز إداري مضبوط بعد. أنشئ رمزًا جديدًا الآن.');
          return;
        }
        setError(result.error ?? 'رمز التحقق غير صحيح.');
        return;
      }
      setUnlocked(true);
    } catch {
      setError('تعذر الاتصال بخادم التحقق. أعد المحاولة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto mt-10">
      <div className="card text-center">
        <div className="mx-auto w-14 h-14 rounded-full bg-amber-500/15 flex items-center justify-center mb-4">
          <Lock className="text-amber-400" size={26} />
        </div>
        <h3 className="text-lg font-bold mb-1">قسم حساس — تحقق إضافي مطلوب</h3>
        <p className="text-sm text-slate-400 mb-5">
          للوصول إلى «{sectionName}» أدخل رمز الدخول الإداري. يتم التحقق على الخادم، وكل محاولة تُسجَّل في سجل التدقيق.
        </p>
        <input
          className="input text-center tracking-[0.5em] font-bold text-lg mb-3"
          type="password"
          inputMode="numeric"
          placeholder={setupRequired ? "رمز جديد" : "••••"}
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && verify()}
        />
        {setupRequired && (
          <input
            className="input text-center tracking-[0.5em] font-bold text-lg mb-3"
            type="password"
            inputMode="numeric"
            placeholder="تأكيد الرمز"
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && verify()}
          />
        )}
        {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
        <button className="btn-primary w-full" onClick={verify} disabled={busy || !pin}>
          <ShieldCheck size={16} />
          {setupRequired ? 'إنشاء الرمز والدخول' : 'تحقق'}
        </button>
        <p className="text-[11px] text-slate-500 mt-4">
          بعد 5 محاولات فاشلة يُقفل التحقق مؤقتًا 5 دقائق.
        </p>
      </div>
    </div>
  );
}

export function ChangeAdminPin() {
  const [open, setOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const change = async () => {
    setError(''); setMessage('');
    if (newPin !== confirmPin) {
      setError('الرمز الجديد وتأكيده غير متطابقين.');
      return;
    }
    setBusy(true);
    try {
      const result = await callAdminPin({ action: 'change', current_pin: currentPin, new_pin: newPin });
      if (!result.ok) {
        setError(result.error ?? 'تعذر تغيير الرمز.');
        return;
      }
      await logAudit('security', 'تغيير رمز الدخول الإداري من اللوحة', 'critical');
      setMessage('تم تغيير الرمز بنجاح. استخدمه في المرة القادمة.');
      setCurrentPin(''); setNewPin(''); setConfirmPin('');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button className="btn-ghost text-xs" onClick={() => { setOpen(true); setError(''); setMessage(''); }}>
        <KeyRound size={14} />
        تغيير رمز الدخول الإداري
      </button>
    );
  }

  return (
    <div className="card border-amber-600/30">
      <h4 className="font-bold text-sm mb-3">تغيير رمز الدخول الإداري</h4>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
        <input className="input" type="password" inputMode="numeric" placeholder="الرمز الحالي" value={currentPin} onChange={(e) => setCurrentPin(e.target.value)} />
        <input className="input" type="password" inputMode="numeric" placeholder="الرمز الجديد (4-8 أرقام)" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
        <input className="input" type="password" inputMode="numeric" placeholder="تأكيد الرمز الجديد" value={confirmPin} onChange={(e) => setConfirmPin(e.target.value)} />
      </div>
      {error && <p className="text-sm text-red-400 mb-2">{error}</p>}
      {message && <p className="text-sm text-emerald-400 mb-2">{message}</p>}
      <div className="flex gap-2">
        <button className="btn-primary text-xs" onClick={change} disabled={busy || !currentPin || !newPin}>
          حفظ الرمز الجديد
        </button>
        <button className="btn-ghost text-xs" onClick={() => setOpen(false)}>إلغاء</button>
      </div>
    </div>
  );
}
