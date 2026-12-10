import { useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Alert, AuditLog } from '../lib/types';
import { formatDateTime } from '../lib/helpers';

const SEVERITY_STYLE: Record<string, string> = {
  info: 'bg-slate-500/15 text-slate-400',
  warning: 'bg-amber-500/15 text-amber-400',
  critical: 'bg-red-500/15 text-red-400',
};

const SEVERITY_LABEL: Record<string, string> = {
  info: 'معلومة',
  warning: 'تحذير',
  critical: 'حرج',
};

export function AuditSection() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [tab, setTab] = useState<'audit' | 'alerts'>('audit');

  const load = () => {
    supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100).then(({ data }) => {
      if (data) setLogs(data as AuditLog[]);
    });
    supabase.from('alerts').select('*').order('created_at', { ascending: false }).limit(50).then(({ data }) => {
      if (data) setAlerts(data as Alert[]);
    });
  };

  useEffect(load, []);

  const markAllRead = async () => {
    await supabase.from('alerts').update({ read: true }).eq('read', false);
    load();
  };

  const unread = alerts.filter((a) => !a.read).length;

  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        <button className={tab === 'audit' ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab('audit')}>
          سجل التدقيق ({logs.length})
        </button>
        <button className={tab === 'alerts' ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab('alerts')}>
          <Bell size={14} />
          التنبيهات {unread > 0 && `(${unread} غير مقروء)`}
        </button>
      </div>

      {tab === 'audit' ? (
        <div className="card overflow-x-auto">
          <h3 className="font-bold mb-4">سجل التدقيق الكامل (للقراءة فقط — غير قابل للتعديل أو الحذف)</h3>
          {logs.length === 0 ? (
            <p className="text-sm text-slate-500">لا أحداث بعد.</p>
          ) : (
            <ul className="space-y-3">
              {logs.map((l) => (
                <li key={l.id} className="flex items-start gap-3 border-b border-dark-800 pb-3 last:border-0 last:pb-0">
                  <span className={`badge shrink-0 mt-0.5 ${SEVERITY_STYLE[l.severity]}`}>{SEVERITY_LABEL[l.severity]}</span>
                  <div className="flex-1">
                    <p className="text-sm">{l.action}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {l.category} — {formatDateTime(l.created_at)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold">التنبيهات</h3>
            {unread > 0 && (
              <button className="btn-ghost text-xs" onClick={markAllRead}>
                <CheckCheck size={14} />
                تعليم الكل كمقروء
              </button>
            )}
          </div>
          {alerts.length === 0 ? (
            <p className="text-sm text-slate-500">لا تنبيهات.</p>
          ) : (
            <ul className="space-y-3">
              {alerts.map((a) => (
                <li key={a.id} className={`rounded-xl p-3 border ${a.read ? 'border-dark-700 bg-dark-800' : 'border-emerald-600/40 bg-emerald-500/5'}`}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-bold text-sm">{a.title}</span>
                    <span className={`badge ${SEVERITY_STYLE[a.severity]}`}>{SEVERITY_LABEL[a.severity]}</span>
                  </div>
                  <p className="text-sm text-slate-300">{a.message}</p>
                  <p className="text-[11px] text-slate-500 mt-1">{formatDateTime(a.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
