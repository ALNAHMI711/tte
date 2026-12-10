import { useEffect, useState } from 'react';
import type { Alert, AuditLog, SystemState } from './types';
import { supabase } from './supabase';

export async function logAudit(
  category: string,
  action: string,
  severity: 'info' | 'warning' | 'critical' = 'info',
  details?: Record<string, unknown>
) {
  const { error } = await supabase
    .from('audit_logs')
    .insert({ category, action, severity, details: details ?? null });
  if (error) console.error('audit log failed:', error.message);
}

export async function raiseAlert(title: string, message: string, severity: Alert['severity'] = 'info') {
  const { error } = await supabase.from('alerts').insert({ title, message, severity });
  if (error) console.error('alert failed:', error.message);
}

export function useSystemState() {
  const [state, setState] = useState<SystemState | null>(null);

  useEffect(() => {
    let cancelled = false;

    const channel = supabase
      .channel('system-state-changes')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'system_state' },
        (payload) => setState(payload.new as SystemState)
      )
      .subscribe(async () => {
        // Initial fetch only after the subscription is live — avoids the
        // "callbacks after subscribe()" error and races between both paths.
        const { data } = await supabase
          .from('system_state')
          .select('*')
          .eq('id', 1)
          .maybeSingle();
        if (!cancelled && data) setState(data as SystemState);
      });

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  return state;
}

export function useUnreadAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);

  useEffect(() => {
    supabase
      .from('alerts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data }) => {
        if (data) setAlerts(data as Alert[]);
      });
  }, []);

  return alerts;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ar', {
    dateStyle: 'medium',
    timeStyle: 'short',
    numberingSystem: 'latn',
  });
}

export function formatNumber(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const MODE_LABELS: Record<SystemState['mode'], string> = {
  paper: 'تداول تجريبي',
  ready: 'جاهز',
  live: 'تداول حقيقي',
  emergency: 'إيقاف طوارئ',
};

export const MODE_COLORS: Record<SystemState['mode'], string> = {
  paper: 'bg-emerald-500/15 text-emerald-400',
  ready: 'bg-amber-500/15 text-amber-400',
  live: 'bg-red-500/15 text-red-400',
  emergency: 'bg-red-700/25 text-red-300',
};

export function useRecentAudit(limit = 10) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  useEffect(() => {
    supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit)
      .then(({ data }) => {
        if (data) setLogs(data as AuditLog[]);
      });
  }, [limit]);
  return logs;
}
