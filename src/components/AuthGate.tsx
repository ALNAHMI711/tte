import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Lock, LogIn, ShieldAlert } from 'lucide-react';
import { isSupabaseConfigured, supabase, supabaseConfig } from '../lib/supabase';
import { logAudit } from '../lib/helpers';

function isAdminSession(session: Session | null): boolean {
  return session?.user.app_metadata?.role === 'admin';
}

const DEFAULT_IDLE_TIMEOUT_MINUTES = 30;

function clampIdleTimeout(value: unknown): number {
  const minutes = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(minutes)) return DEFAULT_IDLE_TIMEOUT_MINUTES;
  return Math.min(1440, Math.max(5, Math.round(minutes)));
}

/**
 * Enforces the operator-configured idle timeout in the browser. This is a
 * local safety lock, not a substitute for Supabase session/token policies.
 */
function IdleSessionGuard({ children }: { children: ReactNode }) {
  const [timeoutMinutes, setTimeoutMinutes] = useState(DEFAULT_IDLE_TIMEOUT_MINUTES);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('security_settings')
      .select('session_timeout_minutes')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) {
          setTimeoutMinutes(clampIdleTimeout(data.session_timeout_minutes));
        }
      });

    const channel = supabase
      .channel(`security-settings-timeout-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'security_settings', filter: 'id=eq.1' },
        (payload) => {
          const next = payload.new as { session_timeout_minutes?: unknown };
          setTimeoutMinutes(clampIdleTimeout(next.session_timeout_minutes));
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    let lastActivity = Date.now();
    let signingOut = false;
    const markActivity = () => { lastActivity = Date.now(); };
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach((event) => window.addEventListener(event, markActivity, { passive: true }));

    const timer = window.setInterval(async () => {
      if (signingOut || Date.now() - lastActivity < timeoutMinutes * 60_000) return;
      signingOut = true;
      await logAudit(
        'security',
        `تم تسجيل الخروج تلقائيًا بعد ${timeoutMinutes} دقيقة من عدم النشاط`,
        'warning',
      ).catch(() => {});
      await supabase.auth.signOut();
    }, 15_000);

    return () => {
      window.clearInterval(timer);
      events.forEach((event) => window.removeEventListener(event, markActivity));
    };
  }, [timeoutMinutes]);

  return <>{children}</>;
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
          {supabaseConfig.errors.length > 0 && (
            <ul className="mt-4 space-y-2 text-right text-sm text-red-300" role="alert">
              {supabaseConfig.errors.map((configError) => (
                <li key={configError}>• {configError}</li>
              ))}
            </ul>
          )}
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <p className="text-slate-400" role="status" aria-live="polite">جارٍ التحقق من جلسة الدخول…</p>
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
              لوحة صعود مخصصة لحساب إداري واحد. لا يوجد تسجيل حسابات عام من الواجهة.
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

          {error && <p className="text-sm text-red-400 mb-3" role="alert">{error}</p>}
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

  return <IdleSessionGuard>{children}</IdleSessionGuard>;
}
