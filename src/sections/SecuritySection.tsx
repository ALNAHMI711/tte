import { useEffect, useRef, useState } from 'react';
import { Download, Lock, Save, Upload } from 'lucide-react';
import {
  applyLocalSettingsBackup,
  buildLocalSettingsBackup,
  countLocalSettings,
  parseLocalSettingsBackup,
  MAX_BACKUP_CHARS,
} from '../lib/localSettingsBackup';
import { supabase } from '../lib/supabase';
import type { SecuritySettings } from '../lib/types';
import { logAudit } from '../lib/helpers';
import { SensitiveGate, ChangeAdminPin } from '../components/SensitiveGate';

function SecurityContent() {
  const [settings, setSettings] = useState<SecuritySettings | null>(null);
  const [ipInput, setIpInput] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');
  const backupFileRef = useRef<HTMLInputElement>(null);

  const exportLocalSettings = () => {
    const backup = buildLocalSettingsBackup(window.localStorage, new Date().toISOString());
    const counts = countLocalSettings(backup);
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'tte-local-settings-backup.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setBackupError('');
    setBackupMessage(
      `صُدّرت الإعدادات المحلية: ${counts.alerts} تنبيه، ${counts.watchOrder} رمز مراقبة، ` +
      `${counts.journalNotes} ملاحظة يوميات، ${counts.learningProgress} درس، ` +
      `${counts.drawings} رسم على ${counts.drawingCharts} مخطط` +
      `${counts.customStrategy ? '، واستراتيجية مخصصة' : ''}.`,
    );
  };

  const importLocalSettings = async (file: File) => {
    setBackupMessage('');
    setBackupError('');
    if (file.size > MAX_BACKUP_CHARS) {
      setBackupError('ملف النسخة الاحتياطية أكبر من الحد المسموح (1MB تقريبًا).');
      return;
    }
    const backup = parseLocalSettingsBackup(await file.text());
    if (!backup) {
      setBackupError('هذا الملف ليس نسخة إعدادات محلية صالحة من TTE (الإصدار 1).');
      return;
    }
    const counts = countLocalSettings(backup);
    const ok = confirm(
      'استيراد هذه النسخة سيستبدل إعدادات هذا المتصفح المحلية الحالية ' +
      `(تنبيهات ${counts.alerts}، مراقبة ${counts.watchOrder}، يوميات ${counts.journalNotes}، ` +
      `تعلم ${counts.learningProgress}، رسوم ${counts.drawings}). متابعة؟`,
    );
    if (!ok) return;
    applyLocalSettingsBackup(window.localStorage, backup);
    setBackupMessage('استُوردت الإعدادات المحلية. حدّث الصفحة أو تنقّل بين الأقسام لرؤيتها مطبقة.');
  };

  useEffect(() => {
    supabase.from('security_settings').select('*').eq('id', 1).maybeSingle().then(({ data }) => {
      if (data) {
        const s = data as SecuritySettings;
        setSettings(s);
        setIpInput(s.ip_allowlist.join(', '));
        setWebhookUrl(s.webhook_url ?? '');
        setWebhookEnabled(s.webhook_enabled);
      }
    });
  }, []);

  const save = async () => {
    if (!settings) return;
    if (!Number.isFinite(settings.session_timeout_minutes) ||
        settings.session_timeout_minutes < 5 || settings.session_timeout_minutes > 1440) {
      return alert('مدة انتهاء الجلسة يجب أن تكون بين 5 و1440 دقيقة.');
    }
    const ips = ipInput.split(',').map((s) => s.trim()).filter(Boolean);
    const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
    if (ips.some((ip) => !ipv4.test(ip))) {
      return alert('أدخل عناوين IPv4 صحيحة مفصولة بفواصل، أو اترك القائمة فارغة.');
    }
    if (webhookUrl.trim()) {
      try {
        const parsed = new URL(webhookUrl.trim());
        const host = parsed.hostname.toLowerCase();
        const privateHost = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host) ||
          host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal');
        if (parsed.protocol !== 'https:' || privateHost) {
          return alert('عنوان Webhook يجب أن يكون HTTPS عامًا وليس عنوانًا محليًا أو خاصًا.');
        }
      } catch {
        return alert('عنوان Webhook غير صالح.');
      }
    }
    setBusy(true);
    const { error } = await supabase
      .from('security_settings')
      .update({
        session_timeout_minutes: settings.session_timeout_minutes,
        require_admin_pin: settings.require_admin_pin,
        two_fa_enabled: settings.two_fa_enabled,
        ip_allowlist: ips,
        webhook_url: webhookUrl.trim() || null,
        webhook_enabled: webhookEnabled && Boolean(webhookUrl.trim()),
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);
    setBusy(false);
    if (error) return alert('تعذر الحفظ: ' + error.message);
    await logAudit(
      'security',
      webhookEnabled && webhookUrl.trim()
        ? 'تم تحديث إعدادات الأمان — إشعارات Webhook مُفعّلة'
        : 'تم تحديث إعدادات الأمان',
      'critical'
    );
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  if (!settings) return <div className="text-slate-400" role="status" aria-live="polite">جارٍ التحميل…</div>;

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="font-bold mb-4 flex items-center gap-2"><Lock size={18} className="text-emerald-400" /> إعدادات الأمان والصلاحيات</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="security-session-timeout">مهلة عدم النشاط قبل تسجيل الخروج (دقائق)</label>
            <input
              id="security-session-timeout"
              className="input"
              type="number"
              min="5"
              max="1440"
              step="1"
              value={settings.session_timeout_minutes}
              onChange={(e) => setSettings({ ...settings, session_timeout_minutes: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className="label" htmlFor="security-ip-allowlist">قائمة IP المسموحة (غير مفعّلة بعد)</label>
            <input id="security-ip-allowlist" className="input opacity-60" placeholder="203.0.113.5, 198.51.100.7" value={ipInput} onChange={(e) => setIpInput(e.target.value)} disabled aria-describedby="security-ip-note" />
          </div>
        </div>
        <p id="security-ip-note" className="text-xs text-amber-300 mt-3">
          قائمة IP محفوظة كإعداد مستقبلي فقط ولا تُفرض حاليًا؛ فرضها يحتاج بوابة خادم/شبكة موثوقة، لذلك عطّلنا تحريرها حتى لا توحي بحماية غير موجودة.
        </p>
        <div className="space-y-3 mt-5">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={settings.require_admin_pin}
              onChange={(e) => setSettings({ ...settings, require_admin_pin: e.target.checked })}
              className="accent-emerald-500"
            />
            طلب رمز تحقق إضافي للأقسام الحساسة (يُفرض عند فتح القسم)
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={settings.two_fa_enabled}
              onChange={(e) => setSettings({ ...settings, two_fa_enabled: e.target.checked })}
              className="accent-emerald-500"
              disabled
              aria-describedby="security-2fa-note"
            />
            التحقق بخطوتين للدخول الرئيسي (غير مفعّل بعد)
          </label>
        </div>
        <p id="security-2fa-note" className="text-xs text-amber-300 mt-2">
          لا تعتمد على هذا الخيار حاليًا؛ تفعيل MFA الحقيقي يحتاج إعداد Supabase Auth MFA وتسجيل عامل تحقق واختبار تحدي الدخول.
        </p>
        <div className="mt-5 pt-4 border-t border-dark-700">
          <h4 className="font-bold text-sm mb-3">الإشعارات الخارجية (Webhook)</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="security-webhook-url">عنوان Webhook (HTTPS فقط)</label>
              <input
                id="security-webhook-url"
                className="input"
                type="url"
                dir="ltr"
                autoComplete="off"
                placeholder="https://hooks.example.com/xxx"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
              />
            </div>
            <label className="flex items-end gap-2 text-sm cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={webhookEnabled}
                onChange={(e) => setWebhookEnabled(e.target.checked)}
                className="accent-emerald-500"
              />
              إرسال تنبيهات الأوامر الحقيقية والحدث الحرج إلى هذا العنوان
            </label>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            عند كل أمر حقيقي (إرسال/تنفيذ) يُرسل الخادم إشعارًا بصيغة JSON إلى العنوان — مثال لربطه بـ Discord/Slack أو نظام مراقبة خارجي.
          </p>
        </div>
        <div className="flex items-center gap-3 mt-5">
          <button className="btn-primary" onClick={save} disabled={busy}>
            <Save size={16} />
            حفظ الإعدادات
          </button>
          {saved && <span className="text-sm text-emerald-400" role="status">تم الحفظ بنجاح</span>}
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-2">نسخة احتياطية للإعدادات المحلية</h3>
        <p className="text-xs text-slate-500 mb-4">
          تشمل فقط بيانات هذا المتصفح: تنبيهات الأسعار المحلية، ترتيب قائمة المراقبة،
          ملاحظات يوميات Paper، تقدم التعلم، الاستراتيجية المخصصة، ورسوم المخططات.
          لا تشمل حساب Supabase أو مفاتيح المنصات أو أي أسرار. الاستيراد يتحقق من كل
          قسم ويتجاهل أي مفاتيح غريبة في الملف، ويستبدل الإعدادات المحلية الحالية.
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-ghost" onClick={exportLocalSettings}>
            <Download size={16} aria-hidden="true" /> تصدير الإعدادات المحلية
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => backupFileRef.current?.click()}
          >
            <Upload size={16} aria-hidden="true" /> استيراد نسخة احتياطية
          </button>
          <input
            ref={backupFileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="اختيار ملف نسخة الإعدادات المحلية"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importLocalSettings(file);
            }}
          />
        </div>
        {backupMessage && (
          <p className="rounded-xl border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300 mt-3" role="status">{backupMessage}</p>
        )}
        {backupError && (
          <p className="rounded-xl border border-red-600/30 bg-red-500/10 px-3 py-2 text-sm text-red-300 mt-3" role="alert">{backupError}</p>
        )}
      </div>

      <ChangeAdminPin />

      <div className="card">
        <h3 className="font-bold mb-3">مبادئ الأمان الثابتة</h3>
        <ul className="text-sm text-slate-300 space-y-2">
          <li>• الأسرار لا تُخزن في Git ولا تُعرض في الواجهة أو السجلات.</li>
          <li>• صلاحية السحب معطّلة دائمًا على مستوى كل منصة.</li>
          <li>• كل عملية حساسة تُسجَّل في سجل التدقيق غير القابل للتعديل.</li>
          <li>• الذكاء الاصطناعي لا يستطيع تجاوز محرك المخاطر تحت أي ظرف.</li>
        </ul>
      </div>
    </div>
  );
}

export function SecuritySection() {
  return (
    <SensitiveGate sectionName="إعدادات الأمان">
      <SecurityContent />
    </SensitiveGate>
  );
}
