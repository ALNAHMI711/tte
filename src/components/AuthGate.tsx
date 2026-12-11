import { useEffect, useState, type ReactNode } from 'react';
import { LogIn, UserPlus, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { logAudit } from '../lib/helpers';

export function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<boolean | null>(null);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(Boolean(data.session)));
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, s) => setSession(Boolean(s)));
    return () => subscription.unsubscribe();
  }, []);

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) setError('بيانات الدخول غير صحيحة: ' + error.message);
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) {
          setError('تعذر إنشاء الحساب: ' + error.message);
        } else if (data.session) {
          await logAudit('security', `تم إنشاء حساب مدير النظام: ${email}`, 'critical');
        } else {
          setError('تم إنشاء الحساب. سجّل الدخول الآن.');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  if (session === null) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-slate-400">جارٍ التحقق من الجلسة…</p>
      </div>
    );
  }

  if (session) return <>{children}</>;

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-500 flex items-center justify-center font-extrabold text-dark-950 text-2xl mb-3">T</div>
          <h1 className="text-2xl font-extrabold">TTE</h1>
          <p className="text-sm text-slate-500">منصة التداول الذكية الآمنة — دخول مدير النظام</p>
        </div>
        <div className="card">
          <div className="flex gap-2 mb-5">
            <button className={mode === 'signin' ? 'btn-primary flex-1' : 'btn-ghost flex-1'} onClick={() => { setMode('signin'); setError(''); }}>
              <LogIn size={16} />
              تسجيل الدخول
            </button>
            <button className={mode === 'signup' ? 'btn-primary flex-1' : 'btn-ghost flex-1'} onClick={() => { setMode('signup'); setError(''); }}>
              <UserPlus size={16} />
              إنشاء حساب المدير
            </button>
          </div>
          <label className="label">البريد الإلكتروني</label>
          <input className="input mb-3" type="email" dir="ltr" placeholder="admin@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="label">كلمة المرور</label>
          <input className="input mb-3" type="password" dir="ltr" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && email && password && submit()} />
          {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
          <button className="btn-primary w-full" onClick={submit} disabled={busy || !email || !password || password.length < 6}>
            <ShieldCheck size={16} />
            {mode === 'signin' ? 'دخول' : 'إنشاء الحساب والدخول'}
          </button>
          <p className="text-[11px] text-slate-500 mt-4">
            {mode === 'signup'
              ? 'استخدم هذه الطريقة مرة واحدة فقط لإنشاء حساب مدير النظام. كلمة المرور لا تُحفظ في الكود.'
              : 'الدخول الرئيسي بحساب مدير النظام. الأقسام الحساسة تطلب رمز تحقق إضافي بعد الدخول.'}
          </p>
        </div>
      </div>
    </div>
  );
}
