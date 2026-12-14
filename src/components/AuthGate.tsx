import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Lock, LogIn, ShieldAlert } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

function isAdminSession(session: Session | null): boolean {
  return session?.user.app_metadata?.role === 'admin';
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) {
        setSession(data.session);
        setLoading(false);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setLoading(false);
    });

    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setBusy(false);
    if (signInError) setError('تعذر تسجيل الدخول. تحقق من البريد وكلمة المرور.');
    else setPassword('');
  };

  if (!isSupabaseConfigured) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="card max-w-lg text-center">
          <ShieldAlert className="mx-auto mb-3 text-amber-400" size={36} />
          <h1 className="text-xl font-extrabold mb-2">إعداد Supabase غير مكتمل</h1>
          <p className="text-sm text-slate-400 leading-7">
            انسخ ملف <code dir="ltr">.env.example</code> إلى <code dir="ltr">.env.local</code>،
            ثم أضف <code dir="ltr">VITE_SUPABASE_URL</code> و
            <code dir="ltr"> VITE_SUPABASE_ANON_KEY</code> وأعد تشغيل التطبيق.
            لا تضع مفتاح Service Role أو مفاتيح منصات التداول في ملف الواجهة.
          </p>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <p className="text-slate-400">جارٍ التحقق من جلسة الدخول…</p>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <form className="card w-full max-w-md" onSubmit={signIn}>
          <div className="text-center mb-5">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500 flex items-center justify-center font-extrabold text-dark-950 text-xl mb-3">
              T
            </div>
            <h1 className="text-xl font-extrabold">تسجيل دخول المشغّل</h1>
            <p className="text-xs text-slate-500 mt-1">
              لوحة TTE مخصصة لحساب إداري واحد. لا يوجد تسجيل حسابات عام من الواجهة.
            </p>
          </div>

          <label className="label" htmlFor="operator-email">البريد الإلكتروني</label>
          <input
            id="operator-email"
            className="input mb-3"
            type="email"
            autoComplete="username"
            dir="ltr"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label className="label" htmlFor="operator-password">كلمة المرور</label>
          <input
            id="operator-password"
            className="input mb-4"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />

          {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
          <button className="btn-primary w-full justify-center" type="submit" disabled={busy}>
            <LogIn size={16} />
            {busy ? 'جارٍ الدخول…' : 'تسجيل الدخول'}
          </button>
        </form>
      </main>
    );
  }

  if (!isAdminSession(session)) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="card max-w-lg text-center">
          <Lock className="mx-auto mb-3 text-red-400" size={36} />
          <h1 className="text-xl font-extrabold mb-2">هذا الحساب ليس إدارياً</h1>
          <p className="text-sm text-slate-400 leading-7 mb-4">
            يجب منح الحساب دور <code dir="ltr">admin</code> داخل
            <code dir="ltr"> app_metadata</code> في Supabase قبل استخدام اللوحة.
          </p>
          <button className="btn-ghost" onClick={() => supabase.auth.signOut()}>
            تسجيل الخروج
          </button>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
