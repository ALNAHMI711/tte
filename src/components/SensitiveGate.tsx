import { useState, type ReactNode } from 'react';
import { ShieldCheck, Lock } from 'lucide-react';
import { logAudit } from '../lib/helpers';

// The operator PIN. This gate is a front-end lock for the demo; it must be
// hardened to a server-side check (edge function + rate limit) before real keys are stored.
const ADMIN_PIN = import.meta.env.VITE_ADMIN_PIN || '2468';

interface SensitiveGateProps {
  children: ReactNode;
  sectionName: string;
}

export function SensitiveGate({ children, sectionName }: SensitiveGateProps) {
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (unlocked) return <>{children}</>;

  const verify = async () => {
    setBusy(true);
    setError('');
    try {
      if (pin !== ADMIN_PIN) {
        setError('رمز التحقق غير صحيح.');
        await logAudit('security', `محاولة دخول فاشلة إلى ${sectionName}`, 'warning');
        return;
      }
      await logAudit('security', `تم فتح القسم الحساس: ${sectionName}`, 'critical');
      setUnlocked(true);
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
          للوصول إلى «{sectionName}» أدخل رمز الدخول الإداري الإضافي.
        </p>
        <input
          className="input text-center tracking-[0.5em] font-bold text-lg mb-3"
          type="password"
          inputMode="numeric"
          placeholder="••••"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && verify()}
        />
        {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
        <button className="btn-primary w-full" onClick={verify} disabled={busy || !pin}>
          <ShieldCheck size={16} />
          تحقق
        </button>
        <p className="text-[11px] text-slate-500 mt-4">
          يتم تسجيل كل محاولة دخول في سجل التدقيق.
        </p>
      </div>
    </div>
  );
}
